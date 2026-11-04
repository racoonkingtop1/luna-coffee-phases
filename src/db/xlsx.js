// Чтение файла Excel (XLSX) в текст CSV для «Импорта продаж» (SPEC 14.8г-ж, «Файл Excel»).
// Без внешних пакетов: XLSX — это ZIP с XML внутри, распаковка встроенным node:zlib. Ничего из файла не исполняется.
import { inflateRawSync } from 'node:zlib';
import { err } from './stock.js';

export const XLSX = { maxBytes: 5_000_000, maxUnpacked: 30_000_000, maxRows: 20_000, maxCols: 200 };

const u16 = (b, o) => b.readUInt16LE(o);
const u32 = (b, o) => b.readUInt32LE(o);

/** Читает записи архива по центральному каталогу: имя → { method, csize, usize, offset }. */
function zipEntries(buf) {
  const from = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= from; i--) if (u32(buf, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw err('bad-file');
  const count = u16(buf, eocd + 10), dirOff = u32(buf, eocd + 16);
  if (count === 0xffff || dirOff === 0xffffffff || dirOff >= buf.length) throw err('bad-file');
  const map = new Map();
  let p = dirOff;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || u32(buf, p) !== 0x02014b50) throw err('bad-file');
    const flags = u16(buf, p + 8), nameLen = u16(buf, p + 28), extraLen = u16(buf, p + 30), cmtLen = u16(buf, p + 32);
    if (flags & 1) throw err('bad-file'); // зашифровано
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    map.set(name, { method: u16(buf, p + 10), csize: u32(buf, p + 20), usize: u32(buf, p + 24), offset: u32(buf, p + 42) });
    p += 46 + nameLen + extraLen + cmtLen;
  }
  return map;
}

/** Достаёт одну запись архива; общий объём распакованного ограничен. */
function zipRead(buf, e, budget) {
  if (e.usize > budget.left) throw err('too-big');
  const o = e.offset;
  if (o + 30 > buf.length || u32(buf, o) !== 0x04034b50) throw err('bad-file');
  const start = o + 30 + u16(buf, o + 26) + u16(buf, o + 28);
  const data = buf.subarray(start, start + e.csize);
  let out;
  if (e.method === 0) out = data;
  else if (e.method === 8) {
    try { out = inflateRawSync(data, { maxOutputLength: budget.left }); } catch (x) { throw err(x?.code === 'ERR_BUFFER_TOO_LARGE' ? 'too-big' : 'bad-file'); }
  } else throw err('bad-file');
  budget.left -= out.length;
  if (budget.left < 0) throw err('too-big');
  return out.toString('utf8');
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, k) => {
  if (k[0] !== '#') return ENT[k.toLowerCase()];
  const n = k[1].toLowerCase() === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
const attrs = (s) => { const o = {}; for (const m of s.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) o[m[1]] = unxml(m[2]); return o; };
/** Весь текст внутри <t>…</t> (без фонетических подсказок). */
const textOf = (xml) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(m => unxml(m[1])).join('');

const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/[^A-Za-z]/g, '').toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

/** Формат ячейки — дата? Возвращает { date, time }. */
function dateFmt(id, codes) {
  if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return { date: true, time: id === 22 || (id >= 45 && id <= 47) };
  const code = codes.get(id);
  if (!code) return { date: false, time: false };
  const c = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
  const date = /[dy]/i.test(c) || /h/i.test(c);
  return { date, time: /h/i.test(c) };
}

const p2 = (n) => String(n).padStart(2, '0');
function serialToText(v, epoch1904, time) {
  const total = Math.round(v * 86400);
  const dayN = Math.floor(total / 86400), sec = total - dayN * 86400;
  const base = epoch1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const d = new Date(base + dayN * 86_400_000);
  const day = `${p2(d.getUTCDate())}.${p2(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
  return time ? `${day} ${p2(Math.floor(sec / 3600))}:${p2(Math.floor((sec % 3600) / 60))}` : day;
}
const numText = (s) => { const n = Number(s); return s.trim() !== '' && Number.isFinite(n) ? String(Number(n.toPrecision(15))) : s; };

const csvCell = (s) => (/[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** XLSX (Buffer) → текст CSV с разделителем «;» из первого листа книги. Ошибки: bad-file, too-big, too-many-rows. */
export function xlsxToText(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw err('bad-file');
  if (buf.length > XLSX.maxBytes) throw err('too-big');
  const entries = zipEntries(buf);
  const budget = { left: XLSX.maxUnpacked };
  const read = (name) => { const e = entries.get(name); return e ? zipRead(buf, e, budget) : null; };

  const wb = read('xl/workbook.xml');
  if (wb === null) throw err('bad-file');
  const epoch1904 = /<workbookPr\b[^>]*date1904\s*=\s*"(1|true)"/i.test(wb);
  // первый лист по порядку в книге
  let sheetPath = null;
  const first = wb.match(/<sheet\b[^>]*>/);
  if (first) {
    const rid = attrs(first[0])['r:id'];
    const rels = read('xl/_rels/workbook.xml.rels');
    if (rid && rels) {
      for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
        const a = attrs(m[0]);
        if (a.Id === rid && a.Target) { sheetPath = a.Target.startsWith('/') ? a.Target.slice(1) : 'xl/' + a.Target; break; }
      }
    }
  }
  if (!sheetPath || !entries.has(sheetPath)) sheetPath = entries.has('xl/worksheets/sheet1.xml') ? 'xl/worksheets/sheet1.xml' : null;
  if (!sheetPath) throw err('bad-file');

  const sst = read('xl/sharedStrings.xml');
  const shared = sst ? [...sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m => textOf(m[1])) : [];

  const styles = read('xl/styles.xml');
  const codes = new Map();
  const xfFmt = [];
  if (styles) {
    for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) { const a = attrs(m[0]); if (a.numFmtId) codes.set(Number(a.numFmtId), a.formatCode ?? ''); }
    const xfs = styles.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
    if (xfs) for (const m of xfs[1].matchAll(/<xf\b[^>]*>/g)) xfFmt.push(Number(attrs(m[0]).numFmtId ?? 0));
  }

  const sheet = zipRead(buf, entries.get(sheetPath), budget);
  const rows = [];
  let width = 0;
  for (const rm of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row = [];
    for (const cm of (rm[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = attrs(cm[1]), body = cm[2] ?? '';
      const col = a.r ? colIndex(a.r) : row.length;
      if (col < 0 || col >= XLSX.maxCols) continue;
      const v = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
      let text = '';
      if (a.t === 's') text = v ? (shared[Number(v[1])] ?? '') : '';
      else if (a.t === 'inlineStr') text = textOf(body);
      else if (a.t === 'str') text = v ? unxml(v[1]) : '';
      else if (a.t === 'b') text = v ? (v[1].trim() === '1' ? 'ИСТИНА' : 'ЛОЖЬ') : '';
      else if (a.t === 'e') text = '';
      else if (v) {
        const raw = unxml(v[1]);
        const f = dateFmt(xfFmt[Number(a.s ?? 0)] ?? 0, codes);
        const n = Number(raw);
        text = f.date && Number.isFinite(n) && n >= 1 && n < 2_958_466 ? serialToText(n, epoch1904, f.time) : numText(raw);
      }
      while (row.length < col) row.push('');
      row[col] = text;
    }
    let last = row.length - 1;
    while (last >= 0 && row[last].trim() === '') last--;
    if (last < 0) continue;
    row.length = last + 1;
    width = Math.max(width, row.length);
    rows.push(row);
    if (rows.length > XLSX.maxRows + 1) throw err('too-many-rows');
  }
  if (rows.length < 2) throw err('bad-file');
  return rows.map(r => { while (r.length < width) r.push(''); return r.map(csvCell).join(';'); }).join('\r\n') + '\r\n';
}
