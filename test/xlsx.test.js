// Чтение XLSX для «Импорта продаж» (SPEC 14.8г-ж, «Файл Excel»). Архив собирается прямо в тесте, без пакетов.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, crc32 } from 'node:zlib';
import { xlsxToText } from '../src/db/xlsx.js';
import { parseSales } from '../src/db/sales-import.js';
import { openDb } from '../src/db/store.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';

/** Минимальный ZIP: files = { имя: строка }, сжатие deflate (или без сжатия, если stored). */
function zip(files, { stored = false, flags = 0 } = {}) {
  const parts = [], dir = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const nm = Buffer.from(name), raw = Buffer.from(text), data = stored ? raw : deflateRawSync(raw), method = stored ? 0 : 8;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(flags, 6); h.writeUInt16LE(method, 8);
    h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    parts.push(h, nm, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(flags, 8); c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    dir.push(c, nm);
    off += 30 + nm.length + data.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, d, e]);
}

const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const BOOK = {
  '[Content_Types].xml': X + '<Types/>',
  'xl/workbook.xml': X + '<workbook xmlns:r="r"><sheets><sheet name="Продажи" sheetId="1" r:id="rId7"/><sheet name="Второй" sheetId="2" r:id="rId8"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': X + '<Relationships><Relationship Id="rId8" Target="worksheets/sheet2.xml"/><Relationship Id="rId7" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/sharedStrings.xml': X + '<sst><si><t>Наименование</t></si><si><t>Кол-во</t></si><si><t>Дата</t></si><si><t>Сумма</t></si><si><r><t>Капучино </t></r><r><t>300</t></r></si><si><t>Чай; &quot;зелёный&quot; &amp; мёд</t></si></sst>',
  'xl/styles.xml': X + '<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy\\ hh:mm"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>',
  'xl/worksheets/sheet1.xml': X + '<worksheet><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>'
    + '<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>3</v></c><c r="C2" s="1"><v>46335</v></c><c r="D2"><f>B2*190</f><v>570.30000000000007</v></c></row>'
    + '<row r="3"><c r="A3" t="s"><v>5</v></c><c r="B3"><v>2</v></c><c r="C3" s="2"><v>46336.5625</v></c><c r="D3"><v>240</v></c></row>'
    + '<row r="4"><c r="A4" t="inlineStr"><is><t>Латте 300</t></is></c><c r="B4"><v>1</v></c><c r="C4" s="1"><v>46336</v></c></row>'
    + '<row r="5"/></sheetData></worksheet>',
  'xl/worksheets/sheet2.xml': X + '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>не тот</t></is></c></row></sheetData></worksheet>',
};

test('xlsxToText: первый лист по книге, общие строки, даты, числа, кавычки', () => {
  const t = xlsxToText(zip(BOOK));
  const rows = t.trim().split('\r\n');
  assert.equal(rows[0], 'Наименование;Кол-во;Дата;Сумма');
  assert.equal(rows[1], 'Капучино 300;3;09.11.2026;570.3', 'серийная дата → ДД.ММ.ГГГГ, хвост плавающей точки срезан');
  assert.equal(rows[2], '"Чай; ""зелёный"" & мёд";2;10.11.2026 13:30;240', 'дата со временем');
  assert.equal(rows[3], 'Латте 300;1;10.11.2026;', 'пустая ячейка суммы');
  assert.ok(!t.includes('не тот'), 'второй лист не читается');
});

test('xlsxToText: результат разбирается тем же parseSales, что и CSV', () => {
  const r = parseSales(xlsxToText(zip(BOOK)));
  assert.equal(r.ready, true, 'столбцы подобраны по заголовкам');
  assert.deepEqual(r.days, [{ day: '2026-11-09', rows: 1 }, { day: '2026-11-10', rows: 2 }]);
  assert.equal(r.errors.count, 0);
  assert.equal(r.byDay.get('2026-11-09').get('капучино 300').kop, 57030, 'сумма с точкой разбирается');
});

test('xlsxToText: без сжатия тоже читается', () => {
  assert.match(xlsxToText(zip(BOOK, { stored: true })), /^Наименование;/);
});

test('xlsxToText: не XLSX, зашифровано, пустой лист, нет книги — bad-file', () => {
  assert.throws(() => xlsxToText(Buffer.from('это не архив, а просто длинный текстовый файл')), { message: 'bad-file' });
  assert.throws(() => xlsxToText(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(600)])), { message: 'bad-file' }, 'старый xls / файл с паролем (OLE)');
  assert.throws(() => xlsxToText(zip(BOOK, { flags: 1 })), { message: 'bad-file' });
  assert.throws(() => xlsxToText(zip({ 'a.txt': 'x' })), { message: 'bad-file' });
  assert.throws(() => xlsxToText(zip({ ...BOOK, 'xl/worksheets/sheet1.xml': X + '<worksheet><sheetData/></worksheet>' })), { message: 'bad-file' });
});

test('xlsxToText: слишком большое распакованное и слишком много строк', () => {
  const big = zip({ ...BOOK, 'xl/worksheets/sheet1.xml': X + '<worksheet><sheetData>' + '<row><c t="inlineStr"><is><t>' + 'я'.repeat(1000) + '</t></is></c></row>'.repeat(1) + ' '.repeat(31_000_000) + '</sheetData></worksheet>' });
  assert.throws(() => xlsxToText(big), { message: 'too-big' });
  const rows = '<row><c r="A1"><v>1</v></c></row>'.repeat(20_005);
  assert.throws(() => xlsxToText(zip({ ...BOOK, 'xl/worksheets/sheet1.xml': X + '<worksheet><sheetData>' + rows + '</sheetData></worksheet>' })), { message: 'too-many-rows' });
});

test('API: /shifts/import/xlsx — текст, права и ошибки', async () => {
  const db = openDb(':memory:');
  const NOW = Date.UTC(2026, 10, 10, 9, 0, 0);
  createOwner(db, { login: 'boss', password: 'test-password-12345', now: NOW });
  const server = createApi({ db, now: () => NOW, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'p' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (token, body) => {
    const r = await fetch(base + '/api/owner/shifts/import/xlsx', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  try {
    const tok = (await (await fetch(base + '/api/owner/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'boss', password: 'test-password-12345' }) })).json()).token;
    const data = zip(BOOK).toString('base64');
    assert.equal((await call(null, { data })).status, 401);
    const ok = await call(tok, { data });
    assert.equal(ok.status, 200);
    assert.match(ok.json.text, /^Наименование;Кол-во;Дата;Сумма/);
    assert.deepEqual([(await call(tok, { data: Buffer.from('мусор мусор мусор мусор мусор').toString('base64') })).json.error, (await call(tok, {})).json.error], ['bad-file', 'bad-file']);
  } finally { server.close(); }
});
