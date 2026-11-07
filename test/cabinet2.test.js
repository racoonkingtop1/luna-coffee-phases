// Кабинет, срез 2: параметры игры, журнал штампов, интервал и пауза сезона (SPEC 14.4, 14.8).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';

const MIN = 60_000;
const DAY = 86_400_000;
const OWNER_PASSWORD = 'test-password-12345'; // только для тестов
const at = (iso) => Date.parse(iso + '+05:00');
const servers = [];
after(() => servers.forEach(s => s.close()));

async function start() {
  const clock = { t: at('2026-11-10T10:00:00') };
  const db = openDb();
  const server = createApi({ db, now: () => clock.t, verifyTag: () => ({ ok: true, uid: 'UID1', counter: ++start.n }), pepper: 'test-pepper' });
  start.n = 0;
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
  const setup = async () => {
    const season = (await call('POST', '/api/owner/seasons', { owner: true, body: { startsAt: at('2026-11-01T00:00:00'), endsAt: at('2026-12-01T00:00:00'), gapAfterDays: 3 } })).json.id;
    const b = (await call('POST', '/api/owner/baristas', { owner: true, body: { name: 'Аня', pin: '482100' } })).json.id;
    const code = (await call('POST', '/api/owner/pairing-code', { owner: true })).json.code;
    const device = (await call('POST', '/api/stand/pair', { body: { code, name: 'Планшет' } })).json.token;
    const stand = (await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '482100' } })).json.token;
    const guest = (await call('POST', '/api/guest/join', { body: { nick: 'Звёздочка', team: 1 } })).json.token;
    // сессия «Стойки» живёт 12 часов: после больших прыжков часов бариста входит заново
    const relogin = async () => (await call('POST', '/api/stand/login', { token: device, body: { baristaId: b, pin: '482100' } })).json.token;
    return { season, stand, guest, relogin };
  };
  const ask = async (guest) => (await call('POST', '/api/guest/stamp-request', { token: guest, body: { picc: 'good' } })).json.requestId;
  return { call, clock, db, setup, ask };
}

test('параметры: по умолчанию K=15, 04:00, +5; неверные значения отклоняются', async () => {
  const { call } = await start();
  const p = (await call('GET', '/api/owner/params', { owner: true })).json;
  assert.deepEqual([p.k, p.shiftHour, p.offsetMin, p.pending, p.tagEnabled], [15, 4, 300, null, true]);
  const bad = (body) => call('POST', '/api/owner/params', { owner: true, body });
  assert.equal((await bad({ k: 201, shiftHour: 4, offsetMin: 300 })).json.error, 'bad-k');
  assert.equal((await bad({ k: 5.5, shiftHour: 4, offsetMin: 300 })).json.error, 'bad-k');
  assert.equal((await bad({ k: 5, shiftHour: 7, offsetMin: 300 })).json.error, 'bad-hour');
  assert.equal((await bad({ k: 5, shiftHour: 4, offsetMin: 7 })).json.error, 'bad-zone');
  assert.equal((await call('GET', '/api/owner/params', { owner: true })).json.k, 15);
  assert.equal((await call('GET', '/api/owner/params')).status, 401);
  assert.equal((await call('POST', '/api/owner/params', { body: { k: 5, shiftHour: 4, offsetMin: 300 } })).status, 401);
});

test('K действует сразу и пишется в журнал действий', async () => {
  const { call } = await start();
  const r = await call('POST', '/api/owner/params', { owner: true, body: { k: 5, shiftHour: 4, offsetMin: 300 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.k, 5);
  const log = (await call('GET', '/api/owner/audit', { owner: true })).json.items;
  assert.ok(log.some(e => e.action === 'param-k' && e.detail === '15 → 5'));
});

test('час смены дня: вступает с ближайшей границы дня, визит дня не двоится, повторная правка заменяет прежнюю', async () => {
  const { call, clock, setup, ask } = await start();
  const { stand: stand0, guest, relogin } = await setup();
  let stand = stand0;
  const first = await call('POST', `/api/stand/requests/${await ask(guest)}/confirm`, { token: stand });
  assert.equal(first.json.visit, true); // 10 ноября, игровой день 10 ноября

  const set = await call('POST', '/api/owner/params', { owner: true, body: { k: 15, shiftHour: 6, offsetMin: 300 } });
  assert.equal(set.json.shiftHour, 4);
  assert.equal(set.json.pending.shiftHour, 6);
  assert.equal(set.json.pending.from, at('2026-11-11T04:00:00'));
  assert.equal((await call('GET', '/api/guest/me', { token: guest })).json.dayShiftHour, 4);

  // повторная правка заменяет ожидающую; возврат к действующим значениям отменяет смену
  const again = await call('POST', '/api/owner/params', { owner: true, body: { k: 15, shiftHour: 5, offsetMin: 300 } });
  assert.equal(again.json.pending.shiftHour, 5);
  const back = await call('POST', '/api/owner/params', { owner: true, body: { k: 15, shiftHour: 4, offsetMin: 300 } });
  assert.equal(back.json.pending, null);
  await call('POST', '/api/owner/params', { owner: true, body: { k: 15, shiftHour: 6, offsetMin: 300 } });

  // 11 ноября 05:00: смена уже действует, но до 06:00 это ещё игровой день 10 ноября — визита нет, штамп есть
  clock.t = at('2026-11-11T05:00:00');
  stand = await relogin();
  assert.equal((await call('GET', '/api/guest/me', { token: guest })).json.dayShiftHour, 6);
  assert.equal((await call('GET', '/api/owner/params', { owner: true })).json.pending, null);
  const second = await call('POST', `/api/stand/requests/${await ask(guest)}/confirm`, { token: stand });
  assert.deepEqual([second.json.ok, second.json.visit], [true, false]);
  const me = (await call('GET', '/api/guest/me', { token: guest })).json;
  assert.deepEqual([me.cardStamps, me.visits], [2, 1]);

  // после 06:00 — новый день, визит засчитан
  clock.t = at('2026-11-11T06:30:00');
  const third = await call('POST', `/api/stand/requests/${await ask(guest)}/confirm`, { token: stand });
  assert.equal(third.json.visit, true);
});

test('часовой пояс: смена в границу дня по прежнему поясу', async () => {
  const { call } = await start();
  const r = await call('POST', '/api/owner/params', { owner: true, body: { k: 15, shiftHour: 4, offsetMin: 180 } });
  assert.equal(r.json.offsetMin, 300);
  assert.deepEqual([r.json.pending.offsetMin, r.json.pending.from], [180, at('2026-11-11T04:00:00')]);
});

test('журнал штампов: подтверждения и отклонения, фильтры, период, поиск, бариста', async () => {
  const { call, clock, setup, ask } = await start();
  const { stand, guest } = await setup();
  const ok = await ask(guest);
  await call('POST', `/api/stand/requests/${ok}/confirm`, { token: stand });
  clock.t += 31 * MIN;
  const no = await ask(guest);
  await call('POST', `/api/stand/requests/${no}/reject`, { token: stand, body: { reason: 'unpaid' } });

  const all = (await call('GET', '/api/owner/stamp-log', { owner: true })).json;
  assert.equal(all.total, 2);
  assert.deepEqual(all.items.map(i => [i.kind, i.nick, i.barista, i.reason, i.visit]), [['rejected', 'Звёздочка', 'Аня', 'unpaid', null], ['confirmed', 'Звёздочка', 'Аня', null, true]]);
  assert.deepEqual([all.confirmed, all.byBarista], [1, [{ name: 'Аня', count: 1 }]]);

  const only = (await call('GET', '/api/owner/stamp-log?kinds=rejected', { owner: true })).json;
  assert.deepEqual(only.items.map(i => i.kind), ['rejected']);
  assert.equal((await call('GET', '/api/owner/stamp-log?q=звёз', { owner: true })).json.total, 2);
  assert.equal((await call('GET', '/api/owner/stamp-log?q=Орион', { owner: true })).json.total, 0);
  assert.equal((await call('GET', '/api/owner/stamp-log?limit=1&offset=1', { owner: true })).json.items.length, 1);

  assert.equal((await call('GET', '/api/owner/stamp-log?period=yesterday', { owner: true })).json.total, 0);
  clock.t += DAY;
  assert.equal((await call('GET', '/api/owner/stamp-log?period=today', { owner: true })).json.total, 0);
  assert.equal((await call('GET', '/api/owner/stamp-log?period=yesterday', { owner: true })).json.total, 2);
  assert.equal((await call('GET', '/api/owner/stamp-log?period=week', { owner: true })).json.total, 2);

  assert.equal((await call('GET', '/api/owner/stamp-log?period=month', { owner: true })).status, 400);
  assert.equal((await call('GET', '/api/owner/stamp-log?kinds=x', { owner: true })).status, 400);
  assert.equal((await call('GET', '/api/owner/stamp-log')).status, 401);
});

test('сезоны: интервал после сезона, правка не начатого, идущий не правится', async () => {
  const { call, setup } = await start();
  const { season } = await setup(); // 1 ноя — 1 дек, интервал 3 дня
  const add = (startsAt, endsAt, gapAfterDays) => call('POST', '/api/owner/seasons', { owner: true, body: { startsAt, endsAt, gapAfterDays } });
  assert.equal((await add(at('2026-12-03T00:00:00'), at('2026-12-31T00:00:00'), 0)).json.error, 'season-gap'); // раньше конца + интервала
  assert.equal((await add(at('2026-11-20T00:00:00'), at('2026-12-31T00:00:00'), 0)).json.error, 'season-overlap');
  assert.equal((await add(at('2026-12-05T00:00:00'), at('2026-12-31T00:00:00'), 61)).json.error, 'bad-gap');
  const next = await add(at('2026-12-04T00:00:00'), at('2026-12-31T00:00:00'), 2);
  assert.equal(next.status, 201);

  const edit = (id, startsAt, endsAt, gapAfterDays) => call('POST', `/api/owner/seasons/${id}`, { owner: true, body: { startsAt, endsAt, gapAfterDays } });
  assert.equal((await edit(next.json.id, at('2026-12-06T00:00:00'), at('2027-01-10T00:00:00'), 4)).status, 200);
  const list = (await call('GET', '/api/owner/seasons', { owner: true })).json.seasons;
  const n = list.find(s => s.id === next.json.id);
  assert.deepEqual([n.startsAt, n.endsAt, n.gapAfterDays], [at('2026-12-06T00:00:00'), at('2027-01-10T00:00:00'), 4]);
  assert.equal((await edit(next.json.id, at('2026-12-02T00:00:00'), at('2027-01-10T00:00:00'), 4)).json.error, 'season-gap');
  assert.equal((await edit(season, at('2026-11-01T00:00:00'), at('2026-12-02T00:00:00'), 0)).json.error, 'season-started');
  assert.equal((await edit(999, at('2030-01-01T00:00:00'), at('2030-02-01T00:00:00'), 0)).status, 404);
});

test('пауза: целые сутки сдвигают конец и следующие сезоны; промежуток хранится', async () => {
  const { call, clock, db, setup } = await start();
  const { season } = await setup(); // 1 ноя — 1 дек, интервал 3 дня
  const next = (await call('POST', '/api/owner/seasons', { owner: true, body: { startsAt: at('2026-12-04T00:00:00'), endsAt: at('2026-12-31T00:00:00'), gapAfterDays: 0 } })).json.id;

  assert.equal((await call('POST', `/api/owner/seasons/${season}/pause`, { owner: true, body: { paused: true } })).status, 200);
  clock.t += 47 * MIN * 60; // 47 часов: начатые сутки считаются, то есть 2 суток
  const res = await call('POST', `/api/owner/seasons/${season}/pause`, { owner: true, body: { paused: false } });
  assert.deepEqual([res.status, res.json.shiftDays], [200, 2]);

  const list = (await call('GET', '/api/owner/seasons', { owner: true })).json.seasons;
  const a = list.find(s => s.id === season), b = list.find(s => s.id === next);
  assert.equal(a.endsAt, at('2026-12-03T00:00:00'));
  assert.deepEqual([b.startsAt, b.endsAt], [at('2026-12-06T00:00:00'), at('2027-01-02T00:00:00')]);
  assert.equal(a.pausedDays, 2);
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM season_pauses WHERE season_id = ? AND to_at IS NOT NULL').get(season).n), 1);

  // снятие без паузы ничего не двигает
  const none = await call('POST', `/api/owner/seasons/${season}/pause`, { owner: true, body: { paused: false } });
  assert.equal(none.json.shiftDays, 0);
  assert.equal((await call('GET', '/api/owner/seasons', { owner: true })).json.seasons.find(s => s.id === season).endsAt, at('2026-12-03T00:00:00'));
});

test('сезон на паузе остаётся текущим после даты конца, штампы не ставятся', async () => {
  const { call, clock, setup, ask } = await start();
  const { season, guest } = await setup();
  await call('POST', `/api/owner/seasons/${season}/pause`, { owner: true, body: { paused: true } });
  clock.t = at('2026-12-02T10:00:00'); // дата конца (1 дек) уже прошла
  assert.equal((await call('GET', '/api/guest/me', { token: guest })).json.seasonState, 'paused');
  assert.equal((await call('GET', '/api/owner/seasons', { owner: true })).json.state, 'paused');
  void ask;
  const r = await call('POST', '/api/owner/seasons/' + season + '/pause', { owner: true, body: { paused: false } });
  assert.equal(r.json.shiftDays, 22);
  assert.equal((await call('GET', '/api/guest/me', { token: guest })).json.seasonState, 'running');
});
