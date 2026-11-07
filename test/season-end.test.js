// Срез 4: завершение сезона. Победители рейтинга, значки, награда за место, итоги (SPEC 14.8б).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';

const MIN = 60_000;
const DAY = 86_400_000;
const OWNER_PASSWORD = 'test-password-12345'; // только для тестов
const at = (iso) => Date.parse(iso + '+05:00');
const SEASON_START = at('2026-11-01T00:00:00'), SEASON_END = at('2026-11-20T00:00:00');
const servers = [];
after(() => servers.forEach(s => s.close()));

async function start({ winners, seasonStart = SEASON_START } = {}) {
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
    if (!session || clock.t < session.at || clock.t - session.at > 4 * MIN) {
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
  if (winners) await call('POST', '/api/owner/reward-options', { owner: true, body: { winners } });
  const sid = (await call('POST', '/api/owner/seasons', { owner: true, body: { startsAt: seasonStart, endsAt: SEASON_END } })).json.id;
  const guest = async (nick, stars = 0, reachedAt = clock.t - DAY) => {
    const token = (await call('POST', '/api/guest/join', { body: { nick, team: 1 } })).json.token;
    const id = Number(db.prepare('SELECT id FROM players WHERE nick = ?').get(nick).id);
    if (stars) db.prepare("INSERT INTO stars_log (player_id, season_id, amount, source, at) VALUES (?, ?, ?, 'phase', ?)").run(id, sid, stars, reachedAt);
    return { token, id };
  };
  const close = (word = 'ЗАВЕРШИТЬ') => call('POST', `/api/owner/seasons/${sid}/close`, { owner: true, body: { word } });
  const result = (g) => call('GET', '/api/guest/season-result', { token: g.token });
  return { call, clock, db, guest, close, result, sid };
}

test('досрочное завершение: победители, значки, награды за место; слово обязательно; второй раз ничего не создаёт', async () => {
  const { call, guest, close, result, db, sid, clock } = await start({ winners: 2 });
  const top = await guest('Первая', 10);
  const tieLate = await guest('Третья', 8, clock.t - MIN);
  const tieEarly = await guest('Вторая', 8, clock.t - DAY);
  const blocked = await guest('Заблокир', 99);
  const none = await guest('БезЗвёзд');
  db.prepare('UPDATE players SET blocked = 1 WHERE id = ?').run(blocked.id);
  assert.equal((await call('POST', `/api/owner/seasons/${sid}/close`, { body: { word: 'ЗАВЕРШИТЬ' } })).status, 401);
  const bad = await close('завершить');
  assert.deepEqual([bad.status, bad.json.error], [400, 'bad-word']);
  assert.equal((await call('GET', '/api/guest/season-result', { token: top.token })).json.season, null, 'пока не закрыт, итога нет');

  const ok = await close();
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const s = ok.json.summary;
  assert.deepEqual(s.winners.map(w => [w.place, w.nick, w.stars]), [[1, 'Первая', 10], [2, 'Вторая', 8]], 'при равенстве выше тот, кто набрал раньше; блокированный не участвует');
  assert.deepEqual([s.players, s.badges, s.placeRewards, s.closedBy], [3, 2, 2, 'owner']);
  assert.match(s.winners[0].code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
  const r = db.prepare("SELECT status, text, expires_at, created_at FROM rewards WHERE kind = 'place' ORDER BY id").all();
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].status, r[0].text], ['waiting', 'Любой напиток']);
  assert.equal(Number(r[0].expires_at) - Number(r[0].created_at), 30 * DAY);
  assert.equal(Number(db.prepare('SELECT ends_at FROM seasons WHERE id = ?').get(sid).ends_at), clock.t, 'конец сезона — момент закрытия');

  const again = await close();
  assert.deepEqual([again.status, again.json.error], [409, 'already-closed']);
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM badges').get().n), 2);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM rewards WHERE kind = 'place'").get().n), 2);

  const mine = (await result(top)).json;
  assert.deepEqual([mine.me.place, mine.me.stars, mine.total], [1, 10, 3]);
  assert.equal(mine.reward.text, 'Любой напиток');
  assert.deepEqual(mine.badges.map(b => [b.kind, b.place]), [['winner', 1]]);
  assert.deepEqual(mine.hall.map(h => [h.seasonId, h.place]), [[sid, 1]]);
  const third = (await result(tieLate)).json;
  assert.equal(third.me.place, 3);
  assert.equal(third.reward, null);
  assert.deepEqual(third.badges, []);
  assert.deepEqual(third.winners.map(w => w.nick), ['Первая', 'Вторая']);
  assert.equal((await result(none)).json.me, null, 'без звёзд места нет');
  assert.equal((await result(tieEarly)).json.reward.text, 'Любой напиток');
});

test('сезон закрывается сам по дате при первом обращении; награда считает 30 дней от этого момента; в журнале «по дате»', async () => {
  const { call, guest, clock, db, sid } = await start();
  const g = await guest('Лунатик', 5);
  const after = SEASON_END + 3 * DAY;
  clock.t = after;
  const me = await call('GET', '/api/guest/me', { token: g.token });
  assert.equal(me.status, 200);
  const s = db.prepare('SELECT closed_at, closed_by FROM seasons WHERE id = ?').get(sid);
  assert.deepEqual([Number(s.closed_at), s.closed_by], [after, 'date']);
  const w = db.prepare("SELECT created_at, expires_at FROM rewards WHERE kind = 'place'").get();
  assert.equal(Number(w.created_at), after);
  assert.equal(Number(w.expires_at), after + 30 * DAY);
  const log = (await call('GET', '/api/owner/audit', { owner: true })).json.items;
  assert.ok(log.some(e => e.action === 'season-close' && e.detail === 'по дате'));
  const sum = await call('GET', `/api/owner/seasons/${sid}/summary`, { owner: true });
  assert.equal(sum.json.winners[0].nick, 'Лунатик');
  await call('GET', '/api/guest/me', { token: g.token });
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM rewards WHERE kind = 'place'").get().n), 1, 'повторные обращения ничего не создают');
});

test('сезон без звёзд закрывается без победителей; сезон на паузе по дате не закрывается; досрочно — закрывается и снимает паузу', async () => {
  const a = await start();
  await a.guest('Пустой');
  a.clock.t = SEASON_END + DAY;
  const ok = await a.call('GET', `/api/owner/seasons/${a.sid}/summary`, { owner: true });
  assert.deepEqual([ok.status, ok.json.winners.length, ok.json.players, ok.json.badges], [200, 0, 0, 0]);
  assert.equal((await a.result({ token: (await a.call('POST', '/api/guest/join', { body: { nick: 'Другой', team: 1 } })).json.token })).json.me, null);

  const b = await start();
  const g = await b.guest('Пауза', 3);
  assert.equal((await b.call('POST', `/api/owner/seasons/${b.sid}/pause`, { owner: true, body: { paused: true } })).status, 200);
  b.clock.t = SEASON_END + DAY;
  await b.call('GET', '/api/guest/me', { token: g.token });
  assert.equal(b.db.prepare('SELECT closed_at FROM seasons WHERE id = ?').get(b.sid).closed_at, null, 'на паузе по дате не закрывается');
  assert.equal((await b.call('GET', `/api/owner/seasons/${b.sid}/summary`, { owner: true })).json.error, 'not-closed');
  const forced = await b.close();
  assert.equal(forced.status, 200);
  const row = b.db.prepare('SELECT paused, closed_by FROM seasons WHERE id = ?').get(b.sid);
  assert.deepEqual([Number(row.paused), row.closed_by], [0, 'owner']);
  assert.equal(b.db.prepare('SELECT to_at FROM season_pauses WHERE season_id = ?').get(b.sid).to_at !== null, true);
});

test('не начатый сезон закрыть нельзя; несуществующий — 404', async () => {
  const { close, call, clock } = await start({ seasonStart: at('2026-11-15T00:00:00') });
  const r = await close();
  assert.deepEqual([r.status, r.json.error], [409, 'not-running']);
  const nf = await call('POST', '/api/owner/seasons/999/close', { owner: true, body: { word: 'ЗАВЕРШИТЬ' } });
  assert.deepEqual([nf.status, nf.json.error], [404, 'not-found']);
  assert.ok(clock.t > 0);
});

test('победитель со скрытым ником показан как «Игрок №», блокированный победитель после закрытия в списке гостя не виден', async () => {
  const { guest, close, result, db } = await start();
  const h = await guest('Тайный', 9);
  const o = await guest('Открытый', 5);
  db.prepare('UPDATE players SET hidden = 1 WHERE id = ?').run(h.id);
  await close();
  const seen = (await result(o)).json;
  assert.equal(seen.winners[0].nick, `Игрок №${String(h.id).padStart(4, '0')}`);
  db.prepare('UPDATE players SET blocked = 1 WHERE id = ?').run(h.id);
  const later = (await result(o)).json;
  assert.deepEqual(later.winners, [], 'блокированный победитель скрыт у гостей');
  assert.equal(later.me.place, 1, 'место пересчитано без блокированных');
});

test('выбор награды за место и числа победителей: сохраняется, сезон запоминает число при создании', async () => {
  const { call, guest, close, db } = await start();
  const bad = await call('POST', '/api/owner/reward-options', { owner: true, body: { winners: 4 } });
  assert.deepEqual([bad.status, bad.json.error], [400, 'bad-winners']);
  const ok = await call('POST', '/api/owner/reward-options', { owner: true, body: { place: 2, winners: 3 } });
  assert.deepEqual([ok.json.choices.place, ok.json.winners], [2, 3]);
  const g = await guest('Победитель', 4);
  const s = await call('GET', '/api/owner/seasons', { owner: true });
  assert.equal(s.json.seasons[0].winnersCount, 1, 'сезон, созданный до правки, хранит прежнее число');
  await close();
  assert.equal(db.prepare("SELECT text FROM rewards WHERE kind = 'place' AND player_id = ?").get(g.id).text, 'Два напитка');
  const log = (await call('GET', '/api/owner/audit', { owner: true })).json.items;
  assert.ok(log.some(e => e.action === 'winners-count' && e.detail === '1 → 3'));
  assert.ok(log.some(e => e.action === 'season-close' && e.detail === 'досрочно'));
  const list = (await call('GET', '/api/owner/seasons', { owner: true })).json.seasons[0];
  assert.deepEqual([list.closedBy, list.winner.nick, Number(list.winner.stars)], ['owner', 'Победитель', 4]);
});

test('значок полнолуния: приз и значок появляются на 22-м визите, значок один раз на игрока', async () => {
  const { call, clock, db, guest, sid } = await start();
  const g = await guest('Полная');
  for (let i = 1; i <= 21; i++) db.prepare('INSERT INTO visits (player_id, season_id, day) VALUES (?, ?, ?)').run(g.id, sid, `2026-10-${String(i).padStart(2, '0')}`);
  const b = (await call('POST', '/api/owner/baristas', { owner: true, body: { name: 'Аня', pin: '482100' } })).json.id;
  const code = (await call('POST', '/api/owner/pairing-code', { owner: true })).json.code;
  const device = (await call('POST', '/api/stand/pair', { body: { code, name: 'Планшет' } })).json.token;
  const stand = (await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '482100' } })).json.token;
  const rid = (await call('POST', '/api/guest/stamp-request', { token: g.token, body: { picc: 'good' } })).json.requestId;
  const r = await call('POST', `/api/stand/requests/${rid}/confirm`, { token: stand });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM rewards WHERE kind = 'full-moon'").get().n), 1);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM badges WHERE kind = 'full-moon' AND player_id = ?").get(g.id).n), 1);
  // повторное добавление значка (как в следующем сезоне) отсекается индексом
  db.prepare("INSERT OR IGNORE INTO badges (player_id, kind, season_id, at) VALUES (?, 'full-moon', 99, ?)").run(g.id, clock.t);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM badges WHERE kind = 'full-moon' AND player_id = ?").get(g.id).n), 1);
  const mine = (await call('GET', '/api/guest/season-result', { token: g.token })).json;
  assert.deepEqual(mine.badges.map(x => x.kind), ['full-moon']);
});

test('удаление профиля стирает значки', async () => {
  const { call, guest, close, db } = await start();
  const g = await guest('Уходит', 7);
  await close();
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM badges WHERE player_id = ?').get(g.id).n), 1);
  await call('DELETE', '/api/guest/me', { token: g.token });
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM badges').get().n), 0);
});
