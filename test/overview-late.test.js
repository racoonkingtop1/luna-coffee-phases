// Остатки долгов 6г: «задним числом» у поставки (день последней инвентаризации) и счётчик смен на «Обзоре» (SPEC 13.4, 13.3, 14.8г-г).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { overview } from '../src/db/owner.js';
import { createItem, openingBalance, stockSummary } from '../src/db/stock.js';
import { createMenuItem, setLines } from '../src/db/recipes.js';
import { recordShift, reverseShift } from '../src/db/shifts.js';
import { applyInventory, reverseInventory } from '../src/db/inventory.js';

const NOW = Date.parse('2026-11-10T10:00:00+05:00');
const base = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
const ctx = { ownerId: null, now: NOW };

function setup() {
  const db = openDb();
  const milk = createItem(db, { ...base, name: 'Молоко' }, NOW);
  openingBalance(db, { item: milk, qty: 50_000, price: 0.1 }, ctx);
  const latte = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  setLines(db, latte.sizeId, 1, [{ kind: 'item', ref: milk, qty: 200 }]);
  return { db, milk, latte };
}

test('день последней инвентаризации: нет — пусто, есть — её день, отменённая не считается', () => {
  const { db, milk } = setup();
  assert.equal(stockSummary(db, NOW).lastInventory, null);
  const a = applyInventory(db, { date: '2026-11-08', lines: [{ item: milk, fact: 49_000 }] }, ctx);
  assert.equal(stockSummary(db, NOW).lastInventory, '2026-11-08');
  const b = applyInventory(db, { date: '2026-11-09', lines: [{ item: milk, fact: 48_000 }] }, ctx);
  assert.equal(stockSummary(db, NOW).lastInventory, '2026-11-09', 'берётся самая поздняя');
  reverseInventory(db, { id: b.id, why: 'ошибка' }, ctx);
  assert.equal(stockSummary(db, NOW).lastInventory, '2026-11-08', 'отменённая не считается');
  reverseInventory(db, { id: a.id, why: 'ошибка' }, ctx);
  assert.equal(stockSummary(db, NOW).lastInventory, null);
});

test('«Обзор»: смены сегодня и порции без отменённых и без других дней', () => {
  const { db, latte } = setup();
  assert.deepEqual(overview(db, NOW).shifts, { today: 0, portions: 0 });
  recordShift(db, { date: '2026-11-10', lines: [{ size: latte.sizeId, qty: 3 }] }, ctx);
  const gone = recordShift(db, { date: '2026-11-10', lines: [{ size: latte.sizeId, qty: 7 }] }, ctx);
  recordShift(db, { date: '2026-11-10', lines: [{ size: latte.sizeId, qty: 2 }] }, ctx);
  recordShift(db, { date: '2026-11-09', lines: [{ size: latte.sizeId, qty: 9 }] }, ctx);
  assert.deepEqual(overview(db, NOW).shifts, { today: 3, portions: 12 });
  reverseShift(db, { id: gone.id, why: 'ошибка ввода' }, ctx);
  assert.deepEqual(overview(db, NOW).shifts, { today: 2, portions: 5 });
});
