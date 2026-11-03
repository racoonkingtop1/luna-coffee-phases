// Часть 6г1: инвентаризация вслепую и «Производство» (SPEC 14.8г-г).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createItem, openingBalance, receiveDelivery, reverseMove, balance } from '../src/db/stock.js';
import { createSemi, createMenuItem, setLines, sizeUsage, archiveSemi } from '../src/db/recipes.js';
import { previewInventory, applyInventory, reverseInventory, listInventories } from '../src/db/inventory.js';
import { produce, reverseProduction, writeOffSemi, listSemiStock, semiBalance, spendSemi } from '../src/db/production.js';

const NOW = Date.parse('2026-11-10T10:00:00+05:00');
const base = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
const codeOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };
const ctx = { ownerId: null, now: NOW };

function setup() {
  const db = openDb();
  const mk = (b) => createItem(db, { ...base, ...b }, NOW);
  const milk = mk({ name: 'Молоко' }), sugar = mk({ name: 'Сахар', unit: 'g', packPrice: 100 }), noPrice = mk({ name: 'Вода', packPrice: 0 });
  openingBalance(db, { item: milk, qty: 1000, price: 0.1 }, ctx);
  openingBalance(db, { item: sugar, qty: 5000, price: 0.1 }, ctx);
  return { db, milk, sugar, noPrice };
}
const moveCount = (db, kind) => Number(db.prepare('SELECT COUNT(*) AS n FROM stock_moves WHERE kind = ?').get(kind).n);

test('инвентаризация: расчёт ничего не пишет, считает недостачу и излишек по цене без потерь', () => {
  const { db, milk, sugar } = setup();
  const before = moveCount(db, 'count');
  const v = previewInventory(db, { lines: [{ item: milk, fact: 900 }, { item: sugar, fact: 5100 }] }, { now: NOW });
  assert.equal(moveCount(db, 'count'), before);
  assert.deepEqual([v.n, v.short, v.over, v.net], [2, 10, 10, 0]);
  assert.deepEqual(v.rows.map(r => [r.diff, r.value]), [[-100, -10], [100, 10]]);
  assert.equal(v.rows[0].big, true, '10 % от учёта подсвечивается');
});

test('инвентаризация: пустые поля — «не считали», ноль — «считали»; нечего применять', () => {
  const { db, milk, sugar } = setup();
  const v = previewInventory(db, { lines: [{ item: milk, fact: 0 }, { item: sugar, fact: '' }] }, { now: NOW });
  assert.deepEqual(v.rows.map(r => r.item), [milk]);
  assert.equal(v.rows[0].diff, -1000);
  assert.equal(codeOf(() => previewInventory(db, { lines: [{ item: milk, fact: '' }] }, { now: NOW })), 'no-lines');
  assert.equal(codeOf(() => previewInventory(db, { date: '2026-11-11', lines: [{ item: milk, fact: 1 }] }, { now: NOW })), 'future-date');
  assert.equal(codeOf(() => previewInventory(db, { lines: [{ item: milk, fact: 1 }, { item: milk, fact: 2 }] }, { now: NOW })), 'dup-item');
  assert.equal(codeOf(() => previewInventory(db, { lines: [{ item: milk, fact: -1 }] }, { now: NOW })), 'bad-qty');
});

test('инвентаризация: применение пишет движения, недостача с партий, излишек новой партией; средняя цена не меняется', () => {
  const { db, milk, sugar } = setup();
  const avg = (id) => Number(db.prepare('SELECT avg_micro FROM stock_items WHERE id = ?').get(id).avg_micro);
  const a0 = avg(milk);
  const r = applyInventory(db, { lines: [{ item: milk, fact: 900 }, { item: sugar, fact: 5100 }], key: 'inv-key-0001' }, ctx);
  assert.deepEqual([r.n, r.changed, r.short, r.over], [2, 2, 10, 10]);
  assert.equal(balance(db, milk), 900_000);
  assert.equal(balance(db, sugar), 5_100_000);
  assert.equal(Number(db.prepare('SELECT SUM(qty_left) AS q FROM stock_batches WHERE item_id = ?').get(milk).q), 900_000);
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM stock_batches WHERE item_id = ?').get(sugar).n), 2);
  assert.equal(avg(milk), a0);
  assert.equal(applyInventory(db, { lines: [{ item: milk, fact: 900 }], key: 'inv-key-0001' }, ctx).repeat, true, 'повтор по ключу не дублирует');
  assert.equal(listInventories(db).length, 1);
  assert.equal(codeOf(() => reverseMove(db, { id: Number(db.prepare("SELECT id FROM stock_moves WHERE kind = 'count' LIMIT 1").get().id) }, ctx)), 'use-inventory');
});

test('инвентаризация: учёт изменился между шагами — ничего не пишется, отдаётся новый расчёт', () => {
  const { db, milk } = setup();
  const seen = previewInventory(db, { lines: [{ item: milk, fact: 900 }] }, { now: NOW });
  receiveDelivery(db, { date: '2026-11-10', supplierId: null, lines: [{ item: milk, packs: 1, price: 98 }] }, ctx);
  let e;
  try { applyInventory(db, { lines: [{ item: milk, fact: 900 }], expect: { [milk]: seen.rows[0].book } }, ctx); } catch (x) { e = x; }
  assert.equal(e?.message, 'changed');
  assert.equal(e.preview.rows[0].book, 2000);
  assert.equal(moveCount(db, 'count'), 0);
  assert.equal(listInventories(db).length, 0);
});

test('инвентаризация: отмена целиком возвращает остатки и партии, повторная отмена отклоняется', () => {
  const { db, milk, sugar } = setup();
  const { id } = applyInventory(db, { lines: [{ item: milk, fact: 900 }, { item: sugar, fact: 5100 }] }, ctx);
  const r = reverseInventory(db, { id, why: 'ошибся' }, ctx);
  assert.deepEqual(r.negative, []);
  assert.equal(balance(db, milk), 1_000_000);
  assert.equal(balance(db, sugar), 5_000_000);
  assert.equal(Number(db.prepare('SELECT SUM(qty_left) AS q FROM stock_batches WHERE item_id = ?').get(milk).q), 1_000_000);
  assert.equal(Number(db.prepare('SELECT SUM(qty_left) AS q FROM stock_batches WHERE item_id = ?').get(sugar).q), 5_000_000);
  assert.equal(codeOf(() => reverseInventory(db, { id }, ctx)), 'not-reversible');
  assert.equal(codeOf(() => reverseInventory(db, { id: 999 }, ctx)), 'not-found');
  assert.equal(listInventories(db)[0].reversed, true);
});

/** Сироп: 500 г сахара на 1000 мл; латте 300 мл: молоко 200 мл и 20 мл сиропа. */
function withSyrup() {
  const s = setup();
  const semi = createSemi(s.db, { name: 'Сироп', unit: 'ml', yield: 1000, lines: [{ kind: 'item', ref: s.sugar, qty: 500 }] }, NOW).id;
  const latte = createMenuItem(s.db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  setLines(s.db, latte.sizeId, 1, [{ kind: 'item', ref: s.milk, qty: 200 }, { kind: 'semi', ref: semi, qty: 20 }]);
  return { ...s, semi, latte };
}

test('производство: партия списывает сырьё, даёт остаток и цену единицы; отмена возвращает', () => {
  const { db, sugar, semi } = withSyrup();
  assert.equal(listSemiStock(db)[0].tracked, false);
  const r = produce(db, { semi }, ctx);
  assert.deepEqual([r.cost, r.missing, r.negative], [50, [], []]);
  assert.equal(balance(db, sugar), 4_500_000);
  assert.equal(semiBalance(db, semi), 1_000_000);
  const st = listSemiStock(db)[0];
  assert.deepEqual([st.tracked, st.qty, st.unitCost], [true, 1000, 0.05]);
  assert.equal(codeOf(() => reverseMove(db, { id: Number(db.prepare("SELECT id FROM stock_moves WHERE kind = 'prod'").get().id) }, ctx)), 'use-production');
  assert.deepEqual(reverseProduction(db, { id: r.id, why: 'ошибка' }, ctx), { semi, negative: false });
  assert.equal(balance(db, sugar), 5_000_000);
  assert.equal(semiBalance(db, semi), 0);
  assert.equal(codeOf(() => reverseProduction(db, { id: r.id }, ctx)), 'not-reversible');
  assert.equal(produce(db, { semi, key: 'prod-key-0001' }, ctx).id, produce(db, { semi, key: 'prod-key-0001' }, ctx).id, 'ключ повтора');
});

test('производство: фактический выход пропорционально меняет расход; проверки', () => {
  const { db, sugar, semi } = withSyrup();
  const r = produce(db, { semi, qty: 500 }, ctx);
  assert.equal(r.cost, 25);
  assert.equal(balance(db, sugar), 4_750_000);
  assert.equal(codeOf(() => produce(db, { semi, qty: 0 }, ctx)), 'bad-qty');
  assert.equal(codeOf(() => produce(db, { semi, qty: 10_001 }, ctx)), 'bad-qty');
  assert.equal(codeOf(() => produce(db, { semi: 999 }, ctx)), 'bad-semi');
  assert.equal(codeOf(() => produce(db, { semi, date: '2026-11-11' }, ctx)), 'future-date');
  const spare = createSemi(db, { name: 'Запасной', unit: 'ml', yield: 100, lines: [{ kind: 'item', ref: sugar, qty: 10 }] }, NOW).id;
  archiveSemi(db, spare, true);
  assert.equal(codeOf(() => produce(db, { semi: spare }, ctx)), 'bad-semi');
});

test('производство: нет цены сырья и минус по сырью — партия записывается с предупреждением', () => {
  const { db, noPrice, sugar } = setup();
  const semi = createSemi(db, { name: 'Основа', unit: 'ml', yield: 1000, lines: [{ kind: 'item', ref: noPrice, qty: 400 }, { kind: 'item', ref: sugar, qty: 6000 }] }, NOW).id;
  const r = produce(db, { semi }, ctx);
  assert.equal(r.cost, null);
  assert.deepEqual(r.missing, ['Вода']);
  assert.deepEqual(r.negative.sort(), ['Вода', 'Сахар']);
  assert.equal(listSemiStock(db)[0].unitCost, null);
});

test('напиток берёт полуфабрикат с остатка после первой партии, а до неё раскрывается до сырья', () => {
  const { db, milk, sugar, semi, latte } = withSyrup();
  const before = sizeUsage(db, latte.sizeId);
  assert.deepEqual(before.semis, []);
  assert.deepEqual(before.rows.map(r => [r.item, r.qty]), [[milk, 200_000], [sugar, 10_000]]);
  produce(db, { semi }, ctx);
  const after = sizeUsage(db, latte.sizeId);
  assert.deepEqual(after.rows.map(r => r.item), [milk]);
  assert.deepEqual(after.semis, [{ semi, qty: 20_000 }]);
  spendSemi(db, { semi, qty: 20_000, day: '2026-11-10', at: NOW });
  assert.equal(semiBalance(db, semi), 980_000);
});

test('списание полуфабриката: только с остатком; по цене партии; «другое» требует комментарий', () => {
  const { db, semi } = withSyrup();
  assert.equal(codeOf(() => writeOffSemi(db, { semi, qty: 10, reason: 'defect' }, ctx)), 'bad-semi', 'без партий нельзя');
  produce(db, { semi }, ctx);
  const r = writeOffSemi(db, { semi, qty: 100, reason: 'defect' }, ctx);
  assert.deepEqual([r.cost, r.negative, r.balance], [5, false, 900]);
  assert.equal(codeOf(() => writeOffSemi(db, { semi, qty: 1, reason: 'other' }, ctx)), 'comment-required');
  assert.equal(codeOf(() => writeOffSemi(db, { semi, qty: 1, reason: 'bad' }, ctx)), 'bad-reason');
  assert.equal(writeOffSemi(db, { semi, qty: 2000, reason: 'defect' }, ctx).negative, true);
});
