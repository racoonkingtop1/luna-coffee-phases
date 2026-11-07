import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createApi } from '../src/api/server.js';
import { createOwner, ownerLogin, ownerSession, IDLE_MS, ABSOLUTE_MS, FRESH_MS } from '../src/db/owner.js';

const MIN = 60_000;
const PW = 'test-password-12345'; // только для тестов
const at = (iso) => Date.parse(iso + '+05:00');
const servers = [];
after(() => servers.forEach(s => s.close()));

function setup() {
  const clock = { t: at('2026-11-10T10:00:00') };
  const db = openDb();
  createOwner(db, { login: 'boss', password: PW, now: clock.t });
  return { clock, db };
}

async function api(opts = {}) {
  const { clock, db } = setup();
  const server = createApi({ db, now: () => clock.t, verifyTag: (t) => (t.picc === 'good' ? { ok: true, uid: 'U', counter: Number(t.cmac) } : { ok: false }), pepper: 'p', ...opts });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { token, body } = {}) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  const login = async () => (await call('POST', '/api/owner/login', { body: { login: 'boss', password: PW } })).json.token;
  return { clock, db, call, login };
}

test('пароль короче 12 знаков не принимается; хеш не равен паролю', () => {
  const { db, clock } = setup();
  assert.throws(() => createOwner(db, { login: 'other', password: 'short', now: clock.t }), /bad-password/);
  assert.throws(() => createOwner(db, { login: 'x', password: PW, now: clock.t }), /bad-login/);
  const stored = db.prepare('SELECT pass_hash FROM owners WHERE login = ?').get('boss').pass_hash;
  assert.ok(!stored.includes(PW) && /^[0-9a-f]+\$[0-9a-f]+$/.test(stored));
});

test('вход: верный пароль даёт сессию, токен в базе только хешем', () => {
  const { db, clock } = setup();
  const r = ownerLogin(db, { login: 'boss', password: PW, device: 'a', now: clock.t });
  assert.equal(r.ok, true);
  const rows = db.prepare('SELECT token_hash FROM owner_sessions').all();
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token_hash, r.token);
  assert.equal(ownerSession(db, r.token, clock.t + MIN).login, 'boss');
});

test('простой 30 минут закрывает сессию, активность продлевает, предел 12 часов не продлевается', () => {
  const { db, clock } = setup();
  const { token } = ownerLogin(db, { login: 'boss', password: PW, device: 'a', now: clock.t });
  let t = clock.t;
  while (t - clock.t <= ABSOLUTE_MS - 25 * MIN) { t += 25 * MIN; assert.ok(ownerSession(db, token, t), 'жива при активности'); }
  t = clock.t + ABSOLUTE_MS + MIN;
  assert.equal(ownerSession(db, token, t), null, 'после предела 12 часов сессии нет, хотя простоя не было');
  const second = ownerLogin(db, { login: 'boss', password: PW, device: 'a', now: t });
  assert.equal(ownerSession(db, second.token, t + IDLE_MS + 1), null, 'простой 30 минут');
});

test('5 неверных подряд — пауза 15 минут на устройство, даже верный пароль не пускает; через 15 минут можно', () => {
  const { db, clock } = setup();
  let t = clock.t, last;
  for (let i = 0; i < 5; i++) { last = ownerLogin(db, { login: 'boss', password: 'wrong-password-1', device: 'dev', now: t }); t += 60_000; }
  assert.equal(last.reason, 'locked');
  assert.equal(ownerLogin(db, { login: 'boss', password: PW, device: 'dev', now: t }).reason, 'locked');
  t += 16 * MIN;
  assert.equal(ownerLogin(db, { login: 'boss', password: PW, device: 'dev', now: t }).ok, true);
});

test('счётчик попыток: осталось 4, 3…; неизвестный логин ведёт себя так же', () => {
  const { db, clock } = setup();
  assert.equal(ownerLogin(db, { login: 'boss', password: 'nope-nope-nope', device: 'd', now: clock.t }).left, 4);
  assert.equal(ownerLogin(db, { login: 'nobody', password: 'nope-nope-nope', device: 'e', now: clock.t }).left, 4);
  assert.equal(ownerLogin(db, { login: 'nobody', password: 'nope-nope-nope', device: 'e', now: clock.t + 1000 }).left, 3);
});

test('задержка учётной записи растёт, но полным блоком не становится', () => {
  const { db, clock } = setup();
  ownerLogin(db, { login: 'boss', password: 'nope-nope-nope', device: 'a', now: clock.t });
  const r = ownerLogin(db, { login: 'boss', password: PW, device: 'b', now: clock.t + 100 });
  assert.equal(r.reason, 'delay');
  assert.ok(r.waitMs <= 30_000);
  assert.equal(ownerLogin(db, { login: 'boss', password: PW, device: 'b', now: clock.t + 31_000 }).ok, true);
});

test('API: вход, /me, повторный пароль через 5 минут, выход', async () => {
  const { call, login, clock } = await api();
  assert.equal((await call('GET', '/api/owner/me')).status, 401);
  const bad = await call('POST', '/api/owner/login', { body: { login: 'boss', password: 'wrong-password-1' } });
  assert.deepEqual([bad.status, bad.json.error, bad.json.left], [401, 'bad-credentials', 4]);
  clock.t += 31_000; // задержка учётной записи после ошибки
  const token = await login();
  assert.equal((await call('GET', '/api/owner/me', { token })).json.login, 'boss');
  clock.t += FRESH_MS + MIN;
  const need = await call('POST', '/api/owner/logout-all', { token });
  assert.deepEqual([need.status, need.json.error], [403, 'reauth']);
  assert.equal((await call('POST', '/api/owner/reauth', { token, body: { password: 'wrong-password-1' } })).status, 401);
  clock.t += 31_000;
  assert.equal((await call('POST', '/api/owner/reauth', { token, body: { password: PW } })).status, 200);
  assert.equal((await call('POST', '/api/owner/logout-all', { token })).status, 200);
  assert.equal((await call('GET', '/api/owner/me', { token })).status, 401);
});

test('смена пароля: другие сессии закрываются, старый пароль не подходит', async () => {
  const { call, login, clock } = await api();
  const a = await login(), b = await login();
  assert.equal((await call('POST', '/api/owner/password', { token: a, body: { password: 'short' } })).json.error, 'bad-password');
  assert.equal((await call('POST', '/api/owner/password', { token: a, body: { password: 'new-password-67890' } })).status, 200);
  assert.equal((await call('GET', '/api/owner/me', { token: b })).status, 401);
  assert.equal((await call('GET', '/api/owner/me', { token: a })).status, 200);
  assert.equal((await call('POST', '/api/owner/login', { body: { login: 'boss', password: PW } })).status, 401);
  clock.t += 31_000;
  assert.equal((await call('POST', '/api/owner/login', { body: { login: 'boss', password: 'new-password-67890' } })).status, 200);
});

test('игроки: поиск, скрыть и показать ник, сброс ника, блок с причиной', async () => {
  const { call, login } = await api();
  const t = await login();
  const mk = async (nick) => (await call('POST', '/api/guest/join', { body: { nick, team: 1 } })).json;
  const a = await mk('Соня'), b = await mk('Кот');
  assert.equal((await call('GET', '/api/owner/players?q=%25', { token: t })).json.total, 0, 'знак % ищется буквально');
  assert.deepEqual((await call('GET', '/api/owner/players?q=Со', { token: t })).json.players.map(p => p.nick), ['Соня']);
  assert.equal((await call('GET', '/api/owner/players', { token: t })).json.total, 2);
  assert.equal((await call('GET', '/api/owner/players?limit=0', { token: t })).status, 400);

  assert.equal((await call('POST', `/api/owner/players/${a.id}/hide`, { token: t, body: { hidden: true } })).status, 200);
  assert.equal((await call('GET', '/api/owner/players?q=Со', { token: t })).json.players[0].hidden, true);
  assert.equal((await call('POST', `/api/owner/players/${a.id}/hide`, { token: t, body: { hidden: 'да' } })).status, 400);
  assert.equal((await call('POST', '/api/owner/players/999/hide', { token: t, body: { hidden: true } })).status, 404);

  // сброс ника: игрок видит флажок и меняет ник бесплатно, скрытие снимается
  assert.equal((await call('POST', `/api/owner/players/${b.id}/reset-nick`, { token: t })).status, 200);
  assert.equal((await call('GET', '/api/guest/me', { token: b.token })).json.nickReset, true);
  const ch = await call('PATCH', '/api/guest/profile', { token: b.token, body: { nick: 'Кот Новый' } });
  assert.equal(ch.status, 200);
  assert.deepEqual([ch.json.nickReset, ch.json.nickLocked], [false, false]);
  const row = (await call('GET', '/api/owner/players?q=Новый', { token: t })).json.players[0];
  assert.deepEqual([row.hidden, row.nickReset], [false, false]);

  // блок: причина обязательна, снятие чистит причину
  const nb = await call('POST', `/api/owner/players/${a.id}/block`, { token: t, body: { blocked: true, reason: '' } });
  assert.deepEqual([nb.status, nb.json.error], [400, 'bad-reason']);
  assert.equal((await call('POST', `/api/owner/players/${a.id}/block`, { token: t, body: { blocked: true, reason: 'накрутка' } })).status, 200);
  assert.equal((await call('GET', '/api/guest/me', { token: a.token })).json.blocked, true);
  const p = (await call('GET', '/api/owner/players?q=Со', { token: t })).json.players[0];
  assert.deepEqual([p.blocked, p.blockReason], [true, 'накрутка']);
  assert.equal((await call('POST', `/api/owner/players/${a.id}/block`, { token: t, body: { blocked: false } })).status, 200);
  assert.equal((await call('GET', '/api/owner/players?q=Со', { token: t })).json.players[0].blockReason, null);

  const log = (await call('GET', '/api/owner/audit', { token: t })).json.items.map(i => i.action);
  for (const x of ['login', 'nick-hide', 'nick-reset', 'block', 'unblock']) assert.ok(log.includes(x), x);
});

test('блок отменяет ждущую заявку', async () => {
  const { call, login, db } = await api();
  const t = await login();
  await call('POST', '/api/owner/seasons', { token: t, body: { startsAt: at('2026-11-01T00:00:00'), endsAt: at('2026-12-01T00:00:00') } });
  const g = (await call('POST', '/api/guest/join', { body: { nick: 'Лис', team: 1 } })).json;
  const r = await call('POST', '/api/guest/stamp-request', { token: g.token, body: { picc: 'good', cmac: '1' } });
  assert.equal(r.status, 201);
  await call('POST', `/api/owner/players/${g.id}/block`, { token: t, body: { blocked: true, reason: 'жалоба' } });
  assert.equal(db.prepare('SELECT status FROM stamp_requests WHERE id = ?').get(r.json.requestId).status, 'cancelled');
});

test('«Стойка» в кабинете: код, бариста, отключение, PIN и разблокировка просят пароль заново', async () => {
  const { call, login, clock } = await api();
  const t = await login();
  const b = (await call('POST', '/api/owner/baristas', { token: t, body: { name: 'Аня', pin: '482100' } })).json.id;
  const code = (await call('POST', '/api/owner/pairing-code', { token: t })).json.code;
  const device = (await call('POST', '/api/stand/pair', { body: { code, name: 'Планшет' } })).json.token;
  assert.equal((await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '482100' } })).status, 200);
  const info = (await call('GET', '/api/owner/stand', { token: t })).json;
  assert.deepEqual([info.baristas.length, info.devices.length, info.baristas[0].disabled], [1, 1, false]);

  assert.equal((await call('POST', `/api/owner/baristas/${b}/disable`, { token: t, body: { disabled: true } })).status, 200);
  assert.equal((await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '482100' } })).status, 401);
  await call('POST', `/api/owner/baristas/${b}/disable`, { token: t, body: { disabled: false } });

  // пять неверных PIN блокируют бариста; владелец разблокирует (пароль не старше 5 минут)
  for (let i = 0; i < 5; i++) await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '000000' } });
  assert.ok((await call('GET', '/api/owner/stand', { token: t })).json.baristas[0].lockedUntil);
  clock.t += 6 * MIN;
  assert.equal((await call('POST', `/api/owner/baristas/${b}/unlock`, { token: t })).json.error, 'reauth');
  await call('POST', '/api/owner/reauth', { token: t, body: { password: PW } });
  assert.equal((await call('POST', `/api/owner/baristas/${b}/unlock`, { token: t })).status, 200);
  assert.equal((await call('POST', `/api/owner/baristas/${b}/pin`, { token: t, body: { pin: 'abc' } })).json.error, 'bad-pin-format');
  assert.equal((await call('POST', `/api/owner/baristas/${b}/pin`, { token: t, body: { pin: '913700' } })).status, 200);
  assert.equal((await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '482100' } })).status, 401);
  assert.equal((await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '913700' } })).status, 200);

  assert.equal((await call('POST', `/api/owner/devices/${info.devices[0].id}/disable`, { token: t, body: { disabled: true } })).status, 200);
  assert.equal((await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '913700' } })).status, 401);
});

test('метка: выключение закрывает касания гостей, включение возвращает', async () => {
  const { call, login } = await api();
  const t = await login();
  await call('POST', '/api/owner/seasons', { token: t, body: { startsAt: at('2026-11-01T00:00:00'), endsAt: at('2026-12-01T00:00:00') } });
  const g = (await call('POST', '/api/guest/join', { body: { nick: 'Лис', team: 1 } })).json;
  assert.equal((await call('POST', '/api/owner/tag', { token: t, body: { enabled: false } })).status, 200);
  assert.equal((await call('POST', '/api/guest/tag-peek', { body: { picc: 'good', cmac: '1' } })).json.error, 'tag-off');
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: g.token, body: { picc: 'good', cmac: '2' } })).json.error, 'tag-off');
  assert.equal((await call('GET', '/api/owner/overview', { token: t })).json.tag.enabled, false);
  await call('POST', '/api/owner/tag', { token: t, body: { enabled: true } });
  assert.equal((await call('POST', '/api/guest/stamp-request', { token: g.token, body: { picc: 'good', cmac: '3' } })).status, 201);
});

test('обзор: визиты сегодня и за неделю, активные, ждущие заявки', async () => {
  const { call, login, db } = await api();
  const t = await login();
  await call('POST', '/api/owner/seasons', { token: t, body: { startsAt: at('2026-11-01T00:00:00'), endsAt: at('2026-12-01T00:00:00') } });
  const g = (await call('POST', '/api/guest/join', { body: { nick: 'Лис', team: 1 } })).json;
  const ins = db.prepare('INSERT INTO visits (player_id, season_id, day) VALUES (?, 1, ?)');
  ins.run(g.id, '2026-11-10'); ins.run(g.id, '2026-11-05'); ins.run(g.id, '2026-10-20');
  await call('POST', '/api/guest/stamp-request', { token: g.token, body: { picc: 'good', cmac: '1' } });
  const o = (await call('GET', '/api/owner/overview', { token: t })).json;
  assert.deepEqual([o.visitsToday, o.visitsWeek, o.activePlayers, o.pending, o.players], [1, 2, 1, 1, 1]);
  assert.equal(o.season.state, 'running');
  assert.ok(o.events.length >= 1);
});

test('сезон: список, пересечение дат — 409, пауза и «Продолжить» с записью в журнал', async () => {
  const { call, login } = await api();
  const t = await login();
  const dates = { startsAt: at('2026-11-01T00:00:00'), endsAt: at('2026-12-01T00:00:00') };
  const s = await call('POST', '/api/owner/seasons', { token: t, body: dates });
  assert.equal(s.status, 201);
  assert.equal((await call('POST', '/api/owner/seasons', { token: t, body: { startsAt: dates.startsAt + 1, endsAt: dates.endsAt + 1 } })).status, 409);
  assert.equal((await call('POST', `/api/owner/seasons/${s.json.id}/pause`, { token: t, body: { paused: true } })).status, 200);
  assert.equal((await call('GET', '/api/owner/seasons', { token: t })).json.state, 'paused');
  await call('POST', `/api/owner/seasons/${s.json.id}/pause`, { token: t, body: { paused: false } });
  assert.equal((await call('GET', '/api/owner/seasons', { token: t })).json.state, 'running');
  assert.equal((await call('POST', '/api/owner/seasons/99/pause', { token: t, body: { paused: true } })).status, 404);
  const acts = (await call('GET', '/api/owner/audit', { token: t })).json.items.map(i => i.action);
  assert.ok(acts.includes('season-pause') && acts.includes('season-resume'));
});

test('PIN бариста: ровно 6 цифр; прежний PIN короче 6 цифр считается дополненным нулями и пересохраняется при входе', async () => {
  const { openDb } = await import('../src/db/store.js');
  const { addBarista, baristaLogin, createPairingCode, pairDevice, hashPin } = await import('../src/db/auth.js');
  const { setBaristaPin } = await import('../src/db/owner.js');
  const db = openDb();
  for (const bad of ['1234', '12345', '1234567', 'abcdef', '12 456', '']) assert.throws(() => addBarista(db, { name: 'Х', pin: bad }), /bad-pin-format/, bad);
  const dev = pairDevice(db, { code: createPairingCode(db, { now: 1000 }), name: 'т', now: 1000 }).token;
  const legacy = Number(db.prepare('INSERT INTO baristas (name, pin_hash, pin_legacy) VALUES (?, ?, 1)').run('Старая', hashPin('1234')).lastInsertRowid);
  const login = (id, pin, now = 2000) => baristaLogin(db, { deviceToken: dev, baristaId: id, pin, now });
  assert.equal(login(legacy, '1234').ok, false, 'четыре цифры уже не принимаются');
  assert.equal(login(legacy, '123401').ok, false, 'чужие цифры не подходят');
  assert.equal(login(legacy, '123400').ok, true, '1234 + 00');
  assert.equal(db.prepare('SELECT pin_legacy FROM baristas WHERE id = ?').get(legacy).pin_legacy, 0, 'пересохранён как 6 цифр');
  assert.equal(login(legacy, '123400').ok, true, 'и после пересохранения тот же PIN');
  const five = Number(db.prepare('INSERT INTO baristas (name, pin_hash, pin_legacy) VALUES (?, ?, 1)').run('Пять', hashPin('12300')).lastInsertRowid);
  assert.equal(login(five, '123000').ok, true, 'PIN из пяти цифр с нулём на конце');
  const fresh = addBarista(db, { name: 'Новая', pin: '482100' });
  assert.equal(login(fresh, '4821').ok, false);
  assert.equal(setBaristaPin(db, { id: fresh, pin: '4821', ownerId: 1, now: 3000 }).reason, 'bad-pin-format');
  assert.equal(setBaristaPin(db, { id: fresh, pin: '1234567', ownerId: 1, now: 3000 }).reason, 'bad-pin-format');
});
