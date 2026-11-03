import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  openDb, addSeason, setSeasonPaused, seasonAt, createPlayer, playerByToken, setBlocked, deletePlayer,
  createStampRequest, pendingRequests, rejectRequest, confirmRequest, playerState, REQUEST_TTL_MS,
} from '../src/db/store.js';

const MIN = 60_000;
const at = (iso) => Date.parse(iso + '+05:00');

function setup() {
  const db = openDb();
  const season = addSeason(db, { startsAt: at('2026-11-01T00:00:00'), endsAt: at('2026-12-01T00:00:00') });
  const player = createPlayer(db, { nick: 'Луна', now: at('2026-11-01T09:00:00') });
  return { db, season, player };
}
const stamp = (db, playerId, now) => {
  const { id } = createStampRequest(db, { playerId, now });
  return confirmRequest(db, { requestId: id, baristaId: 1, now });
};

test('токен хранится хешем и находит игрока', () => {
  const { db, player } = setup();
  assert.equal(playerByToken(db, player.token).id, player.id);
  assert.equal(playerByToken(db, 'чужой'), null);
  const raw = db.prepare('SELECT token_hash FROM players').get().token_hash;
  assert.notEqual(raw, player.token);
});

test('сезоны не пересекаются; состояние сезона по времени и паузе', () => {
  const { db, season } = setup();
  assert.throws(() => addSeason(db, { startsAt: at('2026-11-20T00:00:00'), endsAt: at('2026-12-20T00:00:00') }), /season-overlap/);
  assert.equal(seasonAt(db, at('2026-10-31T10:00:00')).state, 'none');
  assert.equal(seasonAt(db, at('2026-11-10T10:00:00')).state, 'running');
  assert.equal(seasonAt(db, at('2026-12-05T10:00:00')).state, 'between');
  setSeasonPaused(db, season, true);
  assert.equal(seasonAt(db, at('2026-11-10T10:00:00')).state, 'paused');
});

test('подтверждение: штамп, визит, звезда, состояние игрока', () => {
  const { db, player } = setup();
  const r = stamp(db, player.id, at('2026-11-10T10:00:00'));
  assert.equal(r.ok, true);
  assert.deepEqual(playerState(db, player.id, at('2026-11-10T10:01:00')), { nick: 'Луна', avatar: 0, showInPosts: false, nickLocked: false, blocked: false, nickReset: false, team: null, cardStamps: 1, seasonState: 'running', visits: 1, stars: 1, phase: 1, nextStampAt: at('2026-11-10T10:30:00') });
});

test('второй штамп того же дня — без визита; раньше 30 минут — отказ', () => {
  const { db, player } = setup();
  stamp(db, player.id, at('2026-11-10T10:00:00'));
  const early = stamp(db, player.id, at('2026-11-10T10:20:00'));
  assert.deepEqual([early.ok, early.reason], [false, 'too-soon']);
  const ok = stamp(db, player.id, at('2026-11-10T10:30:00'));
  assert.equal(ok.visit, false);
  const s = playerState(db, player.id, at('2026-11-10T11:00:00'));
  assert.deepEqual([s.cardStamps, s.visits, s.stars], [2, 1, 1]);
});

test('отказ не меняет данные: заявка остаётся ждать, штампа нет', () => {
  const { db, player } = setup();
  stamp(db, player.id, at('2026-11-10T10:00:00'));
  stamp(db, player.id, at('2026-11-10T10:10:00'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stamps').get().n, 1);
  assert.equal(db.prepare("SELECT status FROM stamp_requests WHERE id = 2").get().status, 'pending');
});

test('заявка живёт 10 минут; повторное касание не плодит заявки', () => {
  const { db, player } = setup();
  const now = at('2026-11-10T10:00:00');
  const a = createStampRequest(db, { playerId: player.id, now });
  const b = createStampRequest(db, { playerId: player.id, now: now + MIN });
  assert.equal(b.reused, true);
  assert.equal(b.id, a.id);
  assert.equal(pendingRequests(db, now + MIN).length, 1);
  const late = confirmRequest(db, { requestId: a.id, now: now + REQUEST_TTL_MS });
  assert.deepEqual([late.ok, late.reason], [false, 'expired']);
  assert.equal(confirmRequest(db, { requestId: a.id, now: now + REQUEST_TTL_MS }).reason, 'not-pending');
  assert.equal(confirmRequest(db, { requestId: 999, now }).reason, 'not-found');
});

test('отклонённую заявку подтвердить нельзя', () => {
  const { db, player } = setup();
  const now = at('2026-11-10T10:00:00');
  const { id } = createStampRequest(db, { playerId: player.id, now });
  assert.equal(rejectRequest(db, { requestId: id, baristaId: 1, now }).ok, true);
  assert.equal(confirmRequest(db, { requestId: id, now }).reason, 'not-pending');
});

test('блок и пауза сезона не дают штамп', () => {
  const { db, season, player } = setup();
  setBlocked(db, player.id, true);
  assert.equal(stamp(db, player.id, at('2026-11-10T10:00:00')).reason, 'blocked');
  setBlocked(db, player.id, false);
  setSeasonPaused(db, season, true);
  assert.equal(stamp(db, player.id, at('2026-11-10T11:00:00')).reason, 'season-paused');
});

test('восьмой штамп выдаёт награду за карту и обнуляет карту', () => {
  const { db, player } = setup();
  let r;
  for (let i = 0; i < 8; i++) r = stamp(db, player.id, at('2026-11-10T10:00:00') + i * 31 * MIN);
  assert.equal(r.cardReady, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rewards WHERE kind = 'card'").get().n, 1);
  assert.equal(playerState(db, player.id, at('2026-11-11T00:00:00')).cardStamps, 0);
});

test('22 визита: фазы дают 36 звёзд, награда полнолуния', () => {
  const { db, player } = setup();
  const day = (d) => at('2026-11-01T10:00:00') + d * 86_400_000;
  for (let d = 0; d < 22; d++) stamp(db, player.id, day(d));
  const s = playerState(db, player.id, day(22));
  assert.deepEqual([s.visits, s.stars], [22, 36]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rewards WHERE kind = 'full-moon'").get().n, 1);
});

test('между сезонами штамп ставится без визита; штампы переходят в новый сезон', () => {
  const { db, player } = setup();
  stamp(db, player.id, at('2026-11-10T10:00:00'));
  const r = stamp(db, player.id, at('2026-12-05T10:00:00'));
  assert.deepEqual([r.ok, r.visit], [true, false]);
  addSeason(db, { startsAt: at('2026-12-10T00:00:00'), endsAt: at('2027-01-10T00:00:00') });
  const s = playerState(db, player.id, at('2026-12-11T10:00:00'));
  assert.deepEqual([s.cardStamps, s.visits, s.stars], [2, 0, 0]);
});

test('удаление профиля стирает всё о нём', () => {
  const { db, player } = setup();
  stamp(db, player.id, at('2026-11-10T10:00:00'));
  deletePlayer(db, player.id);
  for (const t of ['players', 'stamp_requests', 'stamps', 'visits', 'stars_log', 'rewards']) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, t);
  }
});
