// Часть 6г4: отчёты «Маржа», «Расход», «Расхождения», период и выгрузка CSV (SPEC 14.8г-г).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';
import { createItem, openingBalance, receiveDelivery, writeOff, reverseMove } from '../src/db/stock.js';
import { createMenuItem, setLines } from '../src/db/recipes.js';
import { recordShift, reverseShift } from '../src/db/shifts.js';
import { applyInventory, reverseInventory } from '../src/db/inventory.js';
import { resolvePeriod, margin, usage, discrepancies, csv, csvText, report } from '../src/db/reports.js';

const NOW = Date.parse('2026-11-10T10:00:00+05:00');
const base = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
const ctx = { ownerId: null, now: NOW };
const codeOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };
const WEEK = { kind: 'week', from: '2026-11-04', to: '2026-11-10' };

function setup() {
  const db = openDb();
  const mk = (b, qty = 0, price = 0.1) => { const id = createItem(db, { ...base, ...b }, NOW); if (qty) openingBalance(db, { item: id, qty, price }, ctx); return id; };
  const milk = mk({ name: 'Молоко' }, 10_000), bean = mk({ name: 'Зерно', unit: 'g' }, 5000, 1), vanilla = mk({ name: 'Ваниль', packPrice: 0 });
  const latte = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  setLines(db, latte.sizeId, 1, [{ kind: 'item', ref: milk, qty: 200 }, { kind: 'item', ref: bean, qty: 18 }]);
  const tea = createMenuItem(db, { name: 'Чай', section: 'noncoffee', volume: 300, price: 150 }, NOW);
  setLines(db, tea.sizeId, 1, [{ kind: 'item', ref: vanilla, qty: 5 }]);
  return { db, mk, milk, bean, vanilla, latte, tea };
}
const L = (size, qty) => ({ size, qty });
const shift = (db, date, lines, extra = {}) => recordShift(db, { date, lines, ...extra }, ctx);

test('период: неделя, месяц, свой диапазон и ошибки', () => {
  const { db } = setup();
  assert.deepEqual(resolvePeriod(db, NOW, {}), { kind: 'week', from: '2026-11-04', to: '2026-11-10', days: 7 });
  assert.deepEqual(resolvePeriod(db, NOW, { period: 'month' }), { kind: 'month', from: '2026-10-12', to: '2026-11-10', days: 30 });
  assert.equal(resolvePeriod(db, NOW, { period: 'custom', from: '2026-10-20', to: '2026-11-02' }).days, 14);
  const bad = (q) => codeOf(() => resolvePeriod(db, NOW, { period: 'custom', ...q }));
  assert.equal(bad({ from: '2026-11-05', to: '2026-11-02' }), 'bad-period', '«С» позже «По»');
  assert.equal(bad({ from: '2026-11-01', to: '2026-11-11' }), 'bad-period', 'будущая дата');
  assert.equal(bad({ from: '2025-11-09', to: '2026-11-10' }), 'bad-period', 'больше 366 дней');
  assert.equal(resolvePeriod(db, NOW, { period: 'custom', from: '2025-11-10', to: '2026-11-10' }).days, 366);
  assert.equal(bad({ from: 'вчера', to: '2026-11-10' }), 'bad-period');
  assert.equal(codeOf(() => resolvePeriod(db, NOW, { period: 'year' })), 'bad-period');
  assert.equal(codeOf(() => resolvePeriod(db, NOW, { period: 'season' })), 'no-season', 'сезона нет');
});

test('маржа: по снимкам смен, без отменённых и вне периода, факт отдельной строкой', () => {
  const s = setup();
  shift(s.db, '2026-11-09', [L(s.latte.sizeId, 3)], { revenue: 650 });
  shift(s.db, '2026-11-10', [L(s.latte.sizeId, 1)]);
  const gone = shift(s.db, '2026-11-10', [L(s.latte.sizeId, 5)]);
  reverseShift(s.db, { id: gone.id, why: 'ошибка' }, ctx);
  shift(s.db, '2026-10-20', [L(s.latte.sizeId, 9)]);                       // вне недели
  const m = margin(s.db, WEEK);
  const cost1 = 200 * 0.1 + 18 * 1;                                          // 38 ₽ на порцию
  assert.equal(m.shifts, 2);
  assert.deepEqual(m.rows.map(r => [r.name, r.portions, r.revenue, r.cost, r.margin, r.share]),
    [['Латте 300 мл', 4, 960, 4 * cost1, 960 - 4 * cost1, Math.round(4 * cost1 / 960 * 1000) / 10]]);
  assert.deepEqual(m.total, { portions: 4, revenue: 960, cost: 152, margin: 808, share: 15.8 });
  assert.deepEqual(m.fact, { shifts: 1, diff: 70 }, 'факт ниже прейскуранта на 70 ₽ в одной смене');
  assert.deepEqual([m.missing, m.noCostLines], [[], 0]);
});

test('маржа: строки без цен не входят в себестоимость и маржу, плашка называет позиции', () => {
  const s = setup();
  shift(s.db, '2026-11-10', [L(s.latte.sizeId, 2), L(s.tea.sizeId, 3)]);
  const m = margin(s.db, WEEK);
  const tea = m.rows.find(r => r.name === 'Чай 300 мл'), latte = m.rows.find(r => r.name === 'Латте 300 мл');
  assert.deepEqual([tea.revenue, tea.cost, tea.margin, tea.share, tea.partial], [450, null, null, null, false]);
  assert.equal(latte.cost, 76);
  assert.equal(m.rows[0].name, 'Латте 300 мл', 'позиции без маржи в конце');
  assert.deepEqual(m.missing, ['Ваниль']);
  assert.equal(m.noCostLines, 1);
  assert.deepEqual(m.total, { portions: 5, revenue: 930, cost: 76, margin: 404, share: 15.8 }, 'итог без строки Чая, выручка полная');
});

test('маржа: пустой период — нули и деления на 0 дают null', () => {
  const s = setup();
  const m = margin(s.db, WEEK);
  assert.deepEqual([m.shifts, m.rows.length, m.total.share, m.fact, m.loyalty.count, m.loyalty.avg, m.loyalty.share], [0, 0, null, null, 0, null, null]);
});

test('маржа: программа лояльности — только written, отдельно «без списания»', () => {
  const s = setup();
  shift(s.db, '2026-11-10', [L(s.latte.sizeId, 10)]);                      // выручка 2400
  const ins = (rewardId, role, state, total, day) => s.db.prepare('INSERT INTO reward_usage (reward_id, role, state, portions, total_cost_kop, day, created_at) VALUES (?, ?, ?, 1, ?, ?, ?)').run(rewardId, role, state, total, day, NOW);
  s.db.exec("INSERT INTO players (id, nick, nick_key, token_hash, created_at) VALUES (1, 'A', 'a', 'h', 0)");
  for (let i = 1; i <= 4; i++) s.db.prepare("INSERT INTO rewards (id, player_id, kind, created_at) VALUES (?, 1, 'card', 0)").run(i);
  ins(1, 'drink', 'written', 3800, '2026-11-09'); ins(2, 'drink', 'written', 2000, '2026-11-10');
  ins(3, 'drink', 'skipped', null, '2026-11-10'); ins(4, 'drink', 'written', 9999, '2026-10-01');
  const w = margin(s.db, WEEK).loyalty;
  assert.deepEqual(w, { count: 2, total: 58, avg: 29, share: 2.4, skipped: 1 });
});

test('расход: движения продаж, производства и списаний без сторно; списания по причинам', () => {
  const s = setup();
  shift(s.db, '2026-11-10', [L(s.latte.sizeId, 5)]);                       // молоко 1000 мл (100 ₽), зерно 90 г (90 ₽)
  const w1 = writeOff(s.db, { item: s.milk, qty: 1000, reason: 'expired' }, ctx);
  writeOff(s.db, { item: s.milk, qty: 500, reason: 'defect' }, ctx);
  writeOff(s.db, { item: s.bean, qty: 100, reason: 'other', comment: '=пролили' }, ctx);
  reverseMove(s.db, { id: w1.id, why: 'ошиблись' }, ctx);
  const u = usage(s.db, WEEK);
  assert.equal(u.total, 340);
  assert.deepEqual(u.rows.map(r => [r.name, r.qty, r.cost, r.share]), [['Зерно', 190, 190, 55.9], ['Молоко', 1500, 150, 44.1]], 'зерно: 90 г продано и 100 г списано; молоко: 1000 мл продано и 500 мл списано, сторнированное не считается');
  assert.deepEqual(u.writeoffs, [{ reason: 'defect', count: 1, total: 50 }, { reason: 'other', count: 1, total: 100 }]);
  assert.equal(u.writeoffTotal, 150);
  assert.deepEqual(u.otherComments, ['=пролили']);
  assert.equal(u.shifts, 1);
});

test('расход: динамика закупочных цен по первой и последней поставке, скачок и одна поставка', () => {
  const s = setup();
  const oat = s.mk({ name: 'Овсяное' });
  const d = (date, item, price) => receiveDelivery(s.db, { date, lines: [{ item, packs: 5, price }] }, ctx);
  d('2026-11-05', s.milk, 98); d('2026-11-08', s.milk, 150); d('2026-11-09', oat, 120);
  d('2026-10-01', s.bean, 500);                                              // вне недели
  const p = usage(s.db, WEEK).prices;
  assert.deepEqual(p.map(x => [x.name, x.first, x.last, x.change, x.deliveries]), [['Молоко', 98, 150, 53.1, 2], ['Овсяное', 120, 120, null, 1]]);
  assert.equal(p[0].jump, true, 'скачок цены помечен');
  assert.equal(p[1].jump, false);
});

test('расход: поставка с ценой 0 не даёт изменения, позиция помечена «нет цены»', () => {
  const s = setup();
  receiveDelivery(s.db, { date: '2026-11-08', lines: [{ item: s.vanilla, packs: 1, price: 0 }] }, ctx);
  const p = usage(s.db, WEEK).prices;
  assert.deepEqual(p.map(x => [x.name, x.noPrice, x.first, x.change]), [['Ваниль', true, null, null]]);
});

test('расхождения: инвентаризации периода, недостача и излишек, без отменённых; чаще всего не сходится', () => {
  const s = setup();
  const inv = (date, lines) => applyInventory(s.db, { date, lines }, ctx);
  inv('2026-11-05', [{ item: s.milk, fact: 9000 }, { item: s.bean, fact: 5100 }]);   // −1000 мл по 0,1 = −100; +100 г по 1 = +100
  inv('2026-11-08', [{ item: s.milk, fact: 7000 }]);                                   // −2000 мл = −200
  const gone = inv('2026-11-09', [{ item: s.bean, fact: 1000 }]);
  reverseInventory(s.db, { id: gone.id, why: 'ошибка' }, ctx);
  inv('2026-10-01', [{ item: s.milk, fact: 1 }]);                                      // вне недели
  const d = discrepancies(s.db, WEEK);
  assert.deepEqual(d.docs.map(x => [x.day, x.lines, x.short, x.over, x.net]), [['2026-11-05', 2, 100, 100, 0], ['2026-11-08', 1, 200, 0, -200]]);
  assert.deepEqual(d.total, { short: 300, over: 100, net: -200 });
  assert.deepEqual(d.top, [{ item: s.milk, name: 'Молоко', count: 2, short: 300 }], 'зерно с излишком не показывается');
  assert.deepEqual(discrepancies(s.db, { ...WEEK, from: '2026-11-10' }).docs, []);
});

test('CSV: BOM, «;», десятичная запятая, опасное начало гасится апострофом, имя файла', () => {
  assert.equal(csvText('=1+1'), "'=1+1");
  assert.equal(csvText('+7'), "'+7");
  assert.equal(csvText('-x'), "'-x");
  assert.equal(csvText('@a'), "'@a");
  assert.equal(csvText('a;b'), '"a;b"');
  assert.equal(csvText('он сказал "да"'), '"он сказал ""да"""');
  const s = setup();
  s.db.prepare("UPDATE menu_items SET name = '=Латте' WHERE name = 'Латте'").run();
  shift(s.db, '2026-11-10', [L(s.latte.sizeId, 2)]);
  const c = csv(s.db, 'margin', WEEK);
  assert.equal(c.name, 'luna-margin-2026-11-04-2026-11-10.csv');
  assert.ok(c.text.startsWith('﻿Позиция;Порций;'));
  const lines = c.text.split('\r\n');
  assert.equal(lines[1], "'=Латте 300 мл;2;480,00;76,00;404,00;15,8");
  assert.equal(lines[2], 'Итого;2;480,00;76,00;404,00;15,8');
  assert.equal(c.rows, 2, 'строк данных вместе с итогом');
});

test('CSV: пустая вкладка не выгружается, неверная вкладка отвергается, вкладки «Расход» и «Расхождения»', () => {
  const s = setup();
  assert.equal(codeOf(() => csv(s.db, 'margin', WEEK)), 'no-data');
  assert.equal(codeOf(() => csv(s.db, 'usage', WEEK)), 'no-data');
  assert.equal(codeOf(() => csv(s.db, 'inv', WEEK)), 'no-data');
  assert.equal(codeOf(() => csv(s.db, 'players', WEEK)), 'bad-tab');
  assert.equal(codeOf(() => report(s.db, 'players', WEEK)), 'bad-tab');
  shift(s.db, '2026-11-10', [L(s.latte.sizeId, 1)]);
  applyInventory(s.db, { date: '2026-11-10', lines: [{ item: s.milk, fact: 9800 }] }, ctx);
  const u = csv(s.db, 'usage', WEEK).text.split('\r\n');
  assert.equal(u[0], '﻿Позиция;Единица;Израсходовано;Стоимость, ₽;Доля, %');
  assert.equal(u[1], 'Молоко;ml;200;20,00;52,6');
  assert.equal(u[2], 'Зерно;g;18;18,00;47,4');
  const i = csv(s.db, 'inv', WEEK).text.split('\r\n');
  assert.equal(i[1], '2026-11-10;Молоко;ml;9800;9800;0;0,00');
});

test('API: отчёты видит только владелец, CSV просит свежий пароль и пишет в журнал, ошибки периода', async () => {
  const db = openDb();
  createOwner(db, { login: 'boss', password: 'test-password-12345', now: NOW });
  let t = NOW;
  const server = createApi({ db, now: () => t, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'test-pepper' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, path, token, body) => {
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: await res.json() };
    };
    assert.equal((await call('GET', '/api/owner/reports', null)).status, 401);
    assert.equal((await call('POST', '/api/owner/reports/csv', null, { tab: 'margin' })).status, 401);
    const o = (await call('POST', '/api/owner/login', null, { login: 'boss', password: 'test-password-12345' })).json.token;

    const mk = (b, qty, price) => { const id = createItem(db, { ...base_, ...b }, NOW); if (qty) openingBalance(db, { item: id, qty, price }, ctx); return id; };
    const milk = mk({ name: 'Молоко' }, 10_000, 0.1);
    const latte = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
    setLines(db, latte.sizeId, 1, [{ kind: 'item', ref: milk, qty: 200 }]);
    recordShift(db, { date: '2026-11-10', lines: [{ size: latte.sizeId, qty: 2 }] }, ctx);

    const r = await call('GET', '/api/owner/reports?tab=margin&period=week', o);
    assert.deepEqual([r.status, r.json.tab, r.json.period.from, r.json.period.days, r.json.seasonFrom, r.json.rows[0].name, r.json.total.revenue], [200, 'margin', '2026-11-04', 7, null, 'Латте 300 мл', 480]);
    assert.equal((await call('GET', '/api/owner/reports?tab=usage', o)).json.rows[0].name, 'Молоко');
    assert.equal((await call('GET', '/api/owner/reports?tab=inv', o)).json.docs.length, 0);
    const badP = await call('GET', '/api/owner/reports?tab=margin&period=custom&from=2026-11-05&to=2026-11-02', o);
    assert.deepEqual([badP.status, badP.json.error], [400, 'bad-period']);
    assert.equal((await call('GET', '/api/owner/reports?tab=margin&period=season', o)).json.error, 'no-season');
    assert.equal((await call('GET', '/api/owner/reports?tab=players', o)).json.error, 'bad-tab');

    const ok = await call('POST', '/api/owner/reports/csv', o, { tab: 'margin', period: 'week' });
    assert.deepEqual([ok.status, ok.json.name, ok.json.rows], [200, 'luna-margin-2026-11-04-2026-11-10.csv', 2]);
    t = NOW + 10 * 60_000;                                                    // с последнего ввода пароля прошло больше 5 минут
    const stale = await call('POST', '/api/owner/reports/csv', o, { tab: 'margin', period: 'week' });
    assert.deepEqual([stale.status, stale.json.error], [403, 'reauth']);
    assert.equal((await call('GET', '/api/owner/reports?tab=margin', o)).status, 200, 'просмотр пароля не просит');
    assert.equal((await call('POST', '/api/owner/reauth', o, { password: 'test-password-12345' })).status, 200);
    assert.equal((await call('POST', '/api/owner/reports/csv', o, { tab: 'usage', period: 'week' })).status, 200);
    assert.equal((await call('POST', '/api/owner/reports/csv', o, { tab: 'inv', period: 'week' })).json.error, 'no-data');
    const log = db.prepare("SELECT target, detail FROM audit_log WHERE action = 'report-csv' ORDER BY id").all();
    assert.deepEqual(log.map(x => [x.target, x.detail]), [['margin', '2026-11-04 — 2026-11-10, строк 2'], ['usage', '2026-11-04 — 2026-11-10, строк 2']], 'отказы и пустая выгрузка в журнал не попадают');
  } finally { server.close(); }
});
const base_ = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
