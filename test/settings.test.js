// Часть 6д1: «Настройки» — параметры расчёта и подписи категорий (SPEC 14.8г-д).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';
import { createItem } from '../src/db/stock.js';
import { shareSettings } from '../src/db/recipes.js';
import { purchaseParams } from '../src/db/purchase.js';
import { calcSettings, setCalcSettings, categoryNames, categoryList, renameCategories } from '../src/db/calc-settings.js';

const NOW = Date.parse('2026-11-10T10:00:00+05:00');
const codeOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };
const all = { target: 30, crit: 45, cover: 7, delivery: 1 };

test('параметры: по умолчанию, проверки границ и запись разом', () => {
  const db = openDb();
  assert.deepEqual(calcSettings(db), all);
  for (const bad of [{ target: 0 }, { target: 101 }, { crit: 0 }, { cover: 61 }, { cover: 0 }, { delivery: -1 }, { delivery: 31 }, { delivery: 1.5 }, { cover: '7' }]) {
    assert.equal(codeOf(() => setCalcSettings(db, { ...all, ...bad })), 'bad-value', JSON.stringify(bad));
  }
  assert.equal(codeOf(() => setCalcSettings(db, { ...all, target: 45 })), 'bad-share', 'красная граница равна целевой');
  assert.equal(codeOf(() => setCalcSettings(db, { ...all, target: 50, crit: 40 })), 'bad-share');
  assert.deepEqual(calcSettings(db), all, 'после отказов ничего не записано');
  const r = setCalcSettings(db, { target: 25, crit: 100, cover: 14, delivery: 0 });
  assert.deepEqual([r.before, r.after], [all, { target: 25, crit: 100, cover: 14, delivery: 0 }]);
  assert.deepEqual([shareSettings(db), purchaseParams(db).cover, purchaseParams(db).delivery], [{ target: 25, crit: 100 }, 14, 0], 'экраны читают новые значения');
});

test('категории: подписи, проверки, число позиций, ключ не меняется', () => {
  const db = openDb();
  assert.deepEqual(categoryNames(db), { liquid: 'Жидкости', food: 'Еда', household: 'Бытовое', other: 'Прочее' });
  const base = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
  createItem(db, { ...base, name: 'Молоко' }, NOW);
  createItem(db, { ...base, name: 'Зерно', category: 'food', unit: 'g' }, NOW);
  for (const bad of [{ liquid: '' }, { liquid: '   ' }, { liquid: 'я'.repeat(31) }, { liquid: 'еда' }, { liquid: 5 }, { liquid: 'Ещё', food: 'ещё' }]) {
    assert.equal(codeOf(() => renameCategories(db, bad)), 'bad-name', JSON.stringify(bad));
  }
  assert.equal(codeOf(() => renameCategories(db, { water: 'Вода' })), 'bad-category');
  assert.equal(codeOf(() => renameCategories(db, null)), 'bad-name');
  assert.equal(categoryNames(db).liquid, 'Жидкости', 'после отказов подписи прежние');
  const r = renameCategories(db, { liquid: '  Напитки   и молоко ', food: 'Еда' });
  assert.deepEqual(r.changed, [{ key: 'liquid', from: 'Жидкости', to: 'Напитки и молоко' }], 'только изменённое');
  assert.deepEqual(categoryList(db).map(x => [x.key, x.name, x.count]), [['liquid', 'Напитки и молоко', 1], ['food', 'Еда', 1], ['household', 'Бытовое', 0], ['other', 'Прочее', 0]]);
  assert.deepEqual(renameCategories(db, { liquid: 'Напитки и молоко' }).changed, [], 'то же название — ничего не изменилось');
});

test('API: настройки только владельцу, запись в журнал «было → стало», подписи в /me', async () => {
  const db = openDb();
  createOwner(db, { login: 'boss', password: 'test-password-12345', now: NOW });
  const server = createApi({ db, now: () => NOW, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'test-pepper' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (path, token, body) => { const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
    assert.equal((await call('/api/owner/settings')).status, 401);
    assert.equal((await call('/api/owner/settings/calc', null, all)).status, 401);
    const o = (await call('/api/owner/login', null, { login: 'boss', password: 'test-password-12345' })).json.token;
    const g = await call('/api/owner/settings', o);
    assert.deepEqual([g.status, g.json.calc, g.json.categories.length], [200, all, 4]);
    const bad = await call('/api/owner/settings/calc', o, { ...all, crit: 20 });
    assert.deepEqual([bad.status, bad.json.error], [400, 'bad-share']);
    assert.equal((await call('/api/owner/settings/calc', o, { ...all, cover: 99 })).json.error, 'bad-value');
    const ok = await call('/api/owner/settings/calc', o, { target: 28, crit: 45, cover: 10, delivery: 1 });
    assert.deepEqual([ok.status, ok.json.target, ok.json.cover], [200, 28, 10]);
    assert.equal((await call('/api/owner/settings/calc', o, { target: 28, crit: 45, cover: 10, delivery: 1 })).status, 200);
    const rn = await call('/api/owner/settings/categories', o, { names: { household: 'Хозтовары' } });
    assert.equal(rn.json.categories.find(x => x.key === 'household').name, 'Хозтовары');
    assert.equal((await call('/api/owner/settings/categories', o, { names: { food: 'хозтовары' } })).json.error, 'bad-name');
    assert.equal((await call('/api/owner/me', o)).json.categories.household, 'Хозтовары');
    const log = db.prepare("SELECT action, target, detail FROM audit_log WHERE action IN ('settings-save','category-rename') ORDER BY id").all();
    assert.deepEqual(log.map(x => x.action), ['settings-save', 'category-rename'], 'повторное сохранение того же ничего не пишет');
    assert.match(log[0].detail, /целевая доля 30 → 28/);
    assert.match(log[0].detail, /покрытие 7 → 10/);
    assert.deepEqual([log[1].target, log[1].detail], ['household', 'Бытовое → Хозтовары']);
    assert.equal((await call('/api/owner/purchase/settings', o, { cover: 5, delivery: 1 })).status, 404, 'старый маршрут убран');
  } finally { server.close(); }
});
