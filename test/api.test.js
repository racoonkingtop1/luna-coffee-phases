import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';

const MIN = 60_000;
const OWNER_PASSWORD = 'test-password-12345'; // только для тестов
const at = (iso) => Date.parse(iso + '+05:00');
const servers = [];
after(() => servers.forEach(s => s.close()));

async function start(opts = {}) {
  const clock = { t: at('2026-11-10T10:00:00') };
  let counter = 0;
  const db = openDb();
  const server = createApi({
    db, now: () => clock.t,
    verifyTag: (tag) => (tag.picc === 'good' ? { ok: true, uid: 'UID1', counter: Number(tag.cmac) || ++counter } : { ok: false }),
    pepper: 'test-pepper',
    ...opts,
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  // Владелец кабинета: вход по логину и паролю; сессия обновляется, когда тестовые часы уходят далеко вперёд.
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
    else if (owner) headers.authorization = 'Bearer ' + owner;
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  // Полная подготовка: сезон, бариста, привязанная «Стойка», вошедший бариста, гость.
  const setup = async () => {
    await call('POST', '/api/owner/seasons', { owner: true, body: { startsAt: at('2026-11-01T00:00:00'), endsAt: at('2026-12-01T00:00:00') } });
    const b = (await call('POST', '/api/owner/baristas', { owner: true, body: { name: 'Аня', pin: '482100' } })).json.id;
    const code = (await call('POST', '/api/owner/pairing-code', { owner: true })).json.code;
    const device = (await call('POST', '/api/stand/pair', { body: { code, name: 'Планшет' } })).json.token;
    const stand = (await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '482100' } })).json.token;
    const guest = (await call('POST', '/api/guest/join', { body: { nick: 'Звёздочка', team: 1 } })).json.token;
    return { b, code, device, stand, guest };
  };
  return { call, clock, db, setup, base };
}

test('полный путь: заявка гостя, подтверждение на «Стойке», штамп и звезда', async () => {
  const { call, setup } = await start();
  const { stand, guest } = await setup();
  const req = await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } });
  assert.equal(req.status, 201);
  const list = await call('GET', '/api/stand/requests', { token: stand });
  assert.deepEqual(list.json.requests.map(r => r.nick), ['Звёздочка']);
  const ok = await call('POST', `/api/stand/requests/${req.json.requestId}/confirm`, { token: stand });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.visit, true);
  const me = await call('GET', '/api/guest/me', { token: guest });
  assert.deepEqual([me.json.cardStamps, me.json.visits, me.json.stars], [1, 1, 1]);
});

test('чужая и повторная метка отклоняются; неподписанная метка — 403', async () => {
  const { call, setup } = await start();
  const { guest } = await setup();
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'bad' } })).status, 403);
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good', cmac: '5' } })).status, 201);
  const replay = await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good', cmac: '5' } });
  assert.deepEqual([replay.status, replay.json.error], [409, 'tag-replayed']);
});

test('не больше 6 заявок в минуту, потом снова можно', async () => {
  const { call, clock, setup } = await start();
  const { guest } = await setup();
  for (let i = 0; i < 6; i++) assert.ok((await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).status < 300);
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).status, 429);
  clock.t += MIN + 1;
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).status, 200);
});

test('без токена и с чужим токеном — 401', async () => {
  const { call } = await start();
  assert.equal((await call('GET', '/api/guest/me')).status, 401);
  assert.equal((await call('GET', '/api/stand/requests', { token: 'wrong' })).status, 401);
  assert.equal((await call('POST', '/api/owner/seasons', { owner: 'wrong', body: {} })).status, 401);
});

test('кабинет закрыт без сессии владельца', async () => {
  const { call } = await start();
  assert.equal((await call('POST', '/api/owner/pairing-code')).status, 401);
  assert.equal((await call('GET', '/api/owner/overview', { owner: '' })).status, 401);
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
  for (let i = 0; i < 4; i++) assert.equal((await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '000000' } })).status, 401);
  const fifth = await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '000000' } });
  assert.deepEqual([fifth.status, fifth.json.error, fifth.json.waitMs], [429, 'locked', 15 * MIN]);
  const locked = await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '482100' } });
  assert.deepEqual([locked.status, locked.json.error], [429, 'locked']);
  clock.t += 15 * MIN + 1;
  assert.equal((await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '482100' } })).status, 200);
});

test('неверный PIN сообщает, сколько попыток осталось; выход закрывает сессию', async () => {
  const { call, setup } = await start();
  const { b, device, stand } = await setup();
  const bad = await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '000000' } });
  assert.deepEqual([bad.status, bad.json.error, bad.json.left], [401, 'bad-pin', 4]);
  assert.equal((await call('GET', '/api/stand/requests', { token: stand })).status, 200);
  assert.equal((await call('POST', '/api/stand/logout', { token: stand })).status, 200);
  assert.equal((await call('GET', '/api/stand/requests', { token: stand })).status, 401);
});

test('список «Ждут штамп» показывает ник и штампы на карте; причина отклонения хранится, гостю не видна', async () => {
  const { call, setup, db } = await start();
  const { stand, guest } = await setup();
  const id = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).json.requestId;
  const list = (await call('GET', '/api/stand/requests', { token: stand })).json.requests;
  assert.deepEqual(list.map(r => [r.id, r.cardStamps]), [[id, 0]]);
  assert.equal(typeof list[0].nick, 'string');
  await call('POST', `/api/stand/requests/${id}/reject`, { token: stand, body: { reason: 'wrong-guest' } });
  assert.equal(db.prepare('SELECT reject_reason AS r FROM stamp_requests WHERE id = ?').get(id).r, 'wrong-guest');
  assert.equal(JSON.stringify((await call('GET', '/api/guest/request', { token: guest })).json).includes('wrong-guest'), false);
});

test('штамп раньше 30 минут — 409 с ожиданием, заявка остаётся', async () => {
  const { call, clock, setup } = await start();
  const { stand, guest } = await setup();
  const a = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).json.requestId;
  await call('POST', `/api/stand/requests/${a}/confirm`, { token: stand });
  clock.t += 5 * MIN;
  const b = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).json.requestId;
  const early = await call('POST', `/api/stand/requests/${b}/confirm`, { token: stand });
  assert.deepEqual([early.status, early.json.error, early.json.waitMs], [409, 'too-soon', 25 * MIN]);
});

test('отказ бариста, неизвестная заявка, плохие тела и маршруты', async () => {
  const { call, setup } = await start();
  const { stand, guest } = await setup();
  const id = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).json.requestId;
  assert.equal((await call('POST', `/api/stand/requests/${id}/reject`, { token: stand })).json.error, 'bad-reason');
  assert.equal((await call('POST', `/api/stand/requests/${id}/reject`, { token: stand, body: { reason: 'выдумка' } })).status, 400);
  assert.equal((await call('POST', `/api/stand/requests/${id}/reject`, { token: stand, body: { reason: 'unpaid' } })).status, 200);
  assert.equal((await call('POST', `/api/stand/requests/${id}/reject`, { token: stand, body: { reason: 'unpaid' } })).status, 409);
  assert.equal((await call('POST', '/api/stand/requests/999/confirm', { token: stand })).status, 404);
  assert.equal((await call('POST', '/api/guest/join', { body: { nick: '', team: 1 } })).status, 400);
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

test('окно ссылки: 10 минут от первого открытия, потом 410 и ссылка сгорает', async () => {
  const { call, clock, setup } = await start();
  const { guest } = await setup();
  const peek = await call('POST', '/api/guest/tag-peek', { body: { picc: 'good', cmac: '50' } });
  assert.equal(peek.json.expiresAt, clock.t + 10 * MIN);
  clock.t += 11 * MIN;
  const late = await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good', cmac: '50' } });
  assert.deepEqual([late.status, late.json.error], [410, 'link-expired']);
  const again = await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good', cmac: '50' } });
  assert.equal(again.json.error, 'tag-replayed');
});

test('ссылки разных гостей могут прийти не по порядку, но не старше максимума минус 30', async () => {
  const { call, setup } = await start();
  const { guest } = await setup();
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good', cmac: '100' } })).status, 201);
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good', cmac: '90' } })).status, 200);
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good', cmac: '60' } })).status, 409);
});

test('статус заявки для экрана «Жду бариста»', async () => {
  const { call, clock, setup } = await start();
  const { stand, guest } = await setup();
  assert.equal((await call('GET', '/api/guest/request', { token: guest })).json.request, null);
  const id = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).json.requestId;
  assert.equal((await call('GET', '/api/guest/request', { token: guest })).json.request.status, 'pending');
  await call('POST', `/api/stand/requests/${id}/confirm`, { token: stand });
  assert.equal((await call('GET', '/api/guest/request', { token: guest })).json.request.status, 'confirmed');
  clock.t += 40 * MIN;
  const id2 = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).json.requestId;
  clock.t += 11 * MIN;
  assert.equal((await call('GET', '/api/guest/request', { token: guest })).json.request.status, 'expired');
  assert.ok(id2 > id);
});

const join = (call, nick) => call('POST', '/api/guest/join', { body: { nick, team: 1 } });

test('ник: занятый, зарезервированный, грубый и с подменой символов отклоняются', async () => {
  const { call } = await start();
  assert.equal((await join(call, 'Звёздочка')).status, 201);
  for (const [nick, status, error] of [
    ['звёздочка', 409, 'nick-taken'], ['ЗВЕЗДОЧКА', 409, 'nick-taken'], ['Звезд очка', 409, 'nick-taken'],
    ['Luna', 400, 'nick-reserved'], ['Бариста', 400, 'nick-reserved'], ['Aдмин', 400, 'nick-reserved'], // первая «A» латинская
    ['Хуйло', 400, 'nick-rude'], ['ab', 400, 'bad-nick'], ['сайт.ру', 400, 'bad-nick'],
  ]) {
    const r = await join(call, nick);
    assert.deepEqual([nick, r.status, r.json.error], [nick, status, error]);
  }
});

test('удалённый ник заморожен до конца сезона, потом свободен; в базе нет самого ника', async () => {
  const { call, clock, setup, db } = await start();
  const { guest } = await setup(); // сезон до 1 декабря, ник «Звёздочка»
  await call('DELETE', '/api/guest/me', { token: guest });
  assert.equal((await join(call, 'Звёздочка')).json.error, 'nick-taken');
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM frozen_nicks').all()).includes('вёзд'), false);
  clock.t = at('2026-12-02T10:00:00');
  assert.equal((await join(call, 'Звёздочка')).status, 201);
});

test('код восстановления: выдан один раз, вход по нему меняет секрет и код', async () => {
  const { call, db } = await start();
  const j = (await join(call, 'Звёздочка')).json;
  assert.match(j.recoveryCode, /^[2-9A-Z]{4} [2-9A-Z]{4} [2-9A-Z]{4}$/);
  assert.equal(JSON.stringify(db.prepare('SELECT recovery_hash FROM players').all()).includes(j.recoveryCode.replace(/ /g, '')), false);
  const r = await call('POST', '/api/guest/recover', { body: { code: j.recoveryCode.toLowerCase().replace(/ /g, '-') } });
  assert.equal(r.status, 200);
  assert.notEqual(r.json.recoveryCode, j.recoveryCode);
  assert.equal((await call('GET', '/api/guest/me', { token: j.token })).status, 401);       // старый секрет не действует
  assert.equal((await call('GET', '/api/guest/me', { token: r.json.token })).json.nick, 'Звёздочка');
  assert.equal((await call('POST', '/api/guest/recover', { body: { code: j.recoveryCode } })).json.error, 'bad-code'); // старый код недействителен
  const again = await call('POST', '/api/guest/recovery-code', { token: r.json.token });
  assert.equal((await call('POST', '/api/guest/recover', { body: { code: r.json.recoveryCode } })).status, 403);
  assert.equal((await call('POST', '/api/guest/recover', { body: { code: again.json.recoveryCode } })).status, 200);
});

test('восстановление: мусор отклоняется, лимит неверных кодов по IP, без перца — 501', async () => {
  const { call } = await start();
  for (const code of ['', 'ABC', 'OOOO OOOO OOOO', 'AAAA AAAA AAAA']) assert.equal((await call('POST', '/api/guest/recover', { body: { code } })).status, 403, code);
  for (let i = 0; i < 30; i++) await call('POST', '/api/guest/recover', { body: { code: 'AAAA AAAA AAAA' } });
  assert.equal((await call('POST', '/api/guest/recover', { body: { code: 'AAAA AAAA AAAA' } })).status, 429);
  const off = await start({ pepper: '' });
  assert.equal((await off.call('POST', '/api/guest/recover', { body: { code: 'AAAA AAAA AAAA' } })).status, 501);
  assert.equal((await join(off.call, 'Звёздочка')).json.recoveryCode, undefined);
});

test('гость отменяет заявку: на «Стойке» её нет, статус «cancelled», подтвердить нельзя', async () => {
  const { call, setup } = await start();
  const { stand, guest } = await setup();
  const id = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).json.requestId;
  assert.equal((await call('DELETE', '/api/guest/request', { token: guest })).status, 200);
  assert.equal((await call('GET', '/api/stand/requests', { token: stand })).json.requests.length, 0);
  assert.equal((await call('GET', '/api/guest/request', { token: guest })).json.request.status, 'cancelled');
  assert.equal((await call('POST', `/api/stand/requests/${id}/confirm`, { token: stand })).json.error, 'not-pending');
  assert.equal((await call('DELETE', '/api/guest/request', { token: guest })).status, 409);
});

test('после штампа гость видит, когда можно следующий', async () => {
  const { call, clock, setup } = await start();
  const { stand, guest } = await setup();
  const id = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).json.requestId;
  await call('POST', `/api/stand/requests/${id}/confirm`, { token: stand });
  assert.equal((await call('GET', '/api/guest/me', { token: guest })).json.nextStampAt, clock.t + 30 * MIN);
  clock.t += 31 * MIN;
  assert.equal((await call('GET', '/api/guest/me', { token: guest })).json.nextStampAt, null);
});

// Один визит гостя: заявка по метке и подтверждение (даёт 1 звезду за визит).
async function visit(call, stand, guest, clock) {
  const id = (await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).json.requestId;
  await call('POST', `/api/stand/requests/${id}/confirm`, { token: stand });
  clock.t += 31 * MIN;
}

test('профиль: аватар и флажок свободно, ник раз в сезон, старый ник заморожен', async () => {
  const { call, clock, setup } = await start();
  const { guest } = await setup();
  const me0 = (await call('GET', '/api/guest/me', { token: guest })).json;
  assert.deepEqual([me0.avatar, me0.showInPosts, me0.nickLocked], [0, false, false]);
  const a = await call('PATCH', '/api/guest/profile', { token: guest, body: { avatar: 7, showInPosts: true } });
  assert.deepEqual([a.status, a.json.avatar, a.json.showInPosts], [200, 7, true]);
  assert.equal((await call('PATCH', '/api/guest/profile', { token: guest, body: { avatar: 12 } })).json.error, 'bad-avatar');
  assert.equal((await call('PATCH', '/api/guest/profile', { token: guest, body: { avatar: 1.5 } })).json.error, 'bad-avatar');
  assert.equal((await call('PATCH', '/api/guest/profile', { token: guest, body: { showInPosts: 'yes' } })).json.error, 'bad-flag');
  assert.equal((await call('PATCH', '/api/guest/profile', { token: guest, body: { nick: 'Админ' } })).json.error, 'nick-reserved');
  const n = await call('PATCH', '/api/guest/profile', { token: guest, body: { nick: 'Лунатик' } });
  assert.deepEqual([n.status, n.json.nick, n.json.nickLocked], [200, 'Лунатик', true]);
  assert.equal((await call('PATCH', '/api/guest/profile', { token: guest, body: { nick: 'Другой' } })).json.error, 'nick-limit');
  // тот же ник (например, при сохранении формы) смену не считает
  assert.equal((await call('PATCH', '/api/guest/profile', { token: guest, body: { nick: 'Лунатик', avatar: 3 } })).status, 200);
  // прежний ник занять нельзя до конца сезона
  const other = (await call('POST', '/api/guest/join', { body: { nick: 'Другой', team: 1 } })).json.token;
  const r = await call('PATCH', '/api/guest/profile', { token: other, body: { nick: 'Звёздочка' } });
  assert.deepEqual([r.status, r.json.error], [409, 'nick-taken']);
  const dup = await call('PATCH', '/api/guest/profile', { token: other, body: { nick: 'лунатик' } });
  assert.deepEqual([dup.status, dup.json.error], [409, 'nick-taken']);
  assert.equal((await call('PATCH', '/api/guest/profile', { body: { avatar: 1 } })).status, 401);
  void clock;
});

test('рейтинг: звёзды сезона, заблокированные и скрытые, место игрока вне топа', async () => {
  const { call, clock, db, setup } = await start();
  const { stand, guest } = await setup();
  const second = (await call('POST', '/api/guest/join', { body: { nick: 'Орион', team: 1 } })).json;
  await visit(call, stand, guest, clock);
  await visit(call, stand, second.token, clock);
  db.prepare("INSERT INTO stars_log (player_id, season_id, amount, source, at) VALUES (?, 1, 1, 'task', ?)").run(second.id, clock.t);
  const r = (await call('GET', '/api/guest/rating', { token: guest })).json;
  assert.equal(r.state, 'running');
  assert.deepEqual(r.top.map(x => [x.place, x.nick, x.stars]), [[1, 'Орион', 2], [2, 'Звёздочка', 1]]);
  assert.deepEqual([r.me.place, r.me.nick, r.top[1].me], [2, 'Звёздочка', true]);
  assert.equal(r.total, 2);
  assert.equal('id' in r.top[0], false);
  // скрытый ник: «Игрок №…», место остаётся
  db.prepare('UPDATE players SET hidden = 1 WHERE id = ?').run(second.id);
  const h = (await call('GET', '/api/guest/rating', { token: guest })).json;
  assert.match(h.top[0].nick, /^Игрок №\d{4}$/);
  // заблокированный в рейтинге не участвует
  db.prepare('UPDATE players SET blocked = 1 WHERE id = ?').run(second.id);
  const b = (await call('GET', '/api/guest/rating', { token: guest })).json;
  assert.deepEqual(b.top.map(x => x.nick), ['Звёздочка']);
  assert.equal((await call('GET', '/api/guest/rating', { token: second.token })).json.me, null);
});

test('рейтинг: топ-20 и «это ты» ниже, если игрок вне топа', async () => {
  const { call, clock, db, setup } = await start();
  const { guest } = await setup();
  const me = db.prepare('SELECT id FROM players').get().id;
  const season = db.prepare('SELECT id FROM seasons').get().id;
  const add = db.prepare("INSERT INTO stars_log (player_id, season_id, amount, source, at) VALUES (?, ?, ?, 'visit', ?)");
  add.run(me, season, 1, clock.t);
  for (let i = 0; i < 25; i++) {
    const id = Number(db.prepare("INSERT INTO players (nick, token_hash, created_at) VALUES (?, ?, 0)").run('Игрок' + i, 'h' + i).lastInsertRowid);
    add.run(id, season, 5 + i, clock.t);
  }
  const r = (await call('GET', '/api/guest/rating', { token: guest })).json;
  assert.equal(r.top.length, 20);
  assert.equal(r.top.some(x => x.me), false);
  assert.deepEqual([r.me.place, r.me.stars, r.total], [26, 1, 26]);
});

test('рейтинг без сезона пуст', async () => {
  const { call } = await start();
  const guest = (await call('POST', '/api/guest/join', { body: { nick: 'Звёздочка', team: 1 } })).json.token;
  const r = (await call('GET', '/api/guest/rating', { token: guest })).json;
  assert.deepEqual([r.state, r.top, r.me, r.total], ['none', [], null, 0]);
});

// Сезон в тестах: с 1 ноября 00:00 до 1 декабря; игровой день сменяется в 04:00, значит день 1 — 31 октября, всего 31 день, 5 недель.
test('рейтинг недели: окно 7 игровых дней с границей в 04:00, подпись недели', async () => {
  const { call, clock, db, setup } = await start();
  const { guest } = await setup();
  const me = db.prepare('SELECT id FROM players').get().id;
  const other = Number(db.prepare("INSERT INTO players (nick, token_hash, created_at) VALUES ('Орион', 'h', 0)").run().lastInsertRowid);
  const add = db.prepare("INSERT INTO stars_log (player_id, season_id, amount, source, at) VALUES (?, 1, ?, 'visit', ?)");
  add.run(me, 5, at('2026-11-07T03:00:00'));   // ещё неделя 1
  add.run(me, 2, at('2026-11-07T05:00:00'));   // неделя 2
  add.run(other, 3, at('2026-11-14T03:59:00')); // неделя 2, последняя минута
  add.run(other, 9, at('2026-11-14T04:30:00')); // уже неделя 3
  const w = (await call('GET', '/api/guest/rating?scope=week', { token: guest })).json;
  assert.deepEqual(w.week, { n: 2, of: 5, fromDay: 8, toDay: 14, len: 7, dayOfWeek: 4 });
  assert.deepEqual(w.top.map(x => [x.place, x.nick, x.stars]), [[1, 'Орион', 3], [2, 'Звёздочка', 2]]);
  assert.equal(w.me.place, 2);
  const s = (await call('GET', '/api/guest/rating', { token: guest })).json;
  assert.equal('week' in s, false);
  assert.deepEqual(s.top.map(x => x.stars), [12, 7]);
  assert.equal((await call('GET', '/api/guest/rating?scope=month', { token: guest })).status, 400);
  // последняя неделя короче
  clock.t = at('2026-11-30T12:00:00');
  const last = (await call('GET', '/api/guest/rating?scope=week', { token: guest })).json.week;
  assert.deepEqual(last, { n: 5, of: 5, fromDay: 29, toDay: 31, len: 3, dayOfWeek: 3 });
});

test('«Топ недели»: только с флажком, без скрытых и заблокированных, места среди попавших', async () => {
  const { call, db, setup } = await start();
  const { guest } = await setup();
  const mk = (nick, stars, opts = '') => {
    const id = Number(db.prepare(`INSERT INTO players (nick, token_hash, created_at, show_in_posts) VALUES (?, ?, 0, 1)`).run(nick, 'h' + nick).lastInsertRowid);
    db.prepare("INSERT INTO stars_log (player_id, season_id, amount, source, at) VALUES (?, 1, ?, 'visit', ?)").run(id, stars, at('2026-11-10T09:00:00'));
    if (opts) db.prepare(`UPDATE players SET ${opts} WHERE id = ?`).run(id);
    return id;
  };
  mk('Лидер', 9, 'hidden = 1');
  mk('Бан', 8, 'blocked = 1');
  mk('Соня', 7);
  mk('Кот', 5);
  mk('Тихий', 6, 'show_in_posts = 0');
  const me = db.prepare('SELECT id FROM players WHERE nick = ?').get('Звёздочка').id;
  db.prepare("INSERT INTO stars_log (player_id, season_id, amount, source, at) VALUES (?, 1, 1, 'visit', ?)").run(me, at('2026-11-10T09:00:00'));
  assert.equal((await call('GET', '/api/owner/top-week')).status, 401);
  const r = (await call('GET', '/api/owner/top-week', { owner: true })).json;
  assert.deepEqual(r.items, [{ place: 1, nick: 'Соня', stars: 7 }, { place: 2, nick: 'Кот', stars: 5 }]);
  assert.equal(r.text, 'Топ недели · Луна Кофе\nНеделя 2 из 5 (игровые дни 8–14)\n\n1. Соня ★ 7\n2. Кот ★ 5');
  assert.deepEqual([r.optedIn, r.total], [2, 5]);
  // включил флажок сам — попал в список
  await call('PATCH', '/api/guest/profile', { token: guest, body: { showInPosts: true } });
  const r2 = (await call('GET', '/api/owner/top-week?limit=1', { owner: true })).json;
  assert.equal(r2.items.length, 1);
  // предыдущая неделя пуста: текста нет; несуществующая неделя — week: null
  const w1 = (await call('GET', '/api/owner/top-week?week=1', { owner: true })).json;
  assert.deepEqual([w1.week.n, w1.items, w1.text], [1, [], '']);
  assert.equal((await call('GET', '/api/owner/top-week?week=9', { owner: true })).json.week, null);
  assert.equal((await call('GET', '/api/owner/top-week?limit=0', { owner: true })).status, 400);
});
