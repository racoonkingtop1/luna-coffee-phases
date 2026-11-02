import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createApi } from '../src/api/server.js';

const MIN = 60_000;
const at = (iso) => Date.parse(iso + '+05:00');
const servers = [];
after(() => servers.forEach(s => s.close()));

async function start(opts = {}) {
  const clock = { t: at('2026-11-10T10:00:00') };
  let counter = 0;
  const db = openDb();
  const server = createApi({
    db, ownerKey: 'k-owner', now: () => clock.t,
    verifyTag: (tag) => (tag.good ? { ok: true, uid: 'UID1', counter: tag.n ?? ++counter } : { ok: false }),
    ...opts,
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { token, owner, body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = 'Bearer ' + token;
    if (owner) headers['x-owner-key'] = owner;
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  // Полная подготовка: сезон, бариста, привязанная «Стойка», вошедший бариста, гость.
  const setup = async () => {
    await call('POST', '/api/owner/seasons', { owner: 'k-owner', body: { startsAt: at('2026-11-01T00:00:00'), endsAt: at('2026-12-01T00:00:00') } });
    const b = (await call('POST', '/api/owner/baristas', { owner: 'k-owner', body: { name: 'Аня', pin: '4821' } })).json.id;
    const code = (await call('POST', '/api/owner/pairing-code', { owner: 'k-owner' })).json.code;
    const device = (await call('POST', '/api/stand/pair', { body: { code, name: 'Планшет' } })).json.token;
    const stand = (await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '4821' } })).json.token;
    const guest = (await call('POST', '/api/guest/join', { body: { nick: 'Луна' } })).json.token;
    return { b, code, device, stand, guest };
  };
  return { call, clock, db, setup };
}

test('полный путь: заявка гостя, подтверждение на «Стойке», штамп и звезда', async () => {
  const { call, setup } = await start();
  const { stand, guest } = await setup();
  const req = await call('POST', '/api/guest/stamp-request', { token: guest, body: { tag: { good: true } } });
  assert.equal(req.status, 201);
  const list = await call('GET', '/api/stand/requests', { token: stand });
  assert.deepEqual(list.json.requests.map(r => r.nick), ['Луна']);
  const ok = await call('POST', `/api/stand/requests/${req.json.requestId}/confirm`, { token: stand });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.visit, true);
  const me = await call('GET', '/api/guest/me', { token: guest });
  assert.deepEqual([me.json.cardStamps, me.json.visits, me.json.stars], [1, 1, 1]);
});

test('чужая и повторная метка отклоняются; неподписанная метка — 403', async () => {
  const { call, setup } = await start();
  const { guest } = await setup();
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: guest, body: { tag: { good: false } } })).status, 403);
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: guest, body: { tag: { good: true, n: 5 } } })).status, 201);
  const replay = await call('POST', '/api/guest/stamp-request', { token: guest, body: { tag: { good: true, n: 5 } } });
  assert.deepEqual([replay.status, replay.json.error], [409, 'tag-replayed']);
});

test('не больше 6 заявок в минуту, потом снова можно', async () => {
  const { call, clock, setup } = await start();
  const { guest } = await setup();
  for (let i = 0; i < 6; i++) assert.ok((await call('POST', '/api/guest/stamp-request', { token: guest, body: { tag: { good: true } } })).status < 300);
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: guest, body: { tag: { good: true } } })).status, 429);
  clock.t += MIN + 1;
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: guest, body: { tag: { good: true } } })).status, 200);
});

test('без токена и с чужим токеном — 401', async () => {
  const { call } = await start();
  assert.equal((await call('GET', '/api/guest/me')).status, 401);
  assert.equal((await call('GET', '/api/stand/requests', { token: 'wrong' })).status, 401);
  assert.equal((await call('POST', '/api/owner/seasons', { owner: 'wrong', body: {} })).status, 401);
});

test('кабинет закрыт, если ключ владельца не задан', async () => {
  const { call } = await start({ ownerKey: '' });
  assert.equal((await call('POST', '/api/owner/pairing-code', { owner: '' })).status, 401);
});

test('код привязки одноразовый', async () => {
  const { call, setup } = await start();
  const { code } = await setup();
  const again = await call('POST', '/api/stand/pair', { body: { code } });
  assert.deepEqual([again.status, again.json.error], [403, 'bad-code']);
});

test('5 неверных PIN закрывают вход бариста на 15 минут', async () => {
  const { call, clock, setup } = await start();
  const { b, device } = await setup();
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '0000' } })).status, 401);
  const locked = await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '4821' } });
  assert.deepEqual([locked.status, locked.json.error], [429, 'locked']);
  clock.t += 15 * MIN + 1;
  assert.equal((await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '4821' } })).status, 200);
});

test('штамп раньше 30 минут — 409 с ожиданием, заявка остаётся', async () => {
  const { call, clock, setup } = await start();
  const { stand, guest } = await setup();
  const a = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { tag: { good: true } } })).json.requestId;
  await call('POST', `/api/stand/requests/${a}/confirm`, { token: stand });
  clock.t += 5 * MIN;
  const b = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { tag: { good: true } } })).json.requestId;
  const early = await call('POST', `/api/stand/requests/${b}/confirm`, { token: stand });
  assert.deepEqual([early.status, early.json.error, early.json.waitMs], [409, 'too-soon', 25 * MIN]);
});

test('отказ бариста, неизвестная заявка, плохие тела и маршруты', async () => {
  const { call, setup } = await start();
  const { stand, guest } = await setup();
  const id = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { tag: { good: true } } })).json.requestId;
  assert.equal((await call('POST', `/api/stand/requests/${id}/reject`, { token: stand })).status, 200);
  assert.equal((await call('POST', `/api/stand/requests/${id}/reject`, { token: stand })).status, 409);
  assert.equal((await call('POST', '/api/stand/requests/999/confirm', { token: stand })).status, 404);
  assert.equal((await call('POST', '/api/guest/join', { body: { nick: '' } })).status, 400);
  assert.equal((await call('GET', '/api/guest/join')).status, 405);
  assert.equal((await call('GET', '/api/нет')).status, 404);
});

test('удаление профиля через API стирает игрока', async () => {
  const { call, setup, db } = await start();
  const { guest } = await setup();
  assert.equal((await call('DELETE', '/api/guest/me', { token: guest })).status, 200);
  assert.equal((await call('GET', '/api/guest/me', { token: guest })).status, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM players').get().n, 0);
});
