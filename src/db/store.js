// Хранилище на node:sqlite. Все записи подтверждения штампа — одной транзакцией.

import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { SCHEMA } from './schema.js';
import { DEFAULT_CONFIG, confirmStamp, phaseForVisits } from '../game/rules.js';
import { gameDay } from '../game/day.js';

export const REQUEST_TTL_MS = 10 * 60_000; // заявка на штамп живёт 10 минут (решение 22)

export function openDb(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  // База, созданная до причины отклонения, дополняется колонкой.
  if (!db.prepare('PRAGMA table_info(stamp_requests)').all().some(c => c.name === 'reject_reason')) {
    db.exec('ALTER TABLE stamp_requests ADD COLUMN reject_reason TEXT');
  }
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

/** Создаёт игрока; возвращает { id, token }. В базе хранится только хеш токена. */
export function createPlayer(db, { nick, now }) {
  const token = randomBytes(24).toString('base64url');
  const r = db.prepare('INSERT INTO players (nick, token_hash, created_at) VALUES (?, ?, ?)').run(nick, hashToken(token), now);
  return { id: Number(r.lastInsertRowid), token };
}

export function playerByToken(db, token) {
  return db.prepare('SELECT * FROM players WHERE token_hash = ?').get(hashToken(token)) ?? null;
}

export function setBlocked(db, playerId, blocked) {
  db.prepare('UPDATE players SET blocked = ? WHERE id = ?').run(blocked ? 1 : 0, playerId);
}

/** Полное удаление профиля, звёзд и истории (решение 5). Каскад чистит зависимые таблицы. */
export function deletePlayer(db, playerId) {
  db.prepare('DELETE FROM players WHERE id = ?').run(playerId);
}

// ── Заявки на штамп ─────────────────────────────────────────────────────

export function createStampRequest(db, { playerId, now }) {
  const pending = db.prepare("SELECT id FROM stamp_requests WHERE player_id = ? AND status = 'pending' AND expires_at > ?").get(playerId, now);
  if (pending) return { id: Number(pending.id), reused: true };
  const r = db.prepare('INSERT INTO stamp_requests (player_id, created_at, expires_at) VALUES (?, ?, ?)').run(playerId, now, now + REQUEST_TTL_MS);
  return { id: Number(r.lastInsertRowid), reused: false };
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
  return { nick: p.nick, cardStamps: p.card_stamps, seasonState: state, visits: Number(visits), stars: Number(stars), phase: phaseForVisits(Number(visits)) };
}
