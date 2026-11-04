// Часть 6г2: смена вручную, снимок себестоимости, отмена, запас в днях по факту (SPEC 14.8г-г).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createItem, openingBalance, reverseMove, balance, listItems, usageStats } from '../src/db/stock.js';
import { createSemi, createMenuItem, setLines, archiveMenuItem, createModifier, shiftMenu, addSize } from '../src/db/recipes.js';
import { produce, semiBalance } from '../src/db/production.js';
import { recordShift, reverseShift, listShifts, shiftDay } from '../src/db/shifts.js';

const NOW = Date.parse('2026-11-10T10:00:00+05:00');
const base = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
const codeOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };
const ctx = { ownerId: null, now: NOW };

function setup() {
  const db = openDb();
  const mk = (b) => createItem(db, { ...base, ...b }, NOW);
  const milk = mk({ name: 'Молоко' }), oat = mk({ name: 'Овсяное' }), bean = mk({ name: 'Зерно', unit: 'g' }), noPrice = mk({ name: 'Ваниль', packPrice: 0 });
  openingBalance(db, { item: milk, qty: 10_000, price: 0.1 }, ctx);
  openingBalance(db, { item: oat, qty: 10_000, price: 0.2 }, ctx);
  openingBalance(db, { item: bean, qty: 5000, price: 1 }, ctx);
  const latte = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  setLines(db, latte.sizeId, 1, [{ kind: 'item', ref: milk, qty: 200 }, { kind: 'item', ref: bean, qty: 18 }]);
  const oatMod = createModifier(db, latte.id, { name: 'Овсяное молоко', kind: 'swap', from: { kind: 'item', ref: milk }, to: { kind: 'item', ref: oat }, plus: 40 }, NOW).id;
  const syrup = createModifier(db, latte.id, { name: 'Ваниль', kind: 'add', to: { kind: 'item', ref: noPrice }, qty: 20, plus: 30 }, NOW).id;
  return { db, milk, oat, bean, noPrice, latte, oatMod, syrup };
}
const L = (size, qty, mods) => ({ size, qty, ...(mods ? { mods } : {}) });

test('смена: расход по техкарте, добавка заменяет молоко, снимок и выручка по прейскуранту', () => {
  const s = setup();
  const r = recordShift(s.db, { lines: [L(s.latte.sizeId, 3, [{ id: s.oatMod, count: 1 }])] }, ctx);
  assert.deepEqual([r.number, r.portions, r.list, r.fact], [1, 3, 3 * 240 + 40, null]);
  assert.equal(balance(s.db, s.milk), 10_000_000 - 400_000, 'молоко: 3 порции минус одна с овсяным');
  assert.equal(balance(s.db, s.oat), 10_000_000 - 200_000);
  assert.equal(balance(s.db, s.bean), 5_000_000 - 54_000);
  assert.equal(r.cost, 40 + 40 + 54, '400 мл молока по 0,1, 200 мл овсяного по 0,2, 54 г зерна по 1');
  const [sh] = listShifts(s.db, {}, NOW);
  assert.deepEqual([sh.lines.length, sh.lines[0].price, sh.lines[0].mods[0].count, sh.cost, sh.share], [1, 240, 1, 134, Math.round(134 / 760 * 1000) / 10]);
});

test('смена: фактическая выручка хранится рядом с прейскурантной; вторая запись дня — дополнение; повтор по ключу', () => {
  const s = setup();
  const a = recordShift(s.db, { revenue: 650, lines: [L(s.latte.sizeId, 3)], key: 'shift-key-001' }, ctx);
  assert.deepEqual([a.list, a.fact], [720, 650]);
  const b = recordShift(s.db, { lines: [L(s.latte.sizeId, 1)] }, ctx);
  assert.equal(b.number, 2);
  const again = recordShift(s.db, { revenue: 650, lines: [L(s.latte.sizeId, 3)], key: 'shift-key-001' }, ctx);
  assert.deepEqual([again.repeat, again.id], [true, a.id]);
  assert.equal(listShifts(s.db, {}, NOW).length, 2);
  assert.equal(balance(s.db, s.bean), 5_000_000 - 4 * 18_000);
  assert.deepEqual([shiftDay(s.db, undefined, NOW).shifts, shiftDay(s.db, undefined, NOW).nextNumber], [2, 3]);
});

test('смена: проверки документа и блокировка «Нет техкарты»', () => {
  const s = setup(), size = s.latte.sizeId;
  const bad = (b) => codeOf(() => recordShift(s.db, b, ctx));
  assert.equal(bad({ lines: [] }), 'no-lines');
  assert.equal(bad({ lines: [L(size, 1), L(size, 2)] }), 'dup-line');
  assert.equal(bad({ lines: [L(size, 0)] }), 'bad-qty');
  assert.equal(bad({ lines: [L(size, 1000)] }), 'bad-qty');
  assert.equal(bad({ lines: [L(size, 2, [{ id: s.oatMod, count: 3 }])] }), 'mod-bad');
  assert.equal(bad({ lines: [L(size, 2, [{ id: 9999, count: 1 }])] }), 'mod-bad');
  assert.equal(bad({ date: '2026-11-11', lines: [L(size, 1)] }), 'future-date');
  assert.equal(bad({ revenue: -1, lines: [L(size, 1)] }), 'bad-revenue');
  assert.equal(bad({ revenue: 2_000_000, lines: [L(size, 1)] }), 'bad-revenue');
  assert.equal(bad({ lines: [L(size, 1)], comment: 'я'.repeat(121) }), 'bad-comment');
  const empty = createMenuItem(s.db, { name: 'Кофе дня', section: 'coffee', volume: 300, price: 150 }, NOW);
  let items = null;
  try { recordShift(s.db, { lines: [L(size, 1), L(empty.sizeId, 1)] }, ctx); } catch (e) { items = e.items; assert.equal(e.message, 'no-recipe'); }
  assert.deepEqual(items, ['Кофе дня 300 мл']);
  assert.equal(balance(s.db, s.bean), 5_000_000, 'при блокировке ничего не списано');
  assert.equal(listShifts(s.db, {}, NOW).length, 0);
});

test('смена: нет цены — смена записана, стоимость строки пустая; остаток уходит в минус', () => {
  const s = setup();
  const r = recordShift(s.db, { lines: [L(s.latte.sizeId, 2, [{ id: s.syrup, count: 2 }])] }, ctx);
  assert.deepEqual(r.missing, ['Ваниль']);
  assert.equal(r.cost, null);
  assert.equal(balance(s.db, s.noPrice), -40_000);
  assert.deepEqual(r.negative, ['Ваниль']);
  const [sh] = listShifts(s.db, {}, NOW);
  assert.deepEqual([sh.missing, sh.share], [['Ваниль'], null]);
  assert.equal(r.list, 2 * 240 + 2 * 30);
});

test('смена: отмена целиком возвращает расход в партии; отдельное движение не отменяется; повторная отмена', () => {
  const s = setup();
  const r = recordShift(s.db, { lines: [L(s.latte.sizeId, 5)] }, ctx);
  const move = Number(s.db.prepare("SELECT id FROM stock_moves WHERE kind = 'sale' LIMIT 1").get().id);
  assert.equal(codeOf(() => reverseMove(s.db, { id: move }, ctx)), 'use-shift');
  reverseShift(s.db, { id: r.id, why: 'Ошибка ввода' }, ctx);
  assert.equal(balance(s.db, s.milk), 10_000_000);
  assert.equal(Number(s.db.prepare('SELECT SUM(qty_left) AS q FROM stock_batches WHERE item_id = ?').get(s.milk).q), 10_000_000);
  assert.equal(codeOf(() => reverseShift(s.db, { id: r.id }, ctx)), 'already-reversed');
  assert.equal(codeOf(() => reverseShift(s.db, { id: 9999 }, ctx)), 'not-found');
  assert.equal(listShifts(s.db, {}, NOW)[0].reversed, true);
  assert.equal(shiftDay(s.db, undefined, NOW).shifts, 0);
});

test('смена: полуфабрикат с остатком берётся с остатка, отмена возвращает его', () => {
  const s = setup();
  const semi = createSemi(s.db, { name: 'Сироп', unit: 'ml', yield: 1000, lines: [{ kind: 'item', ref: s.bean, qty: 500 }] }, NOW).id;
  const cake = createMenuItem(s.db, { name: 'Раф', section: 'coffee', volume: 300, price: 260 }, NOW);
  setLines(s.db, cake.sizeId, 1, [{ kind: 'item', ref: s.milk, qty: 200 }, { kind: 'semi', ref: semi, qty: 20 }]);
  produce(s.db, { semi, qty: 1000 }, ctx);
  const beanAfterBatch = balance(s.db, s.bean);
  const r = recordShift(s.db, { lines: [L(cake.sizeId, 10)] }, ctx);
  assert.equal(semiBalance(s.db, semi), 1_000_000 - 200_000);
  assert.equal(balance(s.db, s.bean), beanAfterBatch, 'сырьё полуфабриката не трогаем: оно списано партией');
  reverseShift(s.db, { id: r.id }, ctx);
  assert.equal(semiBalance(s.db, semi), 1_000_000);
});

test('смена: меню для ввода — размеры с ценой и применимые добавки', () => {
  const s = setup();
  addSize(s.db, s.latte.id, { volume: 400, price: 280 });
  const m = shiftMenu(s.db);
  const lat = m.find(x => x.name === 'Латте');
  assert.deepEqual(lat.sizes.map(x => x.volume), [300, 400]);
  assert.deepEqual(lat.sizes[0].mods.map(x => x.name), ['Овсяное молоко', 'Ваниль']);
  assert.deepEqual(lat.sizes[1].mods.map(x => x.name), ['Ваниль'], 'замена молока неприменима к размеру без молока в составе');
  archiveMenuItem(s.db, s.latte.id, true);
  assert.equal(shiftMenu(s.db).length, 0);
});

test('запас в днях: факт за 14 дней до вчера после трёх дней со сменами, иначе норма', () => {
  const s = setup();
  s.db.prepare('UPDATE stock_items SET week_milli = ? WHERE id = ?').run(70_000, s.milk);   // норма 70 мл в неделю = 10 в день
  const row = () => listItems(s.db, NOW).find(i => i.id === s.milk);
  assert.deepEqual([row().source, row().days], ['norm', 1000]);
  for (const d of ['2026-11-05', '2026-11-06', '2026-11-07']) recordShift(s.db, { date: d, lines: [L(s.latte.sizeId, 10)] }, ctx);
  const st = usageStats(s.db, '2026-11-10');
  assert.equal(st.data, 3);
  const r = row();
  assert.equal(r.source, 'fact');
  assert.ok(Math.abs(r.perDay - 6000 / 14) < 0.001, '3 дня по 2000 мл за 14 дней');
  assert.equal(r.days, Math.round((r.qty / r.perDay) * 10) / 10);
  const x = listItems(s.db, NOW).find(i => i.id === s.noPrice);
  assert.equal(x.source, 'none');
});

test('запас в днях: меньше трёх дней со сменами и без нормы — «мало данных»; смена сегодня не считается', () => {
  const s = setup();
  recordShift(s.db, { date: '2026-11-09', lines: [L(s.latte.sizeId, 1)] }, ctx);
  recordShift(s.db, { lines: [L(s.latte.sizeId, 1)] }, ctx);
  const m = listItems(s.db, NOW).find(i => i.id === s.milk);
  assert.deepEqual([m.source, m.days, m.dataDays], ['few', null, 1]);
});
