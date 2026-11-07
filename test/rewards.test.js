// Срез 3: награды-талоны. Карта штампов → награда с кодом на 30 дней → выдача на «Стойке» (SPEC 4, 14.8а).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';
import { createReward, isRewardCodeShape, REWARD_OPTIONS } from '../src/db/rewards.js';
import { createItem, openingBalance } from '../src/db/stock.js';
import { createMenuItem, setLines } from '../src/db/recipes.js';

const MIN = 60_000;
const DAY = 86_400_000;
const OWNER_PASSWORD = 'test-password-12345'; // только для тестов
const at = (iso) => Date.parse(iso + '+05:00');
const servers = [];
after(() => servers.forEach(s => s.close()));

async function start() {
  const clock = { t: at('2026-11-10T10:00:00') };
  const db = openDb();
  let counter = 0;
  const server = createApi({ db, now: () => clock.t, verifyTag: () => ({ ok: true, uid: 'UID1', counter: ++counter }), pepper: 'test-pepper' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  createOwner(db, { login: 'boss', password: OWNER_PASSWORD, now: clock.t });
  let session = null;
  const ownerToken = async () => {
    if (!session || clock.t < session.at || clock.t - session.at > 10 * MIN) {
      const r = await fetch(base + '/api/owner/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'boss', password: OWNER_PASSWORD }) });
      session = { token: (await r.json()).token, at: clock.t };
    }
    return session.token;
  };
  const call = async (method, path, { token, owner, body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = 'Bearer ' + token;
    if (owner === true) headers.authorization = 'Bearer ' + await ownerToken();
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  await call('POST', '/api/owner/seasons', { owner: true, body: { startsAt: at('2026-11-01T00:00:00'), endsAt: at('2027-03-01T00:00:00') } });
  const b = (await call('POST', '/api/owner/baristas', { owner: true, body: { name: 'Аня', pin: '482100' } })).json.id;
  const code = (await call('POST', '/api/owner/pairing-code', { owner: true })).json.code;
  const device = (await call('POST', '/api/stand/pair', { body: { code, name: 'Планшет' } })).json.token;
  const login = async () => (await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '482100' } })).json.token;
  let stand = await login();
  const relogin = async () => { stand = await login(); return stand; };
  const guest = async (nick) => {
    const token = (await call('POST', '/api/guest/join', { body: { nick, team: 1 } })).json.token;
    const id = Number(db.prepare('SELECT id FROM players WHERE nick = ?').get(nick).id);
    return { token, id };
  };
  const stamp = async (g) => {
    const rid = (await call('POST', '/api/guest/stamp-request', { token: g.token, body: { picc: 'good' } })).json.requestId;
    const r = await call('POST', `/api/stand/requests/${rid}/confirm`, { token: stand });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    clock.t += 31 * MIN;
  };
  // восемь подтверждённых штампов: карта заполнена, появляется награда
  const earnCard = async (g) => { await relogin(); for (let i = 0; i < 8; i++) await stamp(g); };
  const rewards = async (g) => (await call('GET', '/api/guest/rewards', { token: g.token })).json;
  const find = (code, token = stand) => call('POST', '/api/stand/rewards/find', { token, body: { code } });
  const issue = (id, token = stand) => call('POST', `/api/stand/rewards/${id}/issue`, { token });
  return { call, clock, db, guest, earnCard, rewards, find, issue, relogin, stand: () => stand };
}

test('карта штампов: на восьмом штампе появляется награда с кодом на 30 дней, карта обнуляется', async () => {
  const { call, guest, earnCard, rewards, clock } = await start();
  const h = await guest('Лунатик');
  assert.deepEqual((await rewards(h)).waiting, []);
  const before = clock.t;
  await earnCard(h);
  const r = await rewards(h);
  assert.equal(r.waiting.length, 1);
  const w = r.waiting[0];
  assert.match(w.code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
  assert.equal(w.text, 'Любой напиток');
  assert.equal(w.kind, 'card');
  assert.ok(Math.abs(w.expiresAt - w.createdAt - 30 * DAY) < 1);
  assert.ok(w.createdAt > before - 1);
  assert.equal((await call('GET', '/api/guest/me', { token: h.token })).json.cardStamps, 0);
  assert.equal((await call('GET', '/api/guest/rewards')).status, 401);
});

test('выдача: один раз, повтор — «уже выдана», гость видит закрытую без кода', async () => {
  const { guest, earnCard, rewards, find, issue, clock } = await start();
  const g = await guest('Орион');
  await earnCard(g);
  const code = (await rewards(g)).waiting[0].code;
  const f = await find(code.toLowerCase());          // регистр не важен
  assert.equal(f.status, 200);
  assert.equal(f.json.nick, 'Орион');
  assert.equal(f.json.status, 'waiting');
  assert.equal(f.json.text, 'Любой напиток');
  const t = clock.t;
  const ok = await issue(f.json.id);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.issuedAt, t);
  const again = await issue(f.json.id);
  assert.equal(again.status, 409);
  assert.equal(again.json.error, 'already-issued');
  assert.equal(again.json.issuedAt, t);
  const r = await rewards(g);
  assert.equal(r.waiting.length, 0);
  assert.equal(r.closed[0].status, 'issued');
  assert.equal(r.closed[0].code, undefined);
  assert.equal((await find(code)).json.status, 'issued');
  assert.equal((await find(code)).json.issuedBy, 'Аня');
});

test('потолок K: сверх него награда ждёт следующего игрового дня', async () => {
  const { call, guest, earnCard, rewards, find, issue, clock, relogin } = await start();
  await call('POST', '/api/owner/params', { owner: true, body: { k: 1, shiftHour: 4, offsetMin: 300 } });
  const a = await guest('Первая'), b = await guest('Вторая');
  await earnCard(a); await earnCard(b);
  const ca = (await rewards(a)).waiting[0], cb = (await rewards(b)).waiting[0];
  assert.equal((await issue(ca.id)).status, 200);
  const cap = await issue(cb.id);
  assert.equal(cap.status, 409);
  assert.equal(cap.json.error, 'cap');
  assert.equal(cap.json.k, 1);
  assert.equal((await rewards(b)).waiting.length, 1, 'награда осталась ждать');
  assert.equal((await find(cb.code)).json.issuedToday, 1);
  // граница игрового дня 04:00 по Екатеринбургу: после неё счёт идёт заново
  clock.t = at('2026-11-12T04:30:00');
  assert.equal((await issue(cb.id, await relogin())).status, 200);
});

test('K = 0: выдавать нечего', async () => {
  const { call, guest, earnCard, rewards, issue } = await start();
  await call('POST', '/api/owner/params', { owner: true, body: { k: 0, shiftHour: 4, offsetMin: 300 } });
  const g = await guest('Нулевая');
  await earnCard(g);
  assert.equal((await issue((await rewards(g)).waiting[0].id)).json.error, 'cap');
});

test('срок 30 дней: после него награда «срок вышел», выдать нельзя, штампы не возвращаются', async () => {
  const { call, guest, earnCard, rewards, find, issue, clock, relogin } = await start();
  const g = await guest('Старая');
  await earnCard(g);
  const w = (await rewards(g)).waiting[0];
  clock.t = w.expiresAt - 1;
  await relogin();
  assert.equal((await find(w.code)).json.status, 'waiting');
  clock.t = w.expiresAt;
  const stand = await relogin();
  assert.equal((await find(w.code, stand)).json.status, 'expired');
  const r = await issue(w.id, stand);
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'expired');
  const mine = await rewards(g);
  assert.deepEqual([mine.waiting.length, mine.closed[0].status], [0, 'expired']);
  assert.equal((await call('GET', '/api/guest/me', { token: g.token })).json.cardStamps, 0);
});

test('отмена владельцем: только «ждёт», причина до 80 знаков, запись в журнале действий', async () => {
  const { call, guest, earnCard, rewards, find, issue } = await start();
  const g = await guest('Отменная');
  await earnCard(g);
  const w = (await rewards(g)).waiting[0];
  assert.equal((await call('POST', `/api/owner/rewards/${w.id}/cancel`, { body: {} })).status, 401);
  assert.equal((await call('POST', `/api/owner/rewards/${w.id}/cancel`, { owner: true, body: { reason: 'я'.repeat(81) } })).json.error, 'bad-reason');
  assert.equal((await call('POST', '/api/owner/rewards/999/cancel', { owner: true, body: {} })).status, 404);
  const ok = await call('POST', `/api/owner/rewards/${w.id}/cancel`, { owner: true, body: { reason: 'Гость ошибся' } });
  assert.equal(ok.status, 200);
  const again = await call('POST', `/api/owner/rewards/${w.id}/cancel`, { owner: true, body: {} });
  assert.deepEqual([again.status, again.json.error, again.json.status], [409, 'not-waiting', 'cancelled']);
  assert.equal((await issue(w.id)).json.error, 'cancelled');
  assert.equal((await find(w.code)).json.status, 'cancelled');
  assert.equal((await rewards(g)).closed[0].status, 'cancelled');
  const log = (await call('GET', '/api/owner/audit', { owner: true })).json.items;
  assert.ok(log.some(e => e.action === 'reward-cancel' && e.detail === `код ${w.code}: Гость ошибся`));
});

test('выданную награду отменить нельзя', async () => {
  const { call, guest, earnCard, rewards, issue } = await start();
  const g = await guest('Выданная');
  await earnCard(g);
  const w = (await rewards(g)).waiting[0];
  await issue(w.id);
  const r = await call('POST', `/api/owner/rewards/${w.id}/cancel`, { owner: true, body: {} });
  assert.deepEqual([r.status, r.json.status], [409, 'issued']);
});

test('заблокированному игроку награда ждёт, после снятия блока выдаётся', async () => {
  const { call, guest, earnCard, rewards, issue } = await start();
  const g = await guest('Блок');
  await earnCard(g);
  const w = (await rewards(g)).waiting[0];
  await call('POST', `/api/owner/players/${g.id}/block`, { owner: true, body: { blocked: true, reason: 'накрутка' } });
  const r = await issue(w.id);
  assert.deepEqual([r.status, r.json.error], [409, 'blocked']);
  assert.equal((await rewards(g)).waiting.length, 1);
  await call('POST', `/api/owner/players/${g.id}/block`, { owner: true, body: { blocked: false } });
  assert.equal((await issue(w.id)).status, 200);
});

test('удаление профиля удаляет награды вместе с ним', async () => {
  const { call, guest, earnCard, rewards, find } = await start();
  const g = await guest('Уходящая');
  await earnCard(g);
  const code = (await rewards(g)).waiting[0].code;
  assert.equal((await call('DELETE', '/api/guest/me', { token: g.token })).status, 200);
  const r = await find(code);
  assert.deepEqual([r.status, r.json.error], [404, 'code-not-found']);
});

test('неверные коды: 10 за 10 минут — пауза устройства на 5 минут, даже для верного кода', async () => {
  const { call, guest, earnCard, rewards, find, clock } = await start();
  const g = await guest('Подбор');
  await earnCard(g);
  const good = (await rewards(g)).waiting[0].code;
  const wrong = good === 'AAAA' ? 'BBBB' : 'AAAA';
  assert.deepEqual([(await find('abc')).status, (await find('abc')).json.error], [404, 'code-not-found'], 'код неверной формы тоже считается');
  for (let i = 0; i < 8; i++) assert.equal((await find(wrong)).status, 404);
  const p = await find(good);
  assert.equal(p.status, 429);
  assert.equal(p.json.error, 'code-pause');
  assert.equal(p.json.waitMs, 5 * MIN);
  clock.t += 5 * MIN - 1;
  assert.equal((await find(good)).status, 429);
  clock.t += 1;
  assert.equal((await find(good)).status, 200);
  assert.equal((await call('POST', '/api/stand/rewards/find', { body: { code: good } })).status, 401, 'без сессии «Стойки» нельзя');
});

test('выбор награды для вида: из готового списка, новые награды берут выбранное, созданные хранят своё', async () => {
  const { call, guest, earnCard, rewards, db } = await start();
  const o = (await call('GET', '/api/owner/reward-options', { owner: true })).json;
  assert.deepEqual(o.options, REWARD_OPTIONS);
  assert.deepEqual(o.choices, { card: 0, 'full-moon': 3, place: 0 });
  assert.equal((await call('GET', '/api/owner/reward-options')).status, 401);
  const old = await guest('Прежняя');
  await earnCard(old);
  const bad = await call('POST', '/api/owner/reward-options', { owner: true, body: { card: 9 } });
  assert.deepEqual([bad.status, bad.json.error], [400, 'bad-option']);
  const ok = await call('POST', '/api/owner/reward-options', { owner: true, body: { card: 2, fullMoon: 1 } });
  assert.deepEqual(ok.json.choices, { card: 2, 'full-moon': 1, place: 0 });
  const fresh = await guest('Новая');
  await earnCard(fresh);
  assert.equal((await rewards(old)).waiting[0].text, 'Любой напиток');
  assert.equal((await rewards(fresh)).waiting[0].text, 'Два напитка');
  const id = createReward(db, { playerId: 1, kind: 'full-moon', now: Date.now() });
  assert.equal(db.prepare('SELECT text FROM rewards WHERE id = ?').get(id).text, 'Любой напиток и десерт');
  const log = (await call('GET', '/api/owner/audit', { owner: true })).json.items;
  assert.ok(log.some(e => e.action === 'reward-choice' && e.detail === 'Любой напиток → Два напитка'));
});

test('журнал наград: статусы, период по дате создания, поиск по нику и коду, страницы, итоги дня', async () => {
  const { call, guest, earnCard, rewards, issue, clock } = await start();
  const a = await guest('Альфа'), b = await guest('Бета'), c = await guest('Гамма');
  await earnCard(a); await earnCard(b); await earnCard(c);
  const wa = (await rewards(a)).waiting[0], wb = (await rewards(b)).waiting[0], wc = (await rewards(c)).waiting[0];
  await issue(wa.id);
  await call('POST', `/api/owner/rewards/${wb.id}/cancel`, { owner: true, body: {} });
  const log = async (qs = '') => (await call('GET', '/api/owner/rewards' + qs, { owner: true })).json;
  const all = await log();
  assert.deepEqual([all.total, all.items.length, all.issuedToday, all.k, all.waiting], [3, 3, 1, 15, 1]);
  assert.equal(all.items[0].nick, 'Гамма', 'новые сверху');
  assert.equal(all.items.find(x => x.nick === 'Альфа').issuedBy, 'Аня');
  assert.equal(all.items.find(x => x.nick === 'Бета').status, 'cancelled');
  assert.equal((await log('?statuses=waiting')).items[0].nick, 'Гамма');
  assert.equal((await log('?statuses=issued,cancelled')).total, 2);
  assert.equal((await log('?q=%D0%B1%D0%B5%D1%82%D0%B0')).items[0].nick, 'Бета', 'ник без учёта регистра');
  assert.equal((await log('?q=' + wc.code.toLowerCase())).items[0].nick, 'Гамма', 'поиск по коду');
  assert.equal((await log('?limit=2')).items.length, 2);
  assert.equal((await log('?limit=2&offset=2')).items.length, 1);
  assert.equal((await log('?period=today')).total, 3);
  clock.t += 2 * DAY;
  assert.equal((await log('?period=yesterday')).total, 0);
  assert.equal((await log('?period=week')).total, 3);
  assert.equal((await call('GET', '/api/owner/rewards?period=year', { owner: true })).status, 400);
  assert.equal((await call('GET', '/api/owner/rewards?statuses=lost', { owner: true })).status, 400);
  assert.equal((await call('GET', '/api/owner/rewards')).status, 401);
});

test('обзор показывает выдано, K и сколько ждёт', async () => {
  const { call, guest, earnCard, rewards, issue } = await start();
  const a = await guest('Раз'), b = await guest('Два');
  await earnCard(a); await earnCard(b);
  await issue((await rewards(a)).waiting[0].id);
  const o = (await call('GET', '/api/owner/overview', { owner: true })).json;
  assert.deepEqual(o.rewards, { issuedToday: 1, k: 15, waiting: 1, noUsage: 1 });
});

test('код награды: 6 знаков (старые 4 тоже находятся), алфавит без O, I, L, 0, 1; дефис и регистр не важны', () => {
  assert.equal(isRewardCodeShape('7k2qm9'), true);
  assert.equal(isRewardCodeShape('7K2-QM9'), true);
  assert.equal(isRewardCodeShape('7 K2Q'), true, 'старый код из 4 знаков');
  for (const bad of ['7K2', '7K2QQ', '7K2QM9X', '0K2QM9', 'OK2QM9', '1K2QM9', 'IK2QM9', 'LK2QM9', '', null]) assert.equal(isRewardCodeShape(bad), false, String(bad));
});

test('связка со складом через сервер: меню для бариста без цен, выбор напитка, позиция учёта, журнал, «списать сейчас» и «не списывать»', async () => {
  const { call, db, clock, guest, earnCard, rewards, find, stand, issue } = await start();
  assert.equal((await call('GET', '/api/stand/menu')).status, 401);
  const base = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
  const milk = createItem(db, { ...base, name: 'Молоко' }, clock.t), cake = createItem(db, { ...base, name: 'Чизкейк готовый', unit: 'pcs', pack: 6, packPrice: 600 }, clock.t);
  openingBalance(db, { item: milk, qty: 5000, price: 0.1 }, { now: clock.t });
  openingBalance(db, { item: cake, qty: 6, price: 100 }, { now: clock.t });
  const latte = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, clock.t);
  setLines(db, latte.sizeId, 1, [{ kind: 'item', ref: milk, qty: 200 }]);
  const cheese = createMenuItem(db, { name: 'Чизкейк', section: 'desserts', volume: null, price: 300 }, clock.t);
  setLines(db, cheese.sizeId, 1, [{ kind: 'item', ref: cake, qty: 1 }]);

  const menu = await call('GET', '/api/stand/menu', { token: stand() });
  assert.deepEqual(menu.json.items.map(m => [m.name, m.sizes.map(s => s.volume)]), [['Латте', [300]]], 'бариста видит только напитки');
  assert.doesNotMatch(JSON.stringify(menu.json), /price|cost|qty/, 'цен и остатков нет');

  const a = await guest('Первый'), b = await guest('Второй');
  await earnCard(a); await earnCard(b);
  const ra = (await rewards(a)).waiting[0], rb = (await rewards(b)).waiting[0];
  assert.deepEqual((await find(ra.code)).json.plan, { pick: true, preset: [] });
  assert.equal((await issue(ra.id)).json.error, 'pick-required');
  assert.equal((await call('POST', `/api/stand/rewards/${ra.id}/issue`, { token: stand(), body: { sizeId: cheese.sizeId } })).json.error, 'bad-pick', 'десерт вместо напитка');
  const ok = await call('POST', `/api/stand/rewards/${ra.id}/issue`, { token: stand(), body: { sizeId: latte.sizeId } });
  assert.deepEqual([ok.status, ok.json.written, ok.json.skipped], [200, 1, 0]);
  const skip = await call('POST', `/api/stand/rewards/${rb.id}/issue`, { token: stand(), body: { skip: true } });
  assert.deepEqual([skip.status, skip.json.written, skip.json.skipped], [200, 0, 1]);

  const log = (await call('GET', '/api/owner/rewards', { owner: true })).json;
  assert.equal(log.noUsage, 1);
  assert.deepEqual(log.items.find(x => x.nick === 'Первый').usage.map(u => [u.name, u.volume, u.state]), [['Латте', 300, 'written']]);
  assert.equal((await call('GET', '/api/owner/rewards?nowo=1', { owner: true })).json.total, 1);
  assert.equal((await call('GET', '/api/owner/overview', { owner: true })).json.rewards.noUsage, 1);

  // позиция учёта: «Любому напитку» её не задают, для «Десерта» — только десерт
  const opts = (body) => call('POST', '/api/owner/reward-options', { owner: true, body });
  assert.equal((await opts({ accounts: { card: latte.sizeId } })).json.error, 'bad-account');
  assert.equal((await opts({ accounts: { fullMoon: latte.sizeId } })).json.error, 'bad-account', 'напиток вместо десерта');
  const saved = await opts({ accounts: { fullMoon: cheese.sizeId } });
  assert.equal(saved.status, 200);
  assert.deepEqual([saved.json.accounts['full-moon'].label, saved.json.accounts['full-moon'].need, saved.json.accounts.card.need], ['Чизкейк', 'dessert', null]);
  const audit = (await call('GET', '/api/owner/audit', { owner: true })).json;
  assert.ok(JSON.stringify(audit).includes('reward-account'), 'запись в журнале действий');

  // «Списать сейчас» и «Не списывать»
  const u = log.items.find(x => x.nick === 'Второй').usage[0];
  assert.equal((await call('POST', `/api/owner/reward-usage/${u.id}/write`, { owner: true, body: { sizeId: cheese.sizeId } })).json.error, 'bad-pick', 'десерт вместо напитка');
  assert.equal((await call('POST', `/api/owner/reward-usage/${u.id}/write`, { owner: true, body: { sizeId: latte.sizeId } })).status, 200);
  assert.equal((await call('POST', `/api/owner/reward-usage/${u.id}/write`, { owner: true, body: { sizeId: latte.sizeId } })).json.error, 'not-skipped', 'второй раз расход не пишется');
  assert.equal((await call('POST', `/api/owner/reward-usage/${u.id}/ack`, { owner: true })).json.error, 'not-skipped');
  assert.equal((await call('POST', '/api/owner/reward-usage/9999/ack', { owner: true })).status, 404);
  assert.equal((await call('GET', '/api/owner/overview', { owner: true })).json.rewards.noUsage, 0);
  const moves = db.prepare("SELECT COUNT(*) AS n FROM stock_moves WHERE kind = 'usage' AND item_id = ?").get(milk);
  assert.equal(Number(moves.n), 2, 'по одному расходу молока на выданную награду');
});
