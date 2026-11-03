// Часть 6а: склад. Позиции, поставщики, поставка с партиями и средней ценой, списание, начальный остаток, сторно, API и журнал (SPEC 14.8г-а).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';
import {
  createSupplier, renameSupplier, archiveSupplier, listSuppliers, createItem, updateItem, archiveItem, listItems, itemDetail, listMoves, listDeliveries,
  stockSummary, receiveDelivery, openingBalance, writeOff, reverseMove, reverseDelivery, itemState,
} from '../src/db/stock.js';

const at = (iso) => Date.parse(iso + '+05:00');
const NOW = at('2026-11-03T10:00:00');
const ctx = { ownerId: null, now: NOW };
const milk = { name: 'Молоко 3,2 %', category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 3, min: 5000, supplierId: null, shelfDays: 7, weekNorm: null };
const codeOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };

test('позиции: проверка полей, повтор названия, правка по версии, единица после движений, архив', () => {
  const db = openDb();
  const id = createItem(db, milk, NOW);
  assert.equal(codeOf(() => createItem(db, { ...milk, name: '  молоко 3,2 %  ' }, NOW)), 'name-taken');
  const bads = [
    [{ name: 'М' }, 'bad-name'], [{ category: 'x' }, 'bad-category'], [{ unit: 'kg' }, 'bad-unit'], [{ pack: 0.5 }, 'bad-pack'], [{ pack: 1.0001 }, 'bad-pack'],
    [{ packPrice: -1 }, 'bad-price'], [{ packPrice: 1.234 }, 'bad-price'], [{ lossPct: 91 }, 'bad-loss'], [{ lossPct: 1.5 }, 'bad-loss'], [{ min: -1 }, 'bad-min'],
    [{ supplierId: 99 }, 'bad-supplier'], [{ shelfDays: -1 }, 'bad-shelf'], [{ weekNorm: 'x' }, 'bad-week'],
  ];
  for (const [patch, code] of bads) assert.equal(codeOf(() => createItem(db, { ...milk, name: 'Другое', ...patch }, NOW)), code, JSON.stringify(patch));
  const d = itemDetail(db, id, NOW);
  assert.deepEqual([d.pack, d.packPrice, d.min, d.version, d.level], [1000, 98, 5000, 1, 'crit'], 'пустой склад при минимуме — критично');
  assert.equal(updateItem(db, id, 1, milk), null, 'то же самое — без изменений');
  const r = updateItem(db, id, 1, { ...milk, packPrice: 101 });
  assert.deepEqual([r.before.packPrice, r.after.packPrice, r.after.version], [98, 101, 2]);
  const stale = (() => { try { updateItem(db, id, 1, milk); } catch (e) { return e; } })();
  assert.equal(stale.message, 'version-conflict');
  assert.equal(stale.current.version, 2);
  openingBalance(db, { item: id, qty: 1000, price: 0.1 }, ctx);
  assert.equal(codeOf(() => updateItem(db, id, 2, { ...milk, unit: 'g' })), 'unit-locked');
  assert.equal(codeOf(() => archiveItem(db, id, true)), 'not-empty');
  writeOff(db, { item: id, qty: 1000, reason: 'defect' }, ctx);
  assert.deepEqual(archiveItem(db, id, true), { name: milk.name });
  assert.equal(listItems(db, NOW).length, 0);
  assert.equal(listItems(db, NOW, { archived: true }).length, 1);
  const other = createItem(db, milk, NOW);   // название освободилось
  assert.equal(codeOf(() => archiveItem(db, id, false)), 'name-taken');
  assert.ok(other > id);
});

test('поставщики: название 2–60 знаков без повторов, переименование, архив', () => {
  const db = openDb();
  const a = createSupplier(db, { name: 'Молочный двор', now: NOW });
  assert.equal(codeOf(() => createSupplier(db, { name: 'молочный  двор', now: NOW })), 'name-taken');
  assert.equal(codeOf(() => createSupplier(db, { name: 'М', now: NOW })), 'bad-name');
  assert.deepEqual(renameSupplier(db, { id: a, name: 'Молочный двор' }), null);
  assert.deepEqual(renameSupplier(db, { id: a, name: 'Зерно и К' }), { from: 'Молочный двор', to: 'Зерно и К' });
  assert.equal(codeOf(() => renameSupplier(db, { id: 99, name: 'Ещё' })), 'not-found');
  archiveSupplier(db, { id: a, archived: true });
  assert.equal(codeOf(() => createItem(db, { ...milk, supplierId: a }, NOW)), 'bad-supplier', 'архивного поставщика выбрать нельзя');
  assert.deepEqual(listSuppliers(db).map(s => [s.name, s.archived]), [['Зерно и К', true]]);
});

test('поставка: приход, партия и срок годности, средняя цена, скачок цены, повтор по ключу', () => {
  const db = openDb();
  const sup = createSupplier(db, { name: 'Молочный двор', now: NOW });
  const id = createItem(db, { ...milk, supplierId: sup }, NOW);
  openingBalance(db, { item: id, qty: 10000, price: 0.1 }, ctx);
  const r = receiveDelivery(db, { date: '2026-11-03', supplierId: sup, invoice: 'МД-4821', key: 'delivery-key-1', lines: [{ item: id, packs: 10, price: 140 }] }, ctx);
  assert.equal(r.total, 1400);
  assert.deepEqual([r.lines[0].qty, r.lines[0].jump, r.lines[0].avgBefore, r.lines[0].avgAfter], [10000, true, 0.1, 0.12], '140 против 98 — скачок; средняя (10000×0,1 + 10000×0,14) ÷ 20000');
  const d = itemDetail(db, id, NOW);
  assert.equal(d.qty, 20000);
  assert.deepEqual(d.batches.map(b => [b.qtyLeft, b.expires]), [[10000, '2026-11-10'], [10000, '2026-11-10']], 'срок = дата + срок хранения 7 дней');
  const again = receiveDelivery(db, { date: '2026-11-03', key: 'delivery-key-1', lines: [{ item: id, packs: 10, price: 140 }] }, ctx);
  assert.equal(again.repeat, true);
  assert.equal(itemDetail(db, id, NOW).qty, 20000, 'повтор с тем же ключом ничего не добавил');
  assert.equal(listDeliveries(db).length, 1);
  assert.deepEqual(listDeliveries(db)[0].supplier, 'Молочный двор');
  // с нулевым остатком берётся цена прихода
  const id2 = createItem(db, { ...milk, name: 'Сироп', shelfDays: null }, NOW);
  const r2 = receiveDelivery(db, { lines: [{ item: id2, packs: 2.5, price: 200, expires: '2027-01-01' }] }, ctx);
  assert.deepEqual([r2.lines[0].qty, r2.total, r2.lines[0].avgAfter], [2500, 500, 0.2]);
  assert.equal(itemDetail(db, id2, NOW).batches[0].expires, '2027-01-01');
});

test('поставка: ошибки ничего не записывают', () => {
  const db = openDb();
  const id = createItem(db, milk, NOW), id2 = createItem(db, { ...milk, name: 'Сахар' }, NOW);
  const ok = { item: id, packs: 1, price: 98 };
  const bads = [
    [{ lines: [] }, 'no-lines'], [{ lines: 'x' }, 'no-lines'], [{ date: '2026-11-04', lines: [ok] }, 'future-date'], [{ date: '2026-02-30', lines: [ok] }, 'future-date'],
    [{ lines: [ok, ok] }, 'dup-item'], [{ lines: [{ ...ok, packs: 0 }] }, 'bad-qty'], [{ lines: [{ ...ok, packs: 1.0001 }] }, 'bad-qty'], [{ lines: [{ ...ok, price: -1 }] }, 'bad-price'],
    [{ lines: [{ ...ok, item: 99 }] }, 'bad-item'], [{ lines: [ok, { ...ok, item: id2, expires: '2026-11-02' }] }, 'bad-expires'], [{ lines: [ok], supplierId: 9 }, 'bad-supplier'],
    [{ lines: [ok], key: 'коротко' }, 'bad-key'], [{ lines: [ok], invoice: 'x'.repeat(41) }, 'bad-invoice'],
  ];
  for (const [b, code] of bads) assert.equal(codeOf(() => receiveDelivery(db, b, ctx)), code, JSON.stringify(b));
  assert.equal(listMoves(db).length, 0);
  assert.equal(listDeliveries(db).length, 0);
});

test('списание: самая старая партия первой, выбранная партия «просрочки», минус, стоимость, сторно возвращает партии', () => {
  const db = openDb();
  const id = createItem(db, milk, NOW);
  openingBalance(db, { item: id, qty: 10000, price: 0.1, expires: '2026-11-05' }, ctx);
  receiveDelivery(db, { lines: [{ item: id, packs: 10, price: 120, expires: '2026-11-20' }] }, ctx);
  assert.equal(itemDetail(db, id, NOW).avgPrice, 0.11);
  const w = writeOff(db, { item: id, qty: 12000, reason: 'defect', key: 'writeoff-key-1' }, ctx);
  assert.deepEqual([w.cost, w.negative, w.balance], [1320, false, 8000]);
  assert.deepEqual(itemDetail(db, id, NOW).batches.map(b => b.qtyLeft), [8000], 'первая партия закрыта, из второй снято 2000');
  assert.equal(writeOff(db, { item: id, qty: 12000, reason: 'defect', key: 'writeoff-key-1' }, ctx).repeat, true);
  assert.equal(itemDetail(db, id, NOW).qty, 8000);
  // сторно возвращает остаток и обе партии
  const rev = reverseMove(db, { id: w.id, why: 'ошиблись' }, ctx);
  assert.equal(rev.negative, false);
  assert.deepEqual(itemDetail(db, id, NOW).batches.map(b => b.qtyLeft), [10000, 10000]);
  assert.equal(codeOf(() => reverseMove(db, { id: w.id }, ctx)), 'not-reversible', 'дважды нельзя');
  assert.equal(codeOf(() => reverseMove(db, { id: rev.id }, ctx)), 'not-reversible', 'сторно сторно не отменить');
  // «просрочка» с выбором партии
  const second = itemDetail(db, id, NOW).batches[1].id;
  writeOff(db, { item: id, qty: 3000, reason: 'expired', batch: second }, ctx);
  assert.deepEqual(itemDetail(db, id, NOW).batches.map(b => b.qtyLeft), [10000, 7000]);
  assert.equal(codeOf(() => writeOff(db, { item: id, qty: 1, reason: 'defect', batch: second }, ctx)), 'bad-batch', 'партию выбирают только для просрочки');
  // уход в минус разрешён
  const big = writeOff(db, { item: id, qty: 30000, reason: 'treat' }, ctx);
  assert.deepEqual([big.negative, big.balance], [true, -13000]);
  assert.equal(itemDetail(db, id, NOW).level, 'crit');
  const bads = [[{ qty: 0 }, 'bad-qty'], [{ qty: 1.0001 }, 'bad-qty'], [{ reason: 'x' }, 'bad-reason'], [{ reason: 'other' }, 'comment-required'], [{ item: 99 }, 'bad-item'], [{ comment: 'x'.repeat(121) }, 'bad-comment']];
  for (const [p, code] of bads) assert.equal(codeOf(() => writeOff(db, { item: id, qty: 1, reason: 'defect', ...p }, ctx)), code, JSON.stringify(p));
  assert.equal(writeOff(db, { item: id, qty: 1, reason: 'other', comment: 'пролили на пол' }, ctx).negative, true);
});

test('начальный остаток: один раз и только до других движений; отмена поставки возвращает среднюю цену', () => {
  const db = openDb();
  const id = createItem(db, milk, NOW);
  assert.equal(codeOf(() => openingBalance(db, { item: id, qty: 0, price: 0.1 }, ctx)), 'bad-qty');
  assert.equal(codeOf(() => openingBalance(db, { item: id, qty: 5, price: 0.00001 }, ctx)), 'bad-price');
  const o = openingBalance(db, { item: id, qty: 10000, price: 0.1 }, ctx);
  assert.equal(codeOf(() => openingBalance(db, { item: id, qty: 1, price: 0.1 }, ctx)), 'has-moves');
  const r = receiveDelivery(db, { lines: [{ item: id, packs: 10, price: 120 }] }, ctx);
  assert.equal(itemDetail(db, id, NOW).avgPrice, 0.11);
  writeOff(db, { item: id, qty: 15000, reason: 'defect' }, ctx);
  const back = reverseDelivery(db, { id: r.id, why: 'не та накладная' }, ctx);
  assert.deepEqual(back.negative, [id], 'часть поставки уже списана — остаток ушёл в минус');
  const d = itemDetail(db, id, NOW);
  assert.deepEqual([d.qty, d.avgPrice], [-5000, 0.1]);
  assert.equal(codeOf(() => reverseDelivery(db, { id: r.id }, ctx)), 'not-reversible');
  assert.equal(codeOf(() => reverseMove(db, { id: listMoves(db, { item: id }).find(m => m.kind === 'reversal').id }, ctx)), 'not-reversible');
  assert.equal(codeOf(() => reverseMove(db, { id: o.id, why: 'x'.repeat(81) }, ctx)), 'bad-reason');
  assert.equal(listDeliveries(db)[0].reversed, true);
  // сторно начального остатка разрешено, и тогда его можно ввести заново только если движений нет — они есть
  const rv = reverseMove(db, { id: o.id, why: 'неверное количество' }, ctx);
  assert.equal(rv.kind, 'opening');
  assert.equal(codeOf(() => openingBalance(db, { item: id, qty: 1, price: 0.1 }, ctx)), 'has-moves');
});

test('состояние: остаток ниже минимума, запас в днях, срок годности', () => {
  const t = '2026-11-03';
  assert.deepEqual(itemState({ qty: 4, min: 5, weekNorm: null, nextExpiry: null }, t), { level: 'crit', days: null, expiry: null });
  assert.equal(itemState({ qty: 0, min: 0, weekNorm: null, nextExpiry: null }, t).level, 'idle');
  assert.equal(itemState({ qty: 10, min: 0, weekNorm: null, nextExpiry: null }, t).level, 'ok');
  assert.equal(itemState({ qty: -1, min: 0, weekNorm: null, nextExpiry: null }, t).level, 'crit');
  assert.deepEqual(itemState({ qty: 2, min: 0, weekNorm: 7, nextExpiry: null }, t).level, 'crit');       // 2 дня
  assert.deepEqual(itemState({ qty: 5, min: 0, weekNorm: 7, nextExpiry: null }, t).level, 'warn');       // 5 дней
  assert.deepEqual(itemState({ qty: 7, min: 0, weekNorm: 7, nextExpiry: null }, t).level, 'ok');         // 7 дней
  const e = (d) => itemState({ qty: 10, min: 0, weekNorm: null, nextExpiry: d }, t).expiry;
  assert.deepEqual([e('2026-11-02').level, e('2026-11-06').level, e('2026-11-07').level, e('2026-11-10').level, e('2026-11-11').level], ['crit', 'crit', 'warn', 'warn', 'ok']);
});

test('API: полный путь владельца, журнал действий, «Позиции на исходе», ошибки и права', async () => {
  const db = openDb();
  createOwner(db, { login: 'boss', password: 'test-password-12345', now: NOW });
  const server = createApi({ db, now: () => NOW, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'test-pepper' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, path, token, body) => {
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: await res.json() };
    };
    const o = (await call('POST', '/api/owner/login', null, { login: 'boss', password: 'test-password-12345' })).json.token;
    assert.equal((await call('GET', '/api/owner/stock', null)).status, 401);
    assert.equal((await call('POST', '/api/owner/stock/writeoff', null, {})).status, 401);

    const sup = (await call('POST', '/api/owner/stock/suppliers', o, { name: 'Молочный двор' })).json.id;
    assert.equal((await call('POST', '/api/owner/stock/suppliers', o, { name: 'Молочный двор' })).json.error, 'name-taken');
    const bad = await call('POST', '/api/owner/stock/items', o, { ...milk, pack: 0 });
    assert.deepEqual([bad.status, bad.json.error], [400, 'bad-pack']);
    const id = (await call('POST', '/api/owner/stock/items', o, { ...milk, supplierId: sup })).json.id;
    assert.equal((await call('GET', '/api/owner/overview', o)).json.stock.low, 1, 'нулевой остаток при минимуме — на исходе');

    const first = await call('POST', '/api/owner/stock/delivery', o, { date: '2026-11-03', invoice: 'МД-1', key: 'api-delivery-1', lines: [{ item: id, packs: 10, price: 98 }] });
    assert.deepEqual([first.status, first.json.total], [201, 980]);
    assert.equal((await call('POST', '/api/owner/stock/delivery', o, { date: '2026-11-03', key: 'api-delivery-1', lines: [{ item: id, packs: 10, price: 98 }] })).status, 200);
    const future = await call('POST', '/api/owner/stock/delivery', o, { date: '2026-11-09', lines: [{ item: id, packs: 1, price: 98 }] });
    assert.deepEqual([future.status, future.json.error], [400, 'future-date']);
    assert.equal((await call('GET', '/api/owner/overview', o)).json.stock.low, 0);

    const list = (await call('GET', '/api/owner/stock', o)).json;
    assert.deepEqual([list.items.length, list.items[0].qty, list.suppliers.length, list.summary.items], [1, 10000, 1, 1]);
    const w = await call('POST', '/api/owner/stock/writeoff', o, { item: id, qty: 500, reason: 'tasting' });
    assert.equal(w.status, 201);
    assert.equal((await call('POST', '/api/owner/stock/writeoff', o, { item: id, qty: 500, reason: 'other' })).json.error, 'comment-required');
    const wl = (await call('GET', '/api/owner/stock/moves?kind=writeoff', o)).json.items;
    assert.deepEqual([wl.length, wl[0].kind, wl[0].itemName], [1, 'writeoff', milk.name]);
    assert.equal((await call('GET', '/api/owner/stock/moves?kind=receipt', o)).json.error, 'bad-query');

    // правка по версии
    const ok = await call('POST', `/api/owner/stock/items/${id}`, o, { ...milk, supplierId: sup, min: 3000, version: 1 });
    assert.deepEqual([ok.status, ok.json.changed], [200, true]);
    const stale = await call('POST', `/api/owner/stock/items/${id}`, o, { ...milk, supplierId: sup, min: 1000, version: 1 });
    assert.deepEqual([stale.status, stale.json.error, stale.json.current.version], [409, 'version-conflict', 2]);

    const detail = (await call('GET', `/api/owner/stock/items/${id}`, o)).json;
    assert.deepEqual([detail.item.qty, detail.moves.length], [9500, 2]);
    const rev = await call('POST', `/api/owner/stock/moves/${w.json.id}/reverse`, o, { why: 'ошиблись' });
    assert.deepEqual([rev.status, rev.json.negative], [200, false]);
    assert.equal((await call('POST', `/api/owner/stock/moves/${w.json.id}/reverse`, o, { why: 'ещё раз' })).json.error, 'not-reversible');
    assert.equal((await call('POST', `/api/owner/stock/deliveries/${first.json.id}/reverse`, o, { why: 'не та' })).status, 200);
    assert.equal((await call('GET', '/api/owner/stock/moves?limit=500', o)).json.error, 'bad-query');
    assert.equal((await call('GET', '/api/owner/stock/deliveries', o)).json.items[0].reversed, true);
    assert.equal((await call('POST', `/api/owner/stock/items/${id}/archive`, o, { archived: true })).status, 200);
    assert.equal((await call('GET', '/api/owner/stock/items/999', o)).status, 404);

    const log = (await call('GET', '/api/owner/audit', o)).json.items.map(e => e.action).filter(a => /^(stock|supplier)/.test(a)).reverse();
    assert.deepEqual(log, ['supplier-create', 'stock-item-create', 'stock-delivery', 'stock-writeoff', 'stock-item-update', 'stock-reverse', 'stock-reverse', 'stock-item-archive']);
    assert.equal(stockSummary(db, NOW).items, 0);
  } finally { server.close(); }
});
