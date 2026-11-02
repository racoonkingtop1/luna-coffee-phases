// Хранилище на node:sqlite. Все записи подтверждения штампа — одной транзакцией.

import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { SCHEMA } from './schema.js';
import { DEFAULT_CONFIG, confirmStamp, phaseForVisits } from '../game/rules.js';
import { gameDay, gameDayNumber, gameDayStart } from '../game/day.js';
import { nickKey } from '../game/nick.js';

export const REQUEST_TTL_MS = 10 * 60_000; // заявка на штамп живёт 10 минут (решение 22)

export function openDb(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  // База, созданная до этих колонок, дополняется ими.
  for (const [table, column, type] of [
    ['stamp_requests', 'reject_reason', 'TEXT'], ['players', 'nick_key', 'TEXT'], ['players', 'recovery_hash', 'TEXT'],
    ['players', 'avatar', 'INTEGER NOT NULL DEFAULT 0'], ['players', 'nick_season', 'INTEGER'],
    ['players', 'show_in_posts', 'INTEGER NOT NULL DEFAULT 0'], ['players', 'hidden', 'INTEGER NOT NULL DEFAULT 0'],
    ['players', 'block_reason', 'TEXT'], ['players', 'nick_reset', 'INTEGER NOT NULL DEFAULT 0'],
  ]) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  // Уникальность ника и кода восстановления (пустые значения не мешают).
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS players_nick_key ON players(nick_key) WHERE nick_key IS NOT NULL');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS players_recovery ON players(recovery_hash) WHERE recovery_hash IS NOT NULL');
  return db;
}

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// ── Сезоны ──────────────────────────────────────────────────────────────

/** Сезоны не пересекаются: дата конца проверяется (решение 2). */
export function addSeason(db, { startsAt, endsAt }) {
  const clash = db.prepare('SELECT id FROM seasons WHERE starts_at < ? AND ends_at > ?').get(endsAt, startsAt);
  if (clash) throw new Error('season-overlap');
  return Number(db.prepare('INSERT INTO seasons (starts_at, ends_at) VALUES (?, ?)').run(startsAt, endsAt).lastInsertRowid);
}

export function setSeasonPaused(db, id, paused) {
  db.prepare('UPDATE seasons SET paused = ? WHERE id = ?').run(paused ? 1 : 0, id);
}

/**
 * Состояние сезона на момент `now`: { state, season }.
 * running — идёт; paused — ручная пауза; between — сезоны были, сейчас ни одного; none — ещё не было.
 */
export function seasonAt(db, now) {
  const cur = db.prepare('SELECT * FROM seasons WHERE starts_at <= ? AND ends_at > ?').get(now, now);
  if (cur) return { state: cur.paused ? 'paused' : 'running', season: cur };
  const any = db.prepare('SELECT 1 AS x FROM seasons WHERE starts_at <= ?').get(now);
  return { state: any ? 'between' : 'none', season: null };
}

// ── Игроки ──────────────────────────────────────────────────────────────

/**
 * Создаёт игрока; возвращает { id, token }. В базе хранится только хеш токена.
 * Ник должен быть свободен: не занят (без учёта регистра и похожих символов) и не заморожен. Иначе бросает 'nick-taken'.
 */
export function createPlayer(db, { nick, now, recoveryHash = null }) {
  const key = nickKey(nick);
  if (db.prepare('SELECT 1 AS x FROM frozen_nicks WHERE key_hash = ? AND until > ?').get(hashToken(key), now)) throw new Error('nick-taken');
  const token = randomBytes(24).toString('base64url');
  try {
    const r = db.prepare('INSERT INTO players (nick, nick_key, token_hash, created_at, recovery_hash) VALUES (?, ?, ?, ?, ?)').run(nick, key, hashToken(token), now, recoveryHash);
    return { id: Number(r.lastInsertRowid), token };
  } catch (e) {
    if (/UNIQUE/.test(String(e.message)) && /nick_key/.test(String(e.message))) throw new Error('nick-taken');
    throw e;
  }
}

/** Новый код восстановления: старый перестаёт действовать. */
export function setRecoveryHash(db, playerId, hash) {
  db.prepare('UPDATE players SET recovery_hash = ? WHERE id = ?').run(hash, playerId);
}

/**
 * Вход по коду восстановления: выдаёт новый токен (старый перестаёт действовать) и ставит новый хеш кода.
 * Возвращает { token, id } или null.
 */
export function recoverPlayer(db, { oldHash, newHash }) {
  return transaction(db, () => {
    const p = db.prepare('SELECT id FROM players WHERE recovery_hash = ?').get(oldHash);
    if (!p) return null;
    const token = randomBytes(24).toString('base64url');
    db.prepare('UPDATE players SET token_hash = ?, recovery_hash = ? WHERE id = ?').run(hashToken(token), newHash, p.id);
    return { id: Number(p.id), token };
  });
}

export function playerByToken(db, token) {
  return db.prepare('SELECT * FROM players WHERE token_hash = ?').get(hashToken(token)) ?? null;
}

export function setBlocked(db, playerId, blocked) {
  db.prepare('UPDATE players SET blocked = ? WHERE id = ?').run(blocked ? 1 : 0, playerId);
}

/** Полное удаление профиля, звёзд и истории (решение 5). Каскад чистит зависимые таблицы. */
export function deletePlayer(db, playerId, now = Date.now()) {
  transaction(db, () => {
    const p = db.prepare('SELECT nick_key FROM players WHERE id = ?').get(playerId);
    const { season } = seasonAt(db, now);
    // Ник заморожен до конца сезона; хранится отпечаток, не сам ник.
    if (p?.nick_key && season) {
      db.prepare('INSERT OR REPLACE INTO frozen_nicks (key_hash, until) VALUES (?, ?)').run(hashToken(p.nick_key), season.ends_at);
    }
    db.prepare('DELETE FROM players WHERE id = ?').run(playerId);
  });
}

// ── Заявки на штамп ─────────────────────────────────────────────────────

export function createStampRequest(db, { playerId, now }) {
  const pending = db.prepare("SELECT id FROM stamp_requests WHERE player_id = ? AND status = 'pending' AND expires_at > ?").get(playerId, now);
  if (pending) return { id: Number(pending.id), reused: true };
  const r = db.prepare('INSERT INTO stamp_requests (player_id, created_at, expires_at) VALUES (?, ?, ?)').run(playerId, now, now + REQUEST_TTL_MS);
  return { id: Number(r.lastInsertRowid), reused: false };
}

/** Гость отменяет свою ждущую заявку. { ok:false } — ждущей заявки нет. */
export function cancelRequest(db, { playerId, now }) {
  const r = db.prepare("UPDATE stamp_requests SET status = 'cancelled', decided_at = ? WHERE player_id = ? AND status = 'pending' AND expires_at > ?").run(now, playerId, now);
  return { ok: r.changes > 0 };
}

/** Заявки, ждущие бариста (для «Стойки»), с ником игрока. */
export function pendingRequests(db, now) {
  return db.prepare(`SELECT r.id, r.created_at AS createdAt, r.expires_at AS expiresAt, p.nick, p.card_stamps AS cardStamps
    FROM stamp_requests r JOIN players p ON p.id = r.player_id
    WHERE r.status = 'pending' AND r.expires_at > ? ORDER BY r.created_at`).all(now)
    .map(r => ({ id: Number(r.id), createdAt: Number(r.createdAt), expiresAt: Number(r.expiresAt), nick: r.nick, cardStamps: Number(r.cardStamps) }));
}

/** Последняя заявка игрока для экрана «Жду бариста»: ждёт / подтверждена / отклонена / истекла. */
export function latestRequest(db, playerId, now) {
  const r = db.prepare('SELECT id, status, expires_at AS expiresAt FROM stamp_requests WHERE player_id = ? ORDER BY id DESC LIMIT 1').get(playerId);
  if (!r) return null;
  const status = r.status === 'pending' && r.expiresAt <= now ? 'expired' : r.status;
  return { id: Number(r.id), status, expiresAt: Number(r.expiresAt) };
}

export const REJECT_REASONS = ['unpaid', 'wrong-guest', 'multi-profile', 'other'];

export function rejectRequest(db, { requestId, baristaId, now, reason = 'other' }) {
  const r = db.prepare("UPDATE stamp_requests SET status = 'rejected', decided_at = ?, decided_by = ?, reject_reason = ? WHERE id = ? AND status = 'pending'")
    .run(now, baristaId ?? null, reason, requestId);
  return { ok: r.changes === 1 };
}

// ── Подтверждение штампа ────────────────────────────────────────────────

/**
 * Бариста подтверждает заявку. Возвращает { ok:false, reason, waitMs? } или { ok:true, ...итог confirmStamp }.
 * Причины сверх правил игры: 'not-found', 'not-pending', 'expired'.
 */
export function confirmRequest(db, { requestId, baristaId = null, now, cfg = DEFAULT_CONFIG }) {
  return transaction(db, () => {
    const req = db.prepare('SELECT * FROM stamp_requests WHERE id = ?').get(requestId);
    if (!req) return { ok: false, reason: 'not-found' };
    if (req.status !== 'pending') return { ok: false, reason: 'not-pending' };
    if (req.expires_at <= now) {
      db.prepare("UPDATE stamp_requests SET status = 'expired' WHERE id = ?").run(requestId);
      return { ok: false, reason: 'expired' };
    }

    const player = db.prepare('SELECT * FROM players WHERE id = ?').get(req.player_id);
    const { state, season } = seasonAt(db, now);
    const days = season
      ? db.prepare('SELECT day FROM visits WHERE player_id = ? AND season_id = ? ORDER BY day').all(player.id, season.id).map(x => x.day)
      : [];

    const res = confirmStamp({
      player: { blocked: !!player.blocked, lastStampAt: player.last_stamp_at, seasonVisitDays: days, seasonVisits: days.length },
      seasonState: state,
      now,
      stampsBefore: player.card_stamps,
      cfg,
    });
    if (!res.ok) return res;

    db.prepare("UPDATE stamp_requests SET status = 'confirmed', decided_at = ?, decided_by = ? WHERE id = ?").run(now, baristaId, requestId);
    db.prepare('INSERT INTO stamps (player_id, request_id, at, barista_id) VALUES (?, ?, ?, ?)').run(player.id, requestId, now, baristaId);

    // Карта заполнена — выдаётся награда, счётчик карты начинается заново.
    const cardStamps = res.cardReady ? 0 : player.card_stamps + 1;
    db.prepare('UPDATE players SET last_stamp_at = ?, card_stamps = ? WHERE id = ?').run(now, cardStamps, player.id);
    if (res.cardReady) db.prepare("INSERT INTO rewards (player_id, kind, created_at) VALUES (?, 'card', ?)").run(player.id, now);

    if (res.visit) {
      db.prepare('INSERT INTO visits (player_id, season_id, day) VALUES (?, ?, ?)').run(player.id, season.id, gameDay(now, cfg.clock));
      for (const s of res.stars) {
        db.prepare('INSERT INTO stars_log (player_id, season_id, amount, source, phase, at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(player.id, season.id, s.amount, s.source, s.phase ?? null, now);
      }
      if (res.fullMoon) db.prepare("INSERT INTO rewards (player_id, kind, season_id, created_at) VALUES (?, 'full-moon', ?, ?)").run(player.id, season.id, now);
    }
    return res;
  });
}

// ── Чтение состояния игрока ─────────────────────────────────────────────

export function playerState(db, playerId, now) {
  const p = db.prepare('SELECT * FROM players WHERE id = ?').get(playerId);
  if (!p) return null;
  const { state, season } = seasonAt(db, now);
  const visits = season ? db.prepare('SELECT COUNT(*) AS n FROM visits WHERE player_id = ? AND season_id = ?').get(playerId, season.id).n : 0;
  const stars = season ? db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM stars_log WHERE player_id = ? AND season_id = ?').get(playerId, season.id).n : 0;
  const next = p.last_stamp_at != null ? Number(p.last_stamp_at) + DEFAULT_CONFIG.stampGapMs : null;
  return {
    nick: p.nick, cardStamps: p.card_stamps, seasonState: state, visits: Number(visits), stars: Number(stars), phase: phaseForVisits(Number(visits)),
    blocked: !!p.blocked, nickReset: !!p.nick_reset,
    avatar: Number(p.avatar), showInPosts: !!p.show_in_posts, nickLocked: p.nick_season !== null && Number(p.nick_season) === (season ? Number(season.id) : 0),
    nextStampAt: next !== null && next > now ? next : null, // когда можно поставить следующий штамп (30 минут от прошлого)
  };
}

// ── Профиль и рейтинг ───────────────────────────────────────────────────

export const AVATARS = 12;
const shownNick = (p) => (p.hidden ? `Игрок №${String(p.id).padStart(4, '0')}` : p.nick);

/**
 * Правка профиля: аватар и флажок «в постах ВК» свободно, ник — раз в сезон (вне сезона — один раз, пока не начнётся сезон).
 * Ник уже проверен (checkNick). Старый ник замораживается до конца сезона. Возвращает { ok } или { ok:false, reason }.
 */
export function updateProfile(db, { playerId, now, avatar, showInPosts, nick }) {
  return transaction(db, () => {
    const p = db.prepare('SELECT * FROM players WHERE id = ?').get(playerId);
    if (!p) return { ok: false, reason: 'unauthorized' };
    const { season } = seasonAt(db, now);
    if (nick !== undefined && nick.nick !== p.nick) {
      const slot = season ? Number(season.id) : 0;
      // После «Сбросить ник» (SPEC 14.3) смена бесплатна и «раз в сезон» не тратит.
      if (!p.nick_reset && p.nick_season !== null && Number(p.nick_season) === slot) return { ok: false, reason: 'nick-limit' };
      const frozen = db.prepare('SELECT 1 AS x FROM frozen_nicks WHERE key_hash = ? AND until > ?').get(hashToken(nick.key), now);
      if (frozen && nick.key !== p.nick_key) return { ok: false, reason: 'nick-taken' };
      try {
        db.prepare('UPDATE players SET nick = ?, nick_key = ?, nick_season = ?, nick_reset = 0, hidden = CASE WHEN nick_reset = 1 THEN 0 ELSE hidden END WHERE id = ?')
          .run(nick.nick, nick.key, p.nick_reset ? p.nick_season : slot, playerId);
      }
      catch (e) { if (/UNIQUE/.test(String(e.message))) return { ok: false, reason: 'nick-taken' }; throw e; }
      if (p.nick_key && p.nick_key !== nick.key && season) {
        db.prepare('INSERT OR REPLACE INTO frozen_nicks (key_hash, until) VALUES (?, ?)').run(hashToken(p.nick_key), season.ends_at);
      }
    }
    if (avatar !== undefined) db.prepare('UPDATE players SET avatar = ? WHERE id = ?').run(avatar, playerId);
    if (showInPosts !== undefined) db.prepare('UPDATE players SET show_in_posts = ? WHERE id = ?').run(showInPosts ? 1 : 0, playerId);
    return { ok: true };
  });
}

export function setHidden(db, playerId, hidden) {
  db.prepare('UPDATE players SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, playerId);
}

/**
 * Неделя сезона: 7 игровых дней от начала сезона, последняя короче (SPEC 3, «Сезон»).
 * Без `n` — неделя, в которой лежит `now`. Возвращает { n, of, fromDay, toDay, len, dayOfWeek, startsAt, endsAt } или null (такой недели нет).
 * Дни ручной паузы пока считаются обычными днями: промежутки пауз не хранятся.
 */
export function weekOf(season, now, n = null) {
  const first = gameDayNumber(Number(season.starts_at));
  const total = gameDayNumber(Number(season.ends_at) - 1) - first + 1;
  const of = Math.ceil(total / 7);
  const dayInSeason = gameDayNumber(now) - first + 1;
  const num = n ?? Math.floor((dayInSeason - 1) / 7) + 1;
  if (!Number.isInteger(num) || num < 1 || num > of) return null;
  const fromDay = (num - 1) * 7 + 1;
  const toDay = Math.min(num * 7, total);
  return { n: num, of, fromDay, toDay, len: toDay - fromDay + 1, dayOfWeek: Math.min(Math.max(dayInSeason - fromDay + 1, 0), toDay - fromDay + 1),
    startsAt: gameDayStart(first + fromDay - 1), endsAt: gameDayStart(first + toDay) };
}

/** Звёзды игроков за сезон или за неделю: по убыванию, при равенстве раньше набравший. Заблокированные не участвуют. */
function standings(db, seasonId, window) {
  return db.prepare(`
    SELECT p.id, p.nick, p.avatar, p.hidden, p.show_in_posts, SUM(s.amount) AS stars, MAX(s.at) AS reached
    FROM stars_log s JOIN players p ON p.id = s.player_id
    WHERE s.season_id = ? AND p.blocked = 0 AND s.at >= ? AND s.at < ?
    GROUP BY p.id HAVING SUM(s.amount) > 0
    ORDER BY stars DESC, reached ASC, p.id ASC`).all(seasonId, window?.startsAt ?? 0, window?.endsAt ?? Number.MAX_SAFE_INTEGER);
}

/**
 * Рейтинг сезона (scope 'season') или текущей недели ('week'): сумма звёзд; при равенстве выше тот, кто набрал раньше.
 * Возвращает { state, top: [{place,nick,avatar,stars,me}], me: {place,nick,avatar,stars}|null, total, week? }.
 */
export function ratingFor(db, playerId, now, topN = 20, scope = 'season') {
  const { state, season } = seasonAt(db, now);
  if (!season) return { state, top: [], me: null, total: 0 };
  const week = scope === 'week' ? weekOf(season, now) : null;
  const all = standings(db, season.id, week);
  const rows = all.map((r, i) => ({ place: i + 1, nick: shownNick(r), avatar: Number(r.avatar), stars: Number(r.stars), me: Number(r.id) === playerId }));
  return { state, top: rows.slice(0, topN), me: rows.find(r => r.me) ?? null, total: rows.length, ...(week && { week: { n: week.n, of: week.of, fromDay: week.fromDay, toDay: week.toDay, len: week.len, dayOfWeek: week.dayOfWeek } }) };
}

/**
 * «Топ недели» для поста в группе ВК (SPEC 5): только игроки с включённым «в постах», без скрытых и заблокированных.
 * Места считаются среди попавших. Возвращает { state, week, items: [{place,nick,stars}], optedIn, total, text } или { state } без сезона.
 * `weekN` — номер недели (по умолчанию текущая); нет такой недели → { state, week: null }.
 */
export function weekPost(db, now, { weekN = null, limit = 10 } = {}) {
  const { state, season } = seasonAt(db, now);
  if (!season) return { state, week: null, items: [], optedIn: 0, total: 0, text: '' };
  const week = weekOf(season, now, weekN);
  if (!week) return { state, week: null, items: [], optedIn: 0, total: 0, text: '' };
  const eligible = standings(db, season.id, week).filter(r => r.show_in_posts && !r.hidden);
  const items = eligible.slice(0, limit).map((r, i) => ({ place: i + 1, nick: r.nick, stars: Number(r.stars) }));
  const optedIn = Number(db.prepare('SELECT COUNT(*) AS n FROM players WHERE show_in_posts = 1 AND hidden = 0 AND blocked = 0').get().n);
  const total = Number(db.prepare('SELECT COUNT(*) AS n FROM players WHERE blocked = 0').get().n);
  const text = items.length
    ? ['Топ недели · Луна Кофе', `Неделя ${week.n} из ${week.of} (игровые дни ${week.fromDay}–${week.toDay})`, '', ...items.map(x => `${x.place}. ${x.nick} ★ ${x.stars}`)].join('\n')
    : '';
  return { state, week: { n: week.n, of: week.of, fromDay: week.fromDay, toDay: week.toDay }, items, optedIn, total, text };
}
