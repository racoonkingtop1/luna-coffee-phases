// Часть 6ж: «Импорт продаж» из кассы (SPEC 14.8г-ж). Разбор CSV, сопоставление, смены по дням одной транзакцией, повтор файла, «Названия в кассе».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createItem, openingBalance } from '../src/db/stock.js';
import { createMenuItem, setLines } from '../src/db/recipes.js';
import { listShifts, reverseShift } from '../src/db/shifts.js';
import { parseSales, previewSales, importSales, listCashNames, saveCashName, deleteCashName } from '../src/db/sales-import.js';
import { managerMay } from '../src/db/users.js';

const NOW = Date.parse('2026-11-10T10:00:00+05:00');
const ctx = { ownerId: null, now: NOW };
const base = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };

function setup() {
  const db = openDb();
  const milk = createItem(db, { ...base, name: 'Молоко' }, NOW);
  openingBalance(db, { item: milk, qty: 100_000, price: 0.1 }, ctx);
  const cap = createMenuItem(db, { name: 'Капучино', section: 'coffee', volume: 300, price: 200 }, NOW);
  setLines(db, cap.sizeId, 1, [{ kind: 'item', ref: milk, qty: 150 }]);
  const lat = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 400, price: 250 }, NOW);
  setLines(db, lat.sizeId, 1, [{ kind: 'item', ref: milk, qty: 200 }]);
  return { db, milk, cap: cap.sizeId, lat: lat.sizeId };
}
const FILE = [
  'Дата;Наименование;Кол-во;Сумма',
  '08.11.2026 10:00;Капучино 300;3;600',
  '08.11.2026 11:00;капучино  300;2;400',
  '08.11.2026 12:00;Латте 400;1;250',
  '09.11.2026 09:00;Капучино 300;4;780,50',
  '09.11.2026 09:30;Кофе дня;5;500',
].join('\n');

test('разбор: разделитель, кавычки, BOM, подбор столбцов, группировка и суммирование', () => {
  const p = parseSales('﻿Дата,"Название, полное",Количество,Сумма\r\n2026-11-08,"Капучино, 300",2,"1 200,50"\r\n2026-11-08,Капучино, 300,1,10\r\n');
  assert.equal(p.delimiter, ',');
  assert.deepEqual(p.columns, { name: 1, qty: 2, date: 0, sum: 3 });
  assert.equal(p.ready, true);
  const g = p.byDay.get('2026-11-08');
  assert.equal(g.get('капучино, 300').qty, 2);
  assert.equal(g.get('капучино, 300').kop, 120_050);
  const t = parseSales('Товар\tШт\nЛатте\t2\nлатте\t3,0\nЛатте\t-1\n');
  assert.equal(t.delimiter, '\t');
  assert.equal(t.hasDate, false);
  assert.equal(t.byDay.get('').get('латте').qty, 4, 'возврат вычитается');
});

test('разбор: ошибки строк, нет столбцов, пустой файл, слишком много дней', () => {
  const p = parseSales('Название;Кол-во;Дата\nКапучино;0,5;08.11.2026\n;3;08.11.2026\nЛатте;2;32.13.2026\nЛатте;x;08.11.2026\nЛатте;1;08.11.2026');
  assert.deepEqual(p.errors.samples.map(e => e.reason), ['frac-qty', 'empty-name', 'bad-date', 'bad-qty']);
  assert.equal(p.errors.count, 4);
  assert.equal(p.byDay.get('2026-11-08').get('латте').qty, 1);
  const n = parseSales('Цена;Остаток\n1;2');
  assert.equal(n.ready, false, 'название и количество не найдены');
  assert.throws(() => parseSales('Цена;Остаток\n1;2', { name: 5, qty: 0, date: null, sum: null }), /no-columns/);
  assert.throws(() => parseSales('   '), /bad-file/);
  assert.throws(() => parseSales('одна колонка\nа\nб'), /bad-file/);
  const many = 'Дата;Название;Кол-во\n' + Array.from({ length: 32 }, (_, i) => `${new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10)};А;1`).join('\n');
  assert.throws(() => parseSales(many), /too-many-days/);
});

test('предпросмотр: дни, сопоставление по меню, будущий день, пометки', () => {
  const { db, cap, lat } = setup();
  const p = previewSales(db, { text: FILE }, NOW);
  assert.deepEqual(p.days.map(d => [d.day, d.rows, d.future, d.dup]), [['2026-11-08', 3, false, null], ['2026-11-09', 2, false, null]]);
  const by = Object.fromEntries(p.names.map(n => [n.key, n]));
  assert.equal(by['капучино 300'].size, cap);
  assert.equal(by['капучино 300'].qty, 9);
  assert.deepEqual(by['капучино 300'].byDay, { '2026-11-08': 5, '2026-11-09': 4 });
  assert.equal(by['латте 400'].size, lat);
  assert.equal(by['кофе дня'].size, null);
  const f = previewSales(db, { text: 'Дата;Название;Кол-во\n20.11.2026;Латте 400;1' }, NOW);
  assert.equal(f.days[0].future, true);
  const noDate = previewSales(db, { text: 'Название;Кол-во\nЛатте 400;1' }, NOW);
  assert.equal(noDate.days[0].day, '2026-11-09', 'без даты по умолчанию вчера');
});

test('импорт: по смене на день, выручка из «Суммы», объединение строк, пропуск несопоставленного', () => {
  const { db, cap, lat } = setup();
  const r = importSales(db, { text: FILE, columns: null, days: ['2026-11-08', '2026-11-09'], file: 'sales.csv', key: 'k-0001-aaaa' }, ctx);
  assert.equal(r.shifts.length, 2);
  assert.deepEqual(r.shifts.map(s => [s.day, s.number, s.portions]), [['2026-11-08', 1, 6], ['2026-11-09', 1, 4]]);
  assert.equal(r.portions, 10);
  assert.deepEqual(r.skipped.map(s => [s.name, s.qty, s.reason]), [['Кофе дня', 5, 'unmapped']]);
  const list = listShifts(db, { from: '2026-11-08', to: '2026-11-09' }, NOW);
  const d8 = list.find(s => s.day === '2026-11-08'), d9 = list.find(s => s.day === '2026-11-09');
  assert.equal(d8.source, 'import');
  assert.equal(d8.comment, 'Импорт: sales.csv');
  assert.equal(d8.fact, 1250, '600 + 400 + 250');
  assert.equal(d8.list, 1250);
  assert.equal(d9.fact, 780.5, 'выручка из файла, не по прейскуранту (800)');
  assert.equal(d9.list, 800);
  assert.deepEqual(d8.lines.map(l => [l.size, l.portions]).sort(), [[cap, 5], [lat, 1]]);
  const again = importSales(db, { text: FILE, days: ['2026-11-08', '2026-11-09'], key: 'k-0001-aaaa' }, ctx);
  assert.equal(again.repeat, true, 'тот же ключ — тот же результат');
  assert.equal(listShifts(db, { from: '2026-11-08', to: '2026-11-09' }, NOW).length, 2, 'дубля нет');
});

test('импорт одного из двух дней и файл без столбца даты', () => {
  const { db } = setup();
  const one = importSales(db, { text: FILE, days: ['2026-11-09'] }, ctx);
  assert.deepEqual(one.shifts.map(s => s.day), ['2026-11-09']);
  const nd = importSales(db, { text: 'Название;Кол-во\nЛатте 400;2', days: ['2026-11-07'] }, ctx);
  assert.equal(nd.shifts[0].day, '2026-11-07');
  assert.equal(nd.shifts[0].fact, null, 'нет «Суммы» — выручка по прейскуранту');
  assert.throws(() => importSales(db, { text: 'Название;Кол-во\nЛатте 400;2', days: ['2026-11-07', '2026-11-08'] }, ctx), /bad-day/);
  assert.throws(() => importSales(db, { text: FILE, days: ['2026-11-01'] }, ctx), /bad-day/, 'такого дня в файле нет');
  assert.throws(() => importSales(db, { text: 'Название;Кол-во\nЛатте 400;2', days: ['2026-11-12'] }, ctx), /future-date/);
});

test('повтор файла за тот же день: предупреждение, «всё равно» даёт дополнение, после отмены можно снова', () => {
  const { db } = setup();
  const a = importSales(db, { text: FILE, days: ['2026-11-08'] }, ctx);
  const p = previewSales(db, { text: FILE }, NOW);
  assert.equal(p.days[0].dup.number, 1);
  assert.equal(p.days[0].existing, 1);
  assert.equal(p.days[1].dup, null);
  try { importSales(db, { text: FILE, days: ['2026-11-08', '2026-11-09'] }, ctx); assert.fail('ждали dup-file'); } catch (e) {
    assert.equal(e.message, 'dup-file');
    assert.deepEqual(e.dups, [{ day: '2026-11-08', id: a.shifts[0].id, number: 1 }]);
  }
  assert.equal(listShifts(db, { from: '2026-11-08', to: '2026-11-09' }, NOW).length, 1, 'ничего не записано');
  const b = importSales(db, { text: FILE, days: ['2026-11-08'], force: true }, ctx);
  assert.equal(b.shifts[0].number, 2);
  reverseShift(db, { id: a.shifts[0].id, why: '' }, ctx);
  reverseShift(db, { id: b.shifts[0].id, why: '' }, ctx);
  assert.equal(previewSales(db, { text: FILE }, NOW).days[0].dup, null, 'отмена снимает отпечаток');
  assert.equal(importSales(db, { text: FILE, days: ['2026-11-08'] }, ctx).shifts.length, 1);
});

test('одна транзакция: ошибка во втором дне откатывает первый', () => {
  const { db } = setup();
  const text = 'Дата;Название;Кол-во\n08.11.2026;Латте 400;2\n09.11.2026;Латте 400;1000';
  assert.throws(() => importSales(db, { text, days: ['2026-11-08', '2026-11-09'] }, ctx), /bad-qty/);
  assert.equal(listShifts(db, { from: '2026-11-01', to: '2026-11-10' }, NOW).length, 0);
});

test('возвраты: итог ≤ 0 пропускается; нечего импортировать', () => {
  const { db } = setup();
  const text = 'Название;Кол-во\nЛатте 400;2\nКапучино 300;3\nКапучино 300;-3';
  const r = importSales(db, { text, days: ['2026-11-09'] }, ctx);
  assert.equal(r.shifts[0].portions, 2);
  assert.deepEqual(r.skipped.map(s => [s.name, s.reason]), [['Капучино 300', 'net-zero']]);
  assert.throws(() => importSales(db, { text: 'Название;Кол-во\nКофе дня;2', days: ['2026-11-09'] }, ctx), /no-rows/);
});

test('сопоставление вручную, «запомнить» и справочник «Названия в кассе»', () => {
  const { db, cap, lat } = setup();
  const text = 'Название;Кол-во\nКофе дня;2\nРаф;1';
  const r = importSales(db, { text, days: ['2026-11-09'], map: [{ key: 'кофе дня', size: cap, remember: true }, { key: 'раф', size: lat, remember: false }] }, ctx);
  assert.equal(r.portions, 3);
  const names = listCashNames(db);
  assert.deepEqual(names.map(n => [n.name, n.label, n.ok]), [['Кофе дня', 'Капучино 300 мл', true]]);
  const p = previewSales(db, { text }, NOW);
  assert.equal(p.names.find(n => n.key === 'кофе дня').source, 'saved');
  assert.equal(p.names.find(n => n.key === 'раф').size, null, 'не запомнено');
  assert.throws(() => importSales(db, { text, days: ['2026-11-09'], map: [{ key: 'раф', size: 99999 }] }, ctx), /bad-size/);
  const s = saveCashName(db, { name: ' кофе   ДНЯ ', size: lat }, NOW);
  assert.equal(s.before, 'Капучино 300 мл');
  assert.equal(listCashNames(db).length, 1, 'то же название меняется, а не дублируется');
  assert.throws(() => saveCashName(db, { name: '', size: lat }, NOW), /bad-name/);
  assert.throws(() => saveCashName(db, { name: 'Х', size: 99999 }, NOW), /bad-size/);
  deleteCashName(db, s.id);
  assert.equal(listCashNames(db).length, 0);
  assert.throws(() => deleteCashName(db, s.id), /not-found/);
});

test('запомненные столбцы подставляются в следующий раз', () => {
  const { db } = setup();
  importSales(db, { text: 'Дата;Блюдо;Сколько;Выручка\n08.11.2026;Латте 400;1;250', columns: { name: 1, qty: 2, date: 0, sum: 3 }, days: ['2026-11-08'] }, ctx);
  const p = previewSales(db, { text: 'Дата;Блюдо;Сколько;Выручка\n09.11.2026;Латте 400;2;500' }, NOW);
  assert.deepEqual(p.columns, { name: 1, qty: 2, date: 0, sum: 3 });
});

test('права: управляющему доступны импорт и «Названия в кассе», удаление через POST', () => {
  assert.equal(managerMay('POST', '/api/owner/shifts/import/preview'), true);
  assert.equal(managerMay('POST', '/api/owner/shifts/import'), true);
  assert.equal(managerMay('GET', '/api/owner/cash-names'), true);
  assert.equal(managerMay('POST', '/api/owner/cash-names'), true);
  assert.equal(managerMay('POST', '/api/owner/cash-names/5/delete'), true);
  assert.equal(managerMay('DELETE', '/api/owner/cash-names/5'), false);
});

// ── По HTTP: роль, размер тела, ответы и журнал ──
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';
import { inviteUser } from '../src/db/users.js';

test('API: предпросмотр и импорт, коды ошибок, журнал, управляющему можно', async () => {
  const { db, cap } = setup();
  createOwner(db, { login: 'boss', password: 'test-password-12345', now: NOW });
  const server = createApi({ db, now: () => NOW, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'p' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, token, body) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  try {
    const tok = (await call('POST', '/api/owner/login', null, { login: 'boss', password: 'test-password-12345' })).json.token;
    assert.equal((await call('POST', '/api/owner/shifts/import/preview', null, { text: FILE })).status, 401);
    const pv = await call('POST', '/api/owner/shifts/import/preview', tok, { text: FILE });
    assert.equal(pv.status, 200);
    assert.equal(pv.json.days.length, 2);
    assert.equal((await call('POST', '/api/owner/shifts/import/preview', tok, { text: '' })).json.error, 'bad-file');
    const big = 'Название;Кол-во\n' + 'А;1\n'.repeat(1_200_000);
    assert.equal((await call('POST', '/api/owner/shifts/import/preview', tok, { text: big })).status, 413, 'больше 5 млн знаков');
    assert.equal((await call('POST', '/api/owner/shifts/import', tok, { text: FILE, days: [] })).json.error, 'bad-day');
    const body = { text: FILE, columns: pv.json.columns, days: ['2026-11-08', '2026-11-09'], file: 'sales.csv', key: 'api-key-0001', map: [{ key: 'кофе дня', size: cap, remember: true }] };
    const ok = await call('POST', '/api/owner/shifts/import', tok, body);
    assert.equal(ok.status, 201);
    assert.equal(ok.json.shifts.length, 2);
    assert.equal(ok.json.portions, 15);
    assert.equal((await call('POST', '/api/owner/shifts/import', tok, body)).status, 200, 'тот же ключ — повтор, не дубль');
    const dup = await call('POST', '/api/owner/shifts/import', tok, { ...body, key: 'api-key-0002' });
    assert.deepEqual([dup.status, dup.json.error, dup.json.dups.length], [409, 'dup-file', 2]);
    assert.equal((await call('POST', '/api/owner/shifts/import', tok, { ...body, key: 'api-key-0003', force: true })).status, 201);
    const log = db.prepare('SELECT action FROM audit_log').all().map(r => r.action);
    assert.ok(log.includes('shift-import'));
    assert.equal((await call('GET', '/api/owner/cash-names', tok)).json.items.length, 1);
    const inv = inviteUser(db, { name: 'Ирина', login: 'irina-luna', now: NOW });
    const m = await call('POST', '/api/owner/login', null, { login: 'irina-luna', password: inv.tempPassword });
    assert.equal(m.status, 200);
    assert.equal((await call('POST', '/api/owner/shifts/import/preview', m.json.token, { text: FILE })).status, 403, 'пока временный пароль — закрыто');
  } finally { server.close(); }
});
