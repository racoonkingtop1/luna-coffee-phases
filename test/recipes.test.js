// Часть 6б: напитки. Позиции меню, размеры, состав, полуфабрикаты, добавки, себестоимость, меню и цены (SPEC 14.8г-б).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createItem, archiveItem, updateItem, openingBalance } from '../src/db/stock.js';
import { setSetting } from '../src/db/params.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';
import {
  createMenuItem, updateMenuItem, archiveMenuItem, copyMenuItem, addSize, setLines, setPrice, createModifier, updateModifier, archiveModifier,
  createSemi, updateSemi, archiveSemi, listMenu, listSemis, usedIn,
} from '../src/db/recipes.js';

const NOW = Date.parse('2026-11-03T10:00:00+05:00');
const base = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 3, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
const codeOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };
const errOf = (fn) => { try { fn(); } catch (e) { return e; } return null; };

/** Склад из примера: молоко (потери 3 %), зерно, стакан, овсяное молоко, сахар, вода. Цены только справочные. */
function setup() {
  const db = openDb();
  const mk = (b) => createItem(db, { ...base, ...b }, NOW);
  const s = {
    milk: mk({ name: 'Молоко 3,2 %' }),
    bean: mk({ name: 'Зерно эспрессо', category: 'food', unit: 'g', packPrice: 1800, lossPct: 0 }),
    cup: mk({ name: 'Стакан 300 мл', category: 'household', unit: 'pcs', pack: 50, packPrice: 250, lossPct: 0 }),
    oat: mk({ name: 'Овсяное молоко', packPrice: 190, lossPct: 0 }),
    sugar: mk({ name: 'Сахар', category: 'food', unit: 'g', packPrice: 80, lossPct: 0 }),
    water: mk({ name: 'Вода', packPrice: 10, lossPct: 0 }),
  };
  return { db, s };
}
const latte = (s) => [{ kind: 'item', ref: s.bean, qty: 18 }, { kind: 'item', ref: s.milk, qty: 200 }, { kind: 'item', ref: s.cup, qty: 1 }];
const sizeOf = (db, id, vol = 300) => listMenu(db).find(m => m.id === id).sizes.find(x => x.volume === vol);

test('меню: позиция с размером, название без повторов, размеры, «без объёма», копия, архив', () => {
  const { db } = setup();
  const a = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  assert.equal(codeOf(() => createMenuItem(db, { name: ' латте ', section: 'coffee', volume: 300, price: 1 }, NOW)), 'name-taken');
  assert.equal(codeOf(() => createMenuItem(db, { name: 'Л', section: 'coffee', volume: 300, price: 1 }, NOW)), 'bad-name');
  assert.equal(codeOf(() => createMenuItem(db, { name: 'Мокко', section: 'sweet', volume: 300, price: 1 }, NOW)), 'bad-section');
  assert.equal(codeOf(() => createMenuItem(db, { name: 'Мокко', section: 'coffee', volume: 350, price: 1 }, NOW)), 'bad-volume');
  assert.equal(codeOf(() => createMenuItem(db, { name: 'Мокко', section: 'coffee', volume: 300, price: 12.5 }, NOW)), 'bad-price');
  assert.equal(codeOf(() => createMenuItem(db, { name: 'Мокко', section: 'coffee', volume: 300, price: -1 }, NOW)), 'bad-price');

  assert.equal(codeOf(() => addSize(db, a.id, { volume: 300, price: 1 })), 'size-exists');
  assert.equal(codeOf(() => addSize(db, a.id, { volume: null, price: 1 })), 'bad-volume', '«без объёма» не сочетается с объёмами');
  addSize(db, a.id, { volume: 400, price: 280 });
  assert.deepEqual(listMenu(db)[0].sizes.map(x => [x.volume, x.price]), [[300, 240], [400, 280]]);
  const esp = createMenuItem(db, { name: 'Эспрессо', section: 'coffee', volume: null, price: 120 }, NOW);
  assert.equal(codeOf(() => addSize(db, esp.id, { volume: 300, price: 1 })), 'bad-volume');
  assert.equal(codeOf(() => addSize(db, a.id, { volume: 400, price: 1, copyFrom: 999 })), 'size-exists');

  const upd = updateMenuItem(db, a.id, 1, { name: 'Латте классический', section: 'signature' });
  assert.deepEqual(upd.after, { name: 'Латте классический', section: 'signature', kind: 'drink' });
  assert.equal(updateMenuItem(db, a.id, 2, { name: 'Латте классический', section: 'signature' }), null);
  const stale = errOf(() => updateMenuItem(db, a.id, 1, { name: 'Другое', section: 'coffee' }));
  assert.deepEqual([stale.message, stale.current.version], ['version-conflict', 2]);

  const c = copyMenuItem(db, a.id, NOW), c2 = copyMenuItem(db, a.id, NOW);
  assert.deepEqual([c.name, c2.name], ['Латте классический (копия)', 'Латте классический (копия 2)']);
  assert.deepEqual(listMenu(db).find(m => m.id === c.id).sizes.map(x => x.price), [240, 280]);

  assert.deepEqual(archiveMenuItem(db, a.id, true), { name: 'Латте классический' });
  assert.equal(archiveMenuItem(db, a.id, true), null);
  assert.equal(listMenu(db).some(m => m.id === a.id), false);
  assert.equal(listMenu(db, { archived: true })[0].id, a.id);
  createMenuItem(db, { name: 'Латте классический', section: 'coffee', volume: 300, price: 1 }, NOW);
  assert.equal(codeOf(() => archiveMenuItem(db, a.id, false)), 'name-taken');
});

test('себестоимость: справочная цена с потерями, одно округление, средняя цена после прихода, уровни и подсказка', () => {
  const { db, s } = setup();
  const m = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  const sizeId = listMenu(db)[0].sizes[0].id;
  assert.equal(sizeOf(db, m.id).cost, 0, 'состав пуст: себестоимость 0');
  setLines(db, sizeId, 1, latte(s));
  // зерно 18 × 180 + молоко 200 × 9,8 ÷ 0,97 + стакан 500 = 3240 + 2020,6186 + 500 = 5760,6186 коп. → 5761 один раз
  let z = sizeOf(db, m.id);
  assert.deepEqual([z.cost, z.refPrice, z.missing, z.share, z.level, z.hint, z.margin, z.markup], [57.61, true, [], 24, 'ok', null, 182.39, 316.6]);
  assert.deepEqual(z.lines.map(l => [l.name, l.qty, l.sum, l.refPrice]), [['Зерно эспрессо', 18, 32.4, true], ['Молоко 3,2 %', 200, 20.21, true], ['Стакан 300 мл', 1, 5, true]]);

  // приход: начальный остаток молока по 0,12 ₽/мл — теперь средняя цена: 200 × 12 ÷ 0,97 = 2474,2268 → 6214 коп.
  openingBalance(db, { item: s.milk, qty: 10000, price: 0.12 }, { ownerId: null, now: NOW });
  z = sizeOf(db, m.id);
  assert.deepEqual([z.cost, z.lines[1].refPrice, z.lines[0].refPrice], [62.14, false, true]);

  // цена 120 ₽: доля 51,8 % выше красной границы, подсказка — вверх до 5 ₽
  setPrice(db, sizeId, 2, 120, { now: NOW });
  z = sizeOf(db, m.id);
  assert.deepEqual([z.share, z.level, z.hint], [51.8, 'crit', 210]);
  setPrice(db, sizeId, 3, 200, { now: NOW });
  assert.deepEqual([sizeOf(db, m.id).share, sizeOf(db, m.id).level, sizeOf(db, m.id).hint], [31.1, 'warn', 210]);
  setSetting(db, 'target_share', '35');
  assert.deepEqual([sizeOf(db, m.id).level, sizeOf(db, m.id).hint], ['ok', null], 'цель из настроек');
  setPrice(db, sizeId, 4, 0, { now: NOW });
  assert.deepEqual([sizeOf(db, m.id).level, sizeOf(db, m.id).share, sizeOf(db, m.id).hint], ['noprice', null, 180], 'цена 0: «цена не задана», подсказка есть (6214 ÷ 0,35 → 17754 → 180 ₽)');
});

test('нет цены: «не хватает цен», себестоимость пустая, а не ноль', () => {
  const { db, s } = setup();
  const free = createItem(db, { ...base, name: 'Салфетки', unit: 'pcs', packPrice: 0, lossPct: 0 }, NOW);
  const m = createMenuItem(db, { name: 'Чай', section: 'noncoffee', volume: null, price: 180 }, NOW);
  const sizeId = listMenu(db)[0].sizes[0].id;
  setLines(db, sizeId, 1, [{ kind: 'item', ref: s.bean, qty: 4 }, { kind: 'item', ref: free, qty: 2 }]);
  const z = sizeOf(db, m.id, null);
  assert.deepEqual([z.cost, z.missing, z.share, z.level, z.margin, z.hint], [null, ['Салфетки'], null, null, null, null]);
  openingBalance(db, { item: free, qty: 100, price: 0.5 }, { ownerId: null, now: NOW });
  assert.deepEqual([sizeOf(db, m.id, null).cost, sizeOf(db, m.id, null).missing], [8.2, []], '4 г × 1,8 ₽ + 2 шт × 0,5 ₽');
});

test('состав: поля, повтор, архивный компонент, версия, история цен', () => {
  const { db, s } = setup();
  createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  const sizeId = listMenu(db)[0].sizes[0].id;
  const bad = (lines) => codeOf(() => setLines(db, sizeId, 1, lines));
  assert.equal(bad([{ kind: 'item', ref: s.milk, qty: 0 }]), 'bad-qty');
  assert.equal(bad([{ kind: 'item', ref: s.milk, qty: 0.0001 }]), 'bad-qty');
  assert.equal(bad([{ kind: 'item', ref: s.milk, qty: 1 }, { kind: 'item', ref: s.milk, qty: 2 }]), 'dup-component');
  assert.equal(bad([{ kind: 'item', ref: 999, qty: 1 }]), 'bad-component');
  assert.equal(bad([{ kind: 'tea', ref: 1, qty: 1 }]), 'bad-component');
  assert.equal(bad('нет'), 'bad-lines');
  archiveItem(db, s.water, true);
  assert.equal(bad([{ kind: 'item', ref: s.water, qty: 1 }]), 'component-archived');

  assert.deepEqual(setLines(db, sizeId, 1, latte(s)), { name: 'Латте', volume: 300, before: 0, after: 3 });
  assert.equal(setLines(db, sizeId, 2, latte(s)), null, 'тот же состав — без новой версии');
  assert.equal(setLines(db, sizeId, 2, latte(s).slice(0, 2)).after, 2);
  const stale = errOf(() => setLines(db, sizeId, 2, latte(s)));
  assert.deepEqual([stale.message, stale.current.version, stale.current.lines.length], ['version-conflict', 3, 2]);

  assert.deepEqual(setPrice(db, sizeId, 3, 260, { ownerId: 7, now: NOW }), { name: 'Латте', volume: 300, from: 240, to: 260 });
  assert.equal(setPrice(db, sizeId, 4, 260, { now: NOW }), null);
  assert.equal(codeOf(() => setPrice(db, sizeId, 4, 260.5, { now: NOW })), 'bad-price');
  assert.equal(codeOf(() => setPrice(db, sizeId, 4, 100001, { now: NOW })), 'bad-price');
  assert.equal(codeOf(() => setPrice(db, sizeId, 3, 270, { now: NOW })), 'version-conflict');
  assert.deepEqual(db.prepare('SELECT old_kop, new_kop, owner_id FROM price_history').all().map(r => ({ ...r })), [{ old_kop: 24000, new_kop: 26000, owner_id: 7 }]);
});

test('полуфабрикат и добавки: себестоимость, цикл, глубина, архив', () => {
  const { db, s } = setup();
  const syrup = createSemi(db, { name: 'Сироп сахарный', unit: 'ml', yield: 1500, lines: [{ kind: 'item', ref: s.sugar, qty: 1000 }, { kind: 'item', ref: s.water, qty: 1000 }] }, NOW);
  // сахар 1000 × 8 + вода 1000 × 1 = 9000 коп. на 1500 мл → 6 коп./мл
  let sem = listSemis(db)[0];
  assert.deepEqual([sem.batchCost, sem.unitCost, sem.refPrice, sem.missing], [90, 0.06, true, []]);
  assert.equal(codeOf(() => createSemi(db, { name: 'сироп САХАРНЫЙ', unit: 'ml', yield: 1, lines: [] }, NOW)), 'name-taken');
  assert.equal(codeOf(() => createSemi(db, { name: 'Пустой', unit: 'ml', yield: 0, lines: [] }, NOW)), 'bad-yield');

  const m = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  const sizeId = listMenu(db)[0].sizes[0].id;
  setLines(db, sizeId, 1, [...latte(s), { kind: 'semi', ref: syrup.id, qty: 20 }]);
  assert.equal(sizeOf(db, m.id).cost, 58.81, '57,61 + 20 мл × 0,06 ₽');

  // добавка-замена: овсяное вместо коровьего, 200 мл × (19 − 10,1031) = 1779,38 коп.; добавка-«добавить»: второй шот 18 г × 1,8 ₽
  const oat = createModifier(db, m.id, { name: 'Овсяное молоко', kind: 'swap', from: { kind: 'item', ref: s.milk }, to: { kind: 'item', ref: s.oat }, plus: 40 }, NOW);
  const shot = createModifier(db, m.id, { name: 'Второй шот', kind: 'add', to: { kind: 'item', ref: s.bean }, qty: 18, plus: 50 }, NOW);
  let z = sizeOf(db, m.id);
  assert.deepEqual(z.mods[oat.id], { absent: false, cost: 17.79, profit: 22.21 });
  assert.deepEqual(z.mods[shot.id], { absent: false, cost: 32.4, profit: 17.6 });
  assert.equal(codeOf(() => createModifier(db, m.id, { name: 'Замена', kind: 'swap', from: { kind: 'item', ref: s.milk }, to: { kind: 'item', ref: s.milk }, plus: 0 }, NOW)), 'bad-mod');
  assert.equal(codeOf(() => createModifier(db, m.id, { name: 'Ха', kind: 'add', to: { kind: 'item', ref: s.bean }, qty: 0, plus: 0 }, NOW)), 'bad-qty');
  updateModifier(db, shot.id, { name: 'Второй шот', kind: 'add', to: { kind: 'item', ref: s.bean }, qty: 9, plus: 30 });
  assert.equal(sizeOf(db, m.id).mods[shot.id].cost, 16.2);
  // замена, где заменяемого нет в составе размера
  setLines(db, sizeId, 2, latte(s).filter(l => l.ref !== s.milk));
  assert.deepEqual(sizeOf(db, m.id).mods[oat.id], { absent: true, cost: null, profit: null });
  archiveModifier(db, shot.id, true);
  assert.equal(listMenu(db)[0].modifiers.length, 1);

  // цикл и глубина: A → B → C допустимо до двух вложений, дальше — нет
  const a = createSemi(db, { name: 'Заготовка А', unit: 'ml', yield: 1, lines: [{ kind: 'item', ref: s.water, qty: 1 }] }, NOW);
  const b = createSemi(db, { name: 'Заготовка Б', unit: 'ml', yield: 1, lines: [{ kind: 'semi', ref: a.id, qty: 1 }] }, NOW);
  assert.equal(codeOf(() => createSemi(db, { name: 'Заготовка В', unit: 'ml', yield: 1, lines: [{ kind: 'semi', ref: b.id, qty: 1 }] }, NOW)), 'too-deep');
  assert.equal(codeOf(() => updateSemi(db, a.id, 1, { name: 'Заготовка А', unit: 'ml', yield: 1, lines: [{ kind: 'semi', ref: b.id, qty: 1 }] })), 'cycle');
  assert.equal(codeOf(() => updateSemi(db, a.id, 1, { name: 'Заготовка А', unit: 'ml', yield: 1, lines: [{ kind: 'semi', ref: a.id, qty: 1 }] })), 'cycle');
  assert.equal(codeOf(() => setLines(db, sizeId, 3, [{ kind: 'semi', ref: b.id, qty: 1 }])), null, 'техкарта → Б → А: три уровня');
  setLines(db, sizeId, 4, []);
  const c = errOf(() => updateSemi(db, a.id, 1, { name: 'Заготовка А', unit: 'ml', yield: 1, lines: [{ kind: 'item', ref: s.water, qty: 1 }, { kind: 'semi', ref: syrup.id, qty: 1 }] }));
  assert.equal(c?.message, 'too-deep', 'техкарта → Б → А → Сироп — четыре уровня');
});

test('архив: используемые позиции склада и полуфабрикаты нельзя убрать, пока они в живой техкарте', () => {
  const { db, s } = setup();
  const m = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  const sizeId = listMenu(db)[0].sizes[0].id;
  const syrup = createSemi(db, { name: 'Сироп', unit: 'ml', yield: 100, lines: [{ kind: 'item', ref: s.sugar, qty: 50 }] }, NOW);
  setLines(db, sizeId, 1, [...latte(s), { kind: 'semi', ref: syrup.id, qty: 10 }]);
  createModifier(db, m.id, { name: 'Овсяное', kind: 'swap', from: { kind: 'item', ref: s.milk }, to: { kind: 'item', ref: s.oat }, plus: 40 }, NOW);

  assert.deepEqual(usedIn(db, 'item', s.milk), ['Латте']);
  assert.deepEqual(usedIn(db, 'item', s.sugar), ['Сироп']);
  assert.deepEqual(usedIn(db, 'item', s.oat), ['Латте'], 'добавка тоже считается');
  const e = errOf(() => archiveItem(db, s.milk, true));
  assert.deepEqual([e.message, e.used], ['in-recipes', ['Латте']]);
  assert.equal(codeOf(() => archiveItem(db, s.sugar, true)), 'in-recipes');
  assert.equal(codeOf(() => archiveSemi(db, syrup.id, true)), 'in-recipes');
  assert.equal(codeOf(() => updateItem(db, s.milk, 1, { ...base, name: 'Молоко 3,2 %', unit: 'g', pack: 1000, packPrice: 98 })), 'unit-locked', 'единицу нельзя менять, пока позиция в составе');

  archiveMenuItem(db, m.id, true);
  assert.deepEqual(usedIn(db, 'item', s.milk), [], 'архивная техкарта не держит позицию');
  assert.deepEqual(archiveSemi(db, syrup.id, true), { name: 'Сироп' });
  assert.deepEqual(archiveItem(db, s.milk, true), { name: 'Молоко 3,2 %' });
  const back = errOf(() => archiveMenuItem(db, m.id, false));
  assert.deepEqual([back.message, back.used.sort()], ['has-archived', ['Молоко 3,2 %', 'Сироп']], 'вернуть техкарту с архивными компонентами нельзя');
  archiveItem(db, s.milk, false);
  archiveSemi(db, syrup.id, false);
  assert.deepEqual(archiveMenuItem(db, m.id, false), { name: 'Латте' });
});

test('API: меню, состав, цена, добавка, полуфабрикат, архив позиции склада с перечнем техкарт, журнал и права', async () => {
  const db = openDb();
  createOwner(db, { login: 'boss', password: 'test-password-12345', now: NOW });
  const server = createApi({ db, now: () => NOW, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'test-pepper' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, path, token, body) => {
      const res = await fetch(url + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: await res.json() };
    };
    const o = (await call('POST', '/api/owner/login', null, { login: 'boss', password: 'test-password-12345' })).json.token;
    for (const [m, p] of [['GET', '/api/owner/menu'], ['POST', '/api/owner/menu/items'], ['POST', '/api/owner/semis'], ['POST', '/api/owner/menu/sizes/1/price']]) assert.equal((await call(m, p, null, m === 'GET' ? undefined : {})).status, 401, p);

    const milkId = (await call('POST', '/api/owner/stock/items', o, { ...base, name: 'Молоко', packPrice: 98, lossPct: 3 })).json.id;
    const beanId = (await call('POST', '/api/owner/stock/items', o, { ...base, name: 'Зерно', unit: 'g', packPrice: 1800, lossPct: 0 })).json.id;
    const m = await call('POST', '/api/owner/menu/items', o, { name: 'Латте', section: 'coffee', volume: 300, price: 240 });
    assert.deepEqual([m.status, typeof m.json.sizeId], [201, 'number']);
    const dup = await call('POST', '/api/owner/menu/items', o, { name: 'латте', section: 'coffee', volume: 300, price: 240 });
    assert.deepEqual([dup.status, dup.json.error], [409, 'name-taken']);
    assert.deepEqual([(await call('POST', '/api/owner/menu/items', o, { name: 'Мокко', section: 'x', volume: 300, price: 1 })).json.error, (await call('POST', '/api/owner/menu/items', o, { name: 'Мокко', section: 'coffee', volume: 300, price: 1.5 })).status], ['bad-section', 400]);

    const lines = [{ kind: 'item', ref: beanId, qty: 18 }, { kind: 'item', ref: milkId, qty: 200 }];
    const put = await call('POST', `/api/owner/menu/sizes/${m.json.sizeId}/lines`, o, { version: 1, lines });
    assert.deepEqual([put.status, put.json.changed], [200, true]);
    const stale = await call('POST', `/api/owner/menu/sizes/${m.json.sizeId}/lines`, o, { version: 1, lines: lines.slice(0, 1) });
    assert.deepEqual([stale.status, stale.json.error, stale.json.current.version], [409, 'version-conflict', 2]);
    assert.equal((await call('POST', `/api/owner/menu/sizes/${m.json.sizeId}/price`, o, { version: 2, price: 280 })).json.changed, true);
    assert.equal((await call('POST', `/api/owner/menu/sizes/${m.json.sizeId}/price`, o, { version: 3, price: 280 })).json.changed, false);
    assert.equal((await call('POST', `/api/owner/menu/sizes/${m.json.sizeId}/price`, o, { price: 280 })).status, 400);

    const mod = await call('POST', `/api/owner/menu/items/${m.json.id}/modifiers`, o, { name: 'Второй шот', kind: 'add', to: { kind: 'item', ref: beanId }, qty: 18, plus: 50 });
    assert.equal(mod.status, 201);
    const semi = await call('POST', '/api/owner/semis', o, { name: 'Сироп', unit: 'ml', yield: 1000, lines: [{ kind: 'item', ref: beanId, qty: 10 }] });
    assert.equal(semi.status, 201);

    const menu = (await call('GET', '/api/owner/menu', o)).json;
    assert.deepEqual([menu.items.length, menu.items[0].sizes[0].cost, menu.items[0].sizes[0].price, menu.items[0].modifiers.length, menu.semis.length, menu.settings], [1, 52.61, 280, 1, 1, { target: 30, crit: 45 }]);
    assert.deepEqual(menu.items[0].sizes[0].lines.map(l => l.name), ['Зерно', 'Молоко']);

    const used = await call('POST', `/api/owner/stock/items/${milkId}/archive`, o, { archived: true });
    assert.deepEqual([used.status, used.json.error, used.json.used], [409, 'in-recipes', ['Латте']]);
    const cyc = await call('POST', `/api/owner/semis/${semi.json.id}`, o, { version: 1, name: 'Сироп', unit: 'ml', yield: 1000, lines: [{ kind: 'semi', ref: semi.json.id, qty: 1 }] });
    assert.deepEqual([cyc.status, cyc.json.error], [400, 'cycle']);

    const copy = await call('POST', `/api/owner/menu/items/${m.json.id}/copy`, o, { });
    assert.deepEqual([copy.status, copy.json.name], [201, 'Латте (копия)']);
    assert.equal((await call('POST', `/api/owner/menu/items/${m.json.id}/archive`, o, { archived: true })).status, 200);
    assert.equal((await call('GET', '/api/owner/menu', o)).json.items.length, 1);
    assert.equal((await call('GET', '/api/owner/menu?archived=1', o)).json.items[0].name, 'Латте');
    assert.equal((await call('POST', '/api/owner/menu/items/999/archive', o, { archived: true })).status, 404);

    const log = (await call('GET', '/api/owner/audit', o)).json.items.map(e => e.action).filter(a => /^(recipe|menu|modifier|semi)/.test(a)).reverse();
    assert.deepEqual(log, ['recipe-create', 'recipe-lines', 'menu-price', 'modifier-create', 'semi-create', 'recipe-copy', 'recipe-archive']);
  } finally { server.close(); }
});
