// Часть 6е: «Пересчитать период» — строки смен без себестоимости получают её по нынешним ценам, отмена пересчёта (SPEC 14.8г-е).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createOwner, auditList } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';
import { createItem, openingBalance, receiveDelivery } from '../src/db/stock.js';
import { createMenuItem, setLines } from '../src/db/recipes.js';
import { recordShift, reverseShift } from '../src/db/shifts.js';
import { margin } from '../src/db/reports.js';
import { recalcPreview, recalcApply, recalcUndo, lastRecalc } from '../src/db/recalc.js';

const NOW = Date.parse('2026-11-10T10:00:00+05:00');
const base = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
const ctx = { ownerId: null, now: NOW };
const codeOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };
const WEEK = { period: 'week' };

function setup() {
  const db = openDb();
  const mk = (b, qty = 0, price = 0.1) => { const id = createItem(db, { ...base, ...b }, NOW); if (qty) openingBalance(db, { item: id, qty, price }, ctx); return id; };
  const milk = mk({ name: 'Молоко' }, 10_000), vanilla = mk({ name: 'Ваниль', packPrice: 0 }), syrup = mk({ name: 'Сироп', packPrice: 0 });
  const latte = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  setLines(db, latte.sizeId, 1, [{ kind: 'item', ref: milk, qty: 200 }]);
  const tea = createMenuItem(db, { name: 'Чай', section: 'noncoffee', volume: 300, price: 150 }, NOW);
  setLines(db, tea.sizeId, 1, [{ kind: 'item', ref: vanilla, qty: 5 }]);
  const raf = createMenuItem(db, { name: 'Раф', section: 'coffee', volume: 300, price: 300 }, NOW);
  setLines(db, raf.sizeId, 1, [{ kind: 'item', ref: milk, qty: 100 }, { kind: 'item', ref: syrup, qty: 10 }]);
  const shift = (date, lines) => recordShift(db, { date, lines }, ctx);
  const price = (item, p = 98) => receiveDelivery(db, { lines: [{ item, packs: 1, price: p }] }, ctx);
  return { db, milk, vanilla, syrup, latte, tea, raf, shift, price };
}
const line = (db, size) => db.prepare('SELECT * FROM shift_lines WHERE size_id = ? ORDER BY id').all(size);

test('расчёт до записи: строки без цены, получившие цену, маржа было → станет; ничего не пишет', () => {
  const s = setup();
  s.shift('2026-11-09', [{ size: s.latte.sizeId, qty: 2 }, { size: s.tea.sizeId, qty: 4 }]);
  const m0 = margin(s.db, { from: '2026-11-04', to: '2026-11-10' });
  assert.equal(m0.noCostLines, 1);
  const none = recalcPreview(s.db, NOW, WEEK);
  assert.deepEqual([none.noCostLines, none.lines, none.stuckLines, none.stillMissing], [1, 0, 1, ['Ваниль']], 'цены ещё нет: пересчитывать нечего');
  s.price(s.vanilla, 98);                                                   // 98 ₽ за 1000 → 0,098 ₽ за единицу
  const pv = recalcPreview(s.db, NOW, WEEK);
  assert.deepEqual([pv.lines, pv.shifts, pv.stuckLines, pv.stillMissing], [1, 1, 0, []]);
  const cost = Math.round(4 * 5 * 0.098 * 100);                              // 20 ед. × 0,098 ₽ = 1,96 ₽ = 196 коп
  assert.equal(pv.afterKop - pv.beforeKop, 4 * 15000 - cost, 'прирост маржи = выручка − себестоимость');
  assert.equal(pv.beforeKop, Math.round(m0.total.margin * 100));
  assert.equal(line(s.db, s.tea.sizeId)[0].cost_kop, null, 'расчёт ничего не записал');
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM cost_recalcs').get().n, 0);
});

test('пересчёт: строка получает себестоимость, остальные не меняются, движения склада прежние', () => {
  const s = setup();
  s.shift('2026-11-09', [{ size: s.latte.sizeId, qty: 2 }, { size: s.tea.sizeId, qty: 4 }]);
  const latteCost = Number(line(s.db, s.latte.sizeId)[0].cost_kop);
  s.price(s.vanilla, 98);
  const moves = JSON.stringify(s.db.prepare('SELECT id, qty_milli, unit_micro, cost_kop FROM stock_moves ORDER BY id').all());
  s.db.prepare("UPDATE stock_items SET avg_micro = avg_micro * 2 WHERE name = 'Молоко'").run();    // цена молока выросла: прошлое не должно меняться
  const r = recalcApply(s.db, NOW, { ...WEEK, key: 'recalc-key-1' }, { ownerId: null });
  assert.deepEqual([r.lines, r.shifts], [1, 1]);
  const tea = line(s.db, s.tea.sizeId)[0];
  assert.deepEqual([tea.cost_kop, tea.missing], [196, null]);
  assert.equal(Number(line(s.db, s.latte.sizeId)[0].cost_kop), latteCost, 'строка с себестоимостью не тронута');
  assert.equal(JSON.stringify(s.db.prepare('SELECT id, qty_milli, unit_micro, cost_kop FROM stock_moves ORDER BY id').all()), moves, 'движения склада не менялись');
  const m = margin(s.db, { from: '2026-11-04', to: '2026-11-10' });
  assert.equal(m.noCostLines, 0);
  assert.equal(Math.round(m.total.margin * 100), r.afterKop, 'маржа отчёта равна обещанной в окне');
  assert.equal(lastRecalc(s.db).id, r.id);
});

test('повтор с тем же ключом не пишет второй раз; когда нечего пересчитывать — nothing', () => {
  const s = setup();
  s.shift('2026-11-09', [{ size: s.tea.sizeId, qty: 1 }]);
  s.price(s.vanilla);
  const a = recalcApply(s.db, NOW, { ...WEEK, key: 'recalc-key-2' });
  const b = recalcApply(s.db, NOW, { ...WEEK, key: 'recalc-key-2' });
  assert.deepEqual([b.repeat, b.id, s.db.prepare('SELECT COUNT(*) n FROM cost_recalcs').get().n], [true, a.id, 1]);
  assert.equal(codeOf(() => recalcApply(s.db, NOW, { ...WEEK, key: 'recalc-key-3' })), 'nothing', 'пересчитывать больше нечего');
  assert.equal(codeOf(() => recalcApply(s.db, NOW, { ...WEEK, key: 'x' })), 'bad-key');
});

test('часть позиций без цены: пересчитаны только строки, где цены есть; названия остаются', () => {
  const s = setup();
  s.shift('2026-11-09', [{ size: s.tea.sizeId, qty: 2 }, { size: s.raf.sizeId, qty: 3 }]);
  s.price(s.vanilla);                                                       // у сиропа цены всё ещё нет
  const pv = recalcPreview(s.db, NOW, WEEK);
  assert.deepEqual([pv.noCostLines, pv.lines, pv.stuckLines, pv.stillMissing], [2, 1, 1, ['Сироп']]);
  const r = recalcApply(s.db, NOW, { ...WEEK, key: 'recalc-key-4' });
  assert.deepEqual([r.lines, r.stillMissing], [1, ['Сироп']]);
  assert.equal(line(s.db, s.raf.sizeId)[0].cost_kop, null);
  assert.equal(line(s.db, s.raf.sizeId)[0].missing, 'Сироп');
});

test('проверки: нет смен, неверный период, ожидание «изменилось»', () => {
  const s = setup();
  assert.equal(codeOf(() => recalcPreview(s.db, NOW, WEEK)), 'no-data');
  s.shift('2026-11-09', [{ size: s.tea.sizeId, qty: 1 }]);
  assert.equal(codeOf(() => recalcPreview(s.db, NOW, { period: 'custom', from: '2026-11-09', to: '2026-12-01' })), 'bad-period');
  s.price(s.vanilla);
  const pv = recalcPreview(s.db, NOW, WEEK);
  assert.equal(codeOf(() => recalcApply(s.db, NOW, { ...WEEK, key: 'recalc-key-5', expect: { lines: pv.lines, afterKop: pv.afterKop + 1 } })), 'changed', 'цены сдвинулись после показа');
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM cost_recalcs').get().n, 0);
  assert.equal(recalcApply(s.db, NOW, { ...WEEK, key: 'recalc-key-6', expect: { lines: pv.lines, afterKop: pv.afterKop } }).lines, 1);
});

test('отмена пересчёта: прежние значения возвращаются; повторно и после правок нельзя', () => {
  const s = setup();
  s.shift('2026-11-09', [{ size: s.tea.sizeId, qty: 2 }, { size: s.raf.sizeId, qty: 3 }]);
  s.price(s.vanilla);
  const before = JSON.stringify(s.db.prepare('SELECT id, cost_kop, missing FROM shift_lines ORDER BY id').all());
  const r = recalcApply(s.db, NOW, { ...WEEK, key: 'recalc-key-7' });
  assert.notEqual(JSON.stringify(s.db.prepare('SELECT id, cost_kop, missing FROM shift_lines ORDER BY id').all()), before);
  const u = recalcUndo(s.db, NOW, { id: r.id });
  assert.deepEqual([u.lines, JSON.stringify(s.db.prepare('SELECT id, cost_kop, missing FROM shift_lines ORDER BY id').all())], [1, before], 'значения вернулись как были');
  assert.equal(codeOf(() => recalcUndo(s.db, NOW, { id: r.id })), 'already-undone');
  assert.equal(codeOf(() => recalcUndo(s.db, NOW, { id: 999 })), 'not-found');
  assert.equal(lastRecalc(s.db), null);
  // после отмены можно пересчитать снова
  const r2 = recalcApply(s.db, NOW, { ...WEEK, key: 'recalc-key-8' });
  assert.equal(r2.lines, 1);
  // смена отменена позже — отменить пересчёт нельзя
  const sid = s.db.prepare('SELECT shift_id FROM shift_lines WHERE size_id = ?').get(s.tea.sizeId).shift_id;
  reverseShift(s.db, { id: Number(sid), why: 'ошибка ввода' }, ctx);
  assert.equal(codeOf(() => recalcUndo(s.db, NOW, { id: r2.id })), 'not-latest');
  assert.equal(lastRecalc(s.db), null, 'такой пересчёт «Отменить» не предлагает');
});

test('отменённые смены и строки вне периода не пересчитываются', () => {
  const s = setup();
  const a = s.shift('2026-11-09', [{ size: s.tea.sizeId, qty: 1 }]);
  s.shift('2026-10-01', [{ size: s.tea.sizeId, qty: 1 }]);                     // вне недели
  s.price(s.vanilla);
  reverseShift(s.db, { id: a.id, why: 'ошибка ввода' }, ctx);
  s.shift('2026-11-09', [{ size: s.latte.sizeId, qty: 1 }]);
  assert.equal(recalcPreview(s.db, NOW, WEEK).lines, 0, 'в неделе строк без цены нет: отменённая не считается');
  assert.equal(recalcPreview(s.db, NOW, { period: 'custom', from: '2026-10-01', to: '2026-10-02' }).lines, 1, 'в своём периоде строка есть');
});

test('API: только владелец, свежий пароль, журнал, отмена', async () => {
  const s = setup();
  createOwner(s.db, { login: 'boss', password: 'test-password-12345', now: NOW });
  let t = NOW;
  const server = createApi({ db: s.db, now: () => t, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'test-pepper' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const base_ = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, path, token, body) => { const r = await fetch(base_ + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
    const o = (await call('POST', '/api/owner/login', null, { login: 'boss', password: 'test-password-12345' })).json.token;
    s.shift('2026-11-09', [{ size: s.tea.sizeId, qty: 4 }]);
    assert.equal((await call('POST', '/api/owner/reports/recalc/preview', null, WEEK)).status, 401);
    const nothing = await call('POST', '/api/owner/reports/recalc', o, { ...WEEK, key: 'api-recalc-1' });
    assert.deepEqual([nothing.status, nothing.json.error], [409, 'nothing']);
    s.price(s.vanilla);
    const pv = await call('POST', '/api/owner/reports/recalc/preview', o, WEEK);
    assert.deepEqual([pv.status, pv.json.lines, pv.json._priced], [200, 1, undefined]);
    const ok = await call('POST', '/api/owner/reports/recalc', o, { ...WEEK, key: 'api-recalc-2', expect: { lines: pv.json.lines, afterKop: pv.json.afterKop } });
    assert.deepEqual([ok.status, ok.json.lines], [200, 1]);
    const rep = await call('GET', '/api/owner/reports?tab=margin&period=week', o);
    assert.equal(rep.json.lastRecalc.id, ok.json.id);
    assert.equal(rep.json.noCostLines, 0);
    t += 6 * 60_000;                                                           // пароль уже не свежий
    const stale = await call('POST', `/api/owner/reports/recalc/${ok.json.id}/undo`, o);
    assert.deepEqual([stale.status, stale.json.error], [403, 'reauth']);
    assert.equal((await call('POST', '/api/owner/reauth', o, { password: 'test-password-12345' })).status, 200);
    assert.equal((await call('POST', `/api/owner/reports/recalc/${ok.json.id}/undo`, o)).status, 200);
    assert.equal((await call('POST', `/api/owner/reports/recalc/${ok.json.id}/undo`, o)).json.error, 'already-undone');
    const log = auditList(s.db, 20).map(r => r.action);
    assert.ok(log.includes('cost-recalc') && log.includes('cost-recalc-undo'));
    assert.match(s.db.prepare("SELECT detail FROM audit_log WHERE action = 'cost-recalc'").get().detail, /1 строк, маржа .* → .* ₽/);
    // управляющему закрыто
    const inv = (await call('POST', '/api/owner/users', o, { name: 'Ирина', login: 'irina-luna' })).json;
    const m = (await call('POST', '/api/owner/login', null, { login: 'irina-luna', password: inv.tempPassword })).json.token;
    await call('POST', '/api/owner/password', m, { password: 'manager-password-123' });
    for (const [path, body] of [['/api/owner/reports/recalc/preview', WEEK], ['/api/owner/reports/recalc', { ...WEEK, key: 'mgr-recalc-1' }], [`/api/owner/reports/recalc/${ok.json.id}/undo`, {}]]) {
      const r = await call('POST', path, m, body);
      assert.deepEqual([r.status, r.json.error], [403, 'owner-only'], path);
    }
    assert.equal((await call('GET', '/api/owner/reports?tab=margin&period=week', m)).status, 200, 'отчёт управляющему открыт');
  } finally { server.close(); }
});
