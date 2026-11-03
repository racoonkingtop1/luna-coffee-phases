// Срез 5: созвездия. Выбор и смена, командный счёт на активного участника, победитель и бонус звёзд (SPEC 14.8в).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, addSeason, createPlayer, playerState } from '../src/db/store.js';
import { setTeam, teamStandings, teamsView, applyTeamBonuses, saveTeamBonus, teamBonus, saveTeamNames, teamNames, teamName } from '../src/db/teams.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';
import { closeSeason, seasonSummary, guestSeasonResult } from '../src/db/season-end.js';

const DAY = 86_400_000;
const at = (iso) => Date.parse(iso + '+05:00');
const S1 = { startsAt: at('2026-11-01T00:00:00'), endsAt: at('2026-11-30T00:00:00') }; // 29 дней, смена до 14-го дня

function setup() {
  const db = openDb();
  const sid = addSeason(db, S1);
  let n = 0;
  const player = (team = null) => {
    const { id } = createPlayer(db, { nick: 'Игрок' + String.fromCharCode(1040 + n++), now: S1.startsAt });
    if (team) setTeam(db, { playerId: id, team, now: S1.startsAt });
    return id;
  };
  // visits: сколько визитов, stars: звёзд в созвездии на момент записи
  const play = (id, team, visits, stars) => {
    for (let d = 0; d < visits; d++) db.prepare('INSERT INTO visits (player_id, season_id, day, team) VALUES (?, ?, ?, ?)').run(id, sid, `2026-11-0${d + 1}`, team);
    if (stars) db.prepare("INSERT INTO stars_log (player_id, season_id, amount, source, at, team) VALUES (?, ?, ?, 'phase', ?, ?)").run(id, sid, stars, S1.startsAt + DAY, team);
  };
  return { db, sid: Number(typeof sid === 'object' ? sid.id : sid), player, play };
}

test('выбор свободный; смена раз в сезон и до середины сезона; вне списка — отказ', () => {
  const { db, player } = setup();
  const p = player();
  const d10 = at('2026-11-10T10:00:00'), d20 = at('2026-11-20T10:00:00');
  assert.deepEqual(setTeam(db, { playerId: p, team: 9, now: d10 }), { ok: false, reason: 'bad-team' });
  assert.equal(teamsView(db, p, d10).change, 'first');
  assert.deepEqual(setTeam(db, { playerId: p, team: 1, now: d20 }), { ok: true, changed: true }, 'первый выбор свободный даже после середины');
  assert.equal(playerState(db, p, d20).team, 1);
  assert.deepEqual(setTeam(db, { playerId: p, team: 2, now: d20 }), { ok: false, reason: 'team-locked' });
  assert.equal(teamsView(db, p, d20).change, 'locked');
  const q = player(1);
  assert.deepEqual(setTeam(db, { playerId: q, team: 1, now: d10 }), { ok: true, changed: false });
  assert.deepEqual(setTeam(db, { playerId: q, team: 3, now: d10 }), { ok: true, changed: true });
  assert.deepEqual(setTeam(db, { playerId: q, team: 4, now: d10 }), { ok: false, reason: 'team-limit' });
  assert.equal(teamsView(db, q, d10).change, 'limit');
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM team_history WHERE player_id = ?').get(q).n), 2);
  const lastDay = teamsView(db, q, at('2026-11-14T23:00:00'));
  assert.deepEqual([lastDay.day, lastDay.lastDay], [14, 14]);
  assert.equal(teamsView(db, q, at('2026-11-15T01:00:00')).day, 15);
});

test('счёт на активного участника: меньшая команда с большим средним обходит большую; нет активных — 0', () => {
  const { db, sid, player, play } = setup();
  const [a1, a2, b1] = [player(1), player(1), player(2)];
  play(a1, 1, 3, 10); play(a2, 1, 1, 2);
  play(b1, 2, 2, 7);
  db.prepare("INSERT INTO stars_log (player_id, season_id, amount, source, at, team) VALUES (?, ?, 50, 'team-bonus', ?, 1)").run(a1, sid, S1.startsAt);
  const t = teamStandings(db, sid);
  assert.deepEqual(t.map(x => [x.name, x.score, x.active]), [['Лира', 7, 1], ['Орион', 6, 2], ['Лебедь', 0, 0], ['Дракон', 0, 0]], 'бонус в счёт не входит');
});

test('закрытие: побеждает лучший счёт; значок и бонус только игрокам с 3 визитами; бонус придёт в следующий сезон один раз', () => {
  const { db, sid, player, play } = setup();
  const [a, b, weak, rival, outsider] = [player(1), player(1), player(1), player(2), player()];
  play(a, 1, 4, 12); play(b, 1, 3, 6); play(weak, 1, 1, 2);
  play(rival, 2, 5, 5);
  db.prepare('UPDATE players SET blocked = 1 WHERE id = ?').run(b);
  const now = at('2026-11-30T12:00:00');
  const r = closeSeason(db, sid, { now, by: 'owner' });
  assert.equal(r.winnerTeam, 1, 'Орион: 20 / 3 ≈ 6,7 против 5');
  assert.deepEqual(db.prepare("SELECT player_id FROM badges WHERE kind = 'team'").all().map(x => Number(x.player_id)), [a], 'не заблокированные и с 3 визитами');
  assert.deepEqual(db.prepare('SELECT player_id, amount, applied_at FROM team_bonus').all().map(x => [Number(x.player_id), Number(x.amount), x.applied_at]), [[a, 5, null]]);
  assert.equal(applyTeamBonuses(db, now), 0, 'следующего сезона ещё нет');

  const sum = seasonSummary(db, sid);
  assert.deepEqual([sum.team.name, sum.team.score, sum.team.members], ['Орион', 6.7, 1]);
  const mine = guestSeasonResult(db, a, now).team;
  assert.deepEqual([mine.winner.name, mine.mine.place, mine.bonus, mine.needVisits], ['Орион', 1, 5, 0]);
  const wk = guestSeasonResult(db, weak, now).team;
  assert.deepEqual([wk.bonus, wk.needVisits], [0, 3], 'в победившем созвездии, но визитов мало');
  const out = guestSeasonResult(db, outsider, now).team;
  assert.deepEqual([out.mine, out.bonus, out.needVisits], [null, 0, 0]);

  const s2 = addSeason(db, { startsAt: at('2026-12-05T00:00:00'), endsAt: at('2026-12-30T00:00:00') });
  assert.equal(applyTeamBonuses(db, at('2026-12-01T00:00:00')), 0, 'сезон ещё не начался');
  const start = at('2026-12-05T10:00:00');
  assert.equal(applyTeamBonuses(db, start), 1);
  assert.equal(applyTeamBonuses(db, start + DAY), 0, 'второй раз не зачисляется');
  const row = db.prepare("SELECT season_id, amount, source, team FROM stars_log WHERE player_id = ? AND source = 'team-bonus'").get(a);
  assert.deepEqual([Number(row.season_id) === Number(s2.id ?? s2), Number(row.amount), row.team], [true, 5, null]);
  assert.equal(playerState(db, a, start).stars, 5);
});

test('никто не играл — победителя нет, бонусов нет; параметр бонуса 0–50', () => {
  const { db, sid, player } = setup();
  player(1);
  const r = closeSeason(db, sid, { now: at('2026-11-30T12:00:00'), by: 'owner' });
  assert.equal(r.winnerTeam, null);
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM team_bonus').get().n), 0);
  assert.equal(seasonSummary(db, sid).team, null);
  assert.equal(teamBonus(db), 5);
  assert.deepEqual(saveTeamBonus(db, 8), { from: 5, to: 8 });
  assert.equal(saveTeamBonus(db, 8), null);
  assert.throws(() => saveTeamBonus(db, 51), /bad-bonus/);
  assert.throws(() => saveTeamBonus(db, -1), /bad-bonus/);
});

test('API: создание с созвездием, смена, экран «Созвездия», список игроков и параметр бонуса у владельца', async () => {
  const db = openDb();
  addSeason(db, S1);
  const t = { now: at('2026-11-10T10:00:00') };
  createOwner(db, { login: 'boss', password: 'test-password-12345', now: t.now });
  const server = createApi({ db, now: () => t.now, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'test-pepper' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, path, token, body) => {
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: await res.json() };
    };
    assert.deepEqual([(await call('POST', '/api/guest/join', null, { nick: 'Без' })).status, (await call('POST', '/api/guest/join', null, { nick: 'Без' })).json.error], [400, 'team-required']);
    assert.equal((await call('POST', '/api/guest/join', null, { nick: 'Без', team: null })).json.error, 'team-required');
    assert.equal((await call('POST', '/api/guest/join', null, { nick: 'Лунатик', team: 7 })).json.error, 'bad-team');
    const g = (await call('POST', '/api/guest/join', null, { nick: 'Лунатик', team: 2 })).json.token;
    assert.equal((await call('GET', '/api/guest/me', g)).json.team, 2);
    const v = (await call('GET', '/api/guest/teams', g)).json;
    assert.deepEqual([v.mine, v.change, v.teams.length, v.teams.find(x => x.mine).name], [2, 'open', 4, 'Лира']);
    assert.equal((await call('PATCH', '/api/guest/profile', g, { team: 3 })).status, 200);
    const again = await call('PATCH', '/api/guest/profile', g, { team: 4 });
    assert.deepEqual([again.status, again.json.error], [409, 'team-limit']);
    assert.equal((await call('PATCH', '/api/guest/profile', g, { team: 'x' })).json.error, 'bad-team');
    assert.equal((await call('GET', '/api/guest/teams', null)).status, 401);

    const o = (await call('POST', '/api/owner/login', null, { login: 'boss', password: 'test-password-12345' })).json.token;
    assert.equal((await call('GET', '/api/owner/players', o)).json.players[0].team, 'Лебедь');
    assert.equal((await call('GET', '/api/owner/reward-options', o)).json.teamBonus, 5);
    assert.equal((await call('POST', '/api/owner/reward-options', o, { teamBonus: 51 })).json.error, 'bad-bonus');
    assert.equal((await call('POST', '/api/owner/reward-options', o, { teamBonus: 7 })).json.teamBonus, 7);
    assert.ok((await call('GET', '/api/owner/audit', o)).json.items.some(e => e.action === 'team-bonus' && e.detail === '5 → 7'));
  } finally { server.close(); }
});

test('переименование: 2–16 знаков, без повторов, пустое — по умолчанию; видно везде и в журнале', async () => {
  const db = openDb();
  assert.deepEqual(teamNames(db), ['Орион', 'Лира', 'Лебедь', 'Дракон']);
  assert.deepEqual(saveTeamNames(db, ['  Сириус ', '', 'Ёж-2', '']), [{ id: 1, from: 'Орион', to: 'Сириус' }, { id: 3, from: 'Лебедь', to: 'Ёж-2' }]);
  assert.deepEqual(teamNames(db), ['Сириус', 'Лира', 'Ёж-2', 'Дракон']);
  assert.equal(teamName(db, 3), 'Ёж-2');
  assert.deepEqual(saveTeamNames(db, ['Сириус', '', 'Ёж-2', '']), [], 'без изменений');
  for (const bad of [['А', '', '', ''], ['x'.repeat(17), '', '', ''], ['Ок!', '', '', ''], ['-Дефис', '', '', ''], ['Ок', '', ''], ['Ок', '', '', 5]]) assert.throws(() => saveTeamNames(db, bad), /bad-team-name/);
  assert.throws(() => saveTeamNames(db, ['Лира', '', '', '']), /team-name-taken/, 'совпадает с названием другого');
  assert.throws(() => saveTeamNames(db, ['Сириус', 'сириус', '', '']), /team-name-taken/, 'без учёта регистра');
  assert.deepEqual(saveTeamNames(db, ['', '', '', '']).map(c => c.to), ['Орион', 'Лебедь'], 'сброс к названиям по умолчанию');

  addSeason(db, S1);
  const t = { now: at('2026-11-10T10:00:00') };
  createOwner(db, { login: 'boss', password: 'test-password-12345', now: t.now });
  const server = createApi({ db, now: () => t.now, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'test-pepper' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, path, token, body) => {
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: await res.json() };
    };
    const o = (await call('POST', '/api/owner/login', null, { login: 'boss', password: 'test-password-12345' })).json.token;
    const g = (await call('POST', '/api/guest/join', null, { nick: 'Лунатик', team: 1 })).json.token;
    assert.equal((await call('POST', '/api/owner/reward-options', null, { teamNames: ['Сириус', '', '', ''] })).status, 401);
    const bad = await call('POST', '/api/owner/reward-options', o, { teamNames: ['А', '', '', ''] });
    assert.deepEqual([bad.status, bad.json.error], [400, 'bad-team-name']);
    const dup = await call('POST', '/api/owner/reward-options', o, { teamNames: ['Лира', '', '', ''] });
    assert.deepEqual([dup.status, dup.json.error], [409, 'team-name-taken']);
    assert.deepEqual((await call('POST', '/api/owner/reward-options', o, { teamNames: ['Сириус', '', '', 'Змей'] })).json.teamNames, ['Сириус', 'Лира', 'Лебедь', 'Змей']);
    const opts = (await call('GET', '/api/owner/reward-options', o)).json;
    assert.deepEqual([opts.teamNames[3], opts.defaultTeamNames[3]], ['Змей', 'Дракон']);
    assert.deepEqual((await call('GET', '/api/guest/team-names', null)).json.teams.map(x => x.name), ['Сириус', 'Лира', 'Лебедь', 'Змей']);
    assert.equal((await call('GET', '/api/guest/teams', g)).json.teams.find(x => x.mine).name, 'Сириус');
    assert.equal((await call('GET', '/api/owner/players', o)).json.players[0].team, 'Сириус');
    const log = (await call('GET', '/api/owner/audit', o)).json.items.filter(e => e.action === 'team-rename').map(e => e.detail);
    assert.deepEqual(log.sort(), ['Дракон → Змей', 'Орион → Сириус']);
  } finally { server.close(); }
});
