// Часть 6г3: закупка по формуле 13.4, «Заказано», минимальный заказ, параметры расчёта (SPEC 14.8г-г).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';
import { createItem, updateItem, openingBalance, receiveDelivery, reverseDelivery, listItems } from '../src/db/stock.js';
import { createMenuItem, setLines } from '../src/db/recipes.js';
import { recordShift } from '../src/db/shifts.js';
import { plan, needOf, setOrdered, markOrdered, purchaseParams } from '../src/db/purchase.js';
import { setCalcSettings } from '../src/db/calc-settings.js';

const NOW = Date.parse('2026-11-10T10:00:00+05:00');
const base = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
const ctx = { ownerId: null, now: NOW };
const codeOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };

function setup() {
  const db = openDb();
  const mk = (b, qty = 0) => { const id = createItem(db, { ...base, ...b }, NOW); if (qty) openingBalance(db, { item: id, qty, price: 0.1 }, ctx); return id; };
  return { db, mk };
}
const line = (db, id) => plan(db, NOW).lines.find(l => l.item === id);

test('закупка: расход по норме × (покрытие + доставка), минус остаток, вверх до упаковок', () => {
  const { db, mk } = setup();
  const a = mk({ name: 'Сахар', unit: 'g', weekNorm: 7000 }, 2000);
  const l = line(db, a);
  assert.deepEqual([l.perDay, l.forecast, l.target, l.need, l.packs, l.reason, l.sum], [1000, 8000, 8000, 6000, 6, 'forecast', 6 * 98]);
  assert.deepEqual([purchaseParams(db).cover, plan(db, NOW).horizon], [7, 8]);
});

test('закупка: минимум выше прогноза, «Заказано» уменьшает, минимальный заказ поднимает число упаковок', () => {
  const { db, mk } = setup();
  const m = mk({ name: 'Сироп', min: 5000, weekNorm: 700 }, 1000);
  assert.deepEqual([line(db, m).reason, line(db, m).packs], ['min', 4]);
  setOrdered(db, { item: m, qty: 3000 });
  assert.equal(line(db, m).packs, 1, 'нужно 4000 − заказано 3000');
  setOrdered(db, { item: m, qty: 4000 });
  assert.equal(line(db, m), undefined, 'заказано покрывает цель, позиции в списке нет');
  setOrdered(db, { item: m, qty: 0 });
  db.prepare('UPDATE stock_items SET min_order = 10 WHERE id = ?').run(m);
  const l = line(db, m);
  assert.deepEqual([l.packs, l.raised, l.minOrder], [10, true, 10]);
});

test('закупка: остаток в минусе увеличивает закупку; нет цены — сумма пустая, итог без этой позиции', () => {
  const { db, mk } = setup();
  const a = mk({ name: 'Вода', min: 2000 }, 1000);
  db.prepare("INSERT INTO stock_moves (item_id, kind, day, qty_milli, at) VALUES (?, 'writeoff', '2026-11-10', -3000000, ?)").run(a, NOW);
  assert.equal(line(db, a).packs, 4, 'цель 2000 − остаток (−2000) = 4000');
  const b = mk({ name: 'Ваниль', min: 1000, packPrice: 0 });
  const p = plan(db, NOW);
  assert.deepEqual([p.missing, line(db, b).sum, p.total], [['Ваниль'], null, 4 * 98]);
});

test('закупка: порядок по поставщику и названию, позиции в архиве не считаются, нет прогноза и минимума — отдельной строкой', () => {
  const { db, mk } = setup();
  const s1 = 1, s2 = 2;
  db.prepare("INSERT INTO suppliers (id, name, name_key, created_at) VALUES (1, 'Ястреб', 'ястреб', ?), (2, 'Метро', 'метро', ?)").run(NOW, NOW);
  mk({ name: 'Зерно', unit: 'g', min: 1000, supplierId: s1 });
  mk({ name: 'Молоко', min: 1000, supplierId: s2 });
  mk({ name: 'Лента', unit: 'pcs', min: 1000 });
  const arch = mk({ name: 'Старое', min: 1000, supplierId: s2 });
  db.prepare('UPDATE stock_items SET archived = 1 WHERE id = ?').run(arch);
  assert.deepEqual(plan(db, NOW).lines.map(l => l.name), ['Молоко', 'Зерно', 'Лента'], 'Метро, Ястреб, потом без поставщика');

  const milk = mk({ name: 'Сливки' }, 9000);
  const cup = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  setLines(db, cup.sizeId, 1, [{ kind: 'item', ref: milk, qty: 200 }]);
  recordShift(db, { date: '2026-11-09', lines: [{ size: cup.sizeId, qty: 3 }] }, ctx);
  assert.deepEqual(plan(db, NOW).noForecast, ['Сливки'], 'расход есть, но данных меньше трёх дней, нормы и минимума нет');
});

test('«Отметить заказанным»: прибавляет упаковки, повтор по ключу не удваивает, изменившийся список — ошибка', () => {
  const { db, mk } = setup();
  const a = mk({ name: 'Сахар', unit: 'g', weekNorm: 7000 }, 2000), b = mk({ name: 'Соль', unit: 'g', min: 3000 });
  const lines = plan(db, NOW).lines.map(l => ({ item: l.item, packs: l.packs }));
  assert.equal(lines.length, 2);
  assert.equal(codeOf(() => markOrdered(db, { lines: [{ item: a, packs: 5 }], key: 'mark-key-001' }, ctx)), 'changed');
  assert.equal(codeOf(() => markOrdered(db, { lines: [], key: 'mark-key-001' }, ctx)), 'no-lines');
  const r = markOrdered(db, { lines, key: 'mark-key-001' }, ctx);
  assert.deepEqual([r.count, r.total, r.repeat], [2, 6 * 98 + 3 * 98, undefined]);
  assert.equal(markOrdered(db, { lines, key: 'mark-key-001' }, ctx).repeat, true);
  assert.deepEqual(plan(db, NOW).lines, [], 'после отметки список пуст');
  assert.equal(listItems(db, NOW).find(i => i.id === a).ordered, 6000);
  assert.equal(listItems(db, NOW).find(i => i.id === b).ordered, 3000);
});

test('поставка гасит «Заказано» не ниже нуля, отмена поставки его не возвращает', () => {
  const { db, mk } = setup();
  const a = mk({ name: 'Сахар', unit: 'g', min: 5000 });
  setOrdered(db, { item: a, qty: 3000 });
  const d = receiveDelivery(db, { lines: [{ item: a, packs: 2, price: 98 }] }, ctx);
  assert.equal(listItems(db, NOW).find(i => i.id === a).ordered, 1000);
  receiveDelivery(db, { lines: [{ item: a, packs: 5, price: 98 }] }, ctx);
  assert.equal(listItems(db, NOW).find(i => i.id === a).ordered, 0);
  reverseDelivery(db, { id: d.id }, ctx);
  assert.equal(listItems(db, NOW).find(i => i.id === a).ordered, 0);
});

test('проверки: «Заказано», параметры расчёта, минимальный заказ позиции', () => {
  const { db, mk } = setup();
  const a = mk({ name: 'Сахар', unit: 'g' });
  assert.equal(codeOf(() => setOrdered(db, { item: a, qty: -1 })), 'bad-qty');
  assert.equal(codeOf(() => setOrdered(db, { item: a, qty: 2_000_000 })), 'bad-qty');
  assert.equal(codeOf(() => setOrdered(db, { item: 999, qty: 1 })), 'bad-item');
  const all = { target: 30, crit: 45, cover: 7, delivery: 1 };
  assert.equal(codeOf(() => setCalcSettings(db, { ...all, cover: 0 })), 'bad-value');
  assert.equal(codeOf(() => setCalcSettings(db, { ...all, delivery: 31 })), 'bad-value');
  assert.equal(codeOf(() => setCalcSettings(db, { ...all, cover: 7.5 })), 'bad-value');
  const r = setCalcSettings(db, { ...all, cover: 14, delivery: 2 });
  assert.deepEqual([r.before.cover, r.after.cover, plan(db, NOW).horizon], [7, 14, 16]);
  assert.equal(codeOf(() => updateItem(db, a, 1, { ...base, name: 'Сахар', unit: 'g', minOrder: 0 })), 'bad-min-order');
  updateItem(db, a, 1, { ...base, name: 'Сахар', unit: 'g', minOrder: 12 });
  assert.equal(listItems(db, NOW).find(i => i.id === a).minOrder, 12);
  updateItem(db, a, 2, { ...base, name: 'Сахар', unit: 'g', min: 100 });
  assert.equal(listItems(db, NOW).find(i => i.id === a).minOrder, 12, 'без поля минимальный заказ не сбрасывается');
});

test('расчёт одной позиции: ничего не нужно — null', () => {
  const i = { perDay: null, weekNorm: null, min: 0, qty: 5, ordered: 0, pack: 1, minOrder: 1 };
  assert.equal(needOf(i, 8), null);
  assert.equal(needOf({ ...i, perDay: 1, qty: 8 }, 8), null, 'остаток равен цели');
  assert.equal(needOf({ ...i, perDay: 1, qty: 7.5 }, 8).packs, 1);
});

test('«Требует внимания»: строка «В закупку» пропадает, когда заказанного хватает, и возвращается при сбросе', async () => {
  const { db, mk } = setup();
  createOwner(db, { login: 'boss', password: 'test-password-12345', now: NOW });
  const m = mk({ name: 'Сироп', min: 5000 }, 1000);                          // остаток ниже минимума: уровень «критично»
  const server = createApi({ db, now: () => NOW, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'test-pepper' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (path, token, body) => (await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
    const o = (await call('/api/owner/login', null, { login: 'boss', password: 'test-password-12345' })).token;
    const buy = async () => (await call('/api/owner/overview', o)).attention.buy.map(x => x.name);
    assert.deepEqual(await buy(), ['Сироп']);
    setOrdered(db, { item: m, qty: 3000 });
    assert.deepEqual(await buy(), ['Сироп'], 'заказано меньше нужного: строка остаётся');
    setOrdered(db, { item: m, qty: 4000 });
    assert.deepEqual(await buy(), [], 'заказано покрывает цель: строки нет');
    setOrdered(db, { item: m, qty: 0 });
    assert.deepEqual(await buy(), ['Сироп']);
  } finally { server.close(); }
});
