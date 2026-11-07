// Награды-талоны (SPEC 4, 14.8а): награда появляется сама, живёт 30 дней, выдаётся по коду на «Стойке».
// Состояния: waiting (ждёт) → issued (выдана) | cancelled (отменена владельцем) | expired (срок вышел).

import { randomInt } from 'node:crypto';
import { transaction } from './tx.js';
import { getSetting, setSetting, kLimit, clockAt } from './params.js';
import { gameDayNumber, gameDayStart } from '../game/day.js';
import { nickKey } from '../game/nick.js';
import { checkPick, applyUsage, usageFor, attentionCount } from './reward-usage.js';

export const REWARD_TTL_MS = 30 * 86_400_000;
export const KINDS = ['card', 'full-moon', 'place'];
export const KIND_NAMES = { card: 'Карта штампов', 'full-moon': 'Полнолуние', place: 'Место в рейтинге' };
/** Готовый список вариантов (решено 2026-11-03: владелец выбирает из списка, текст свободно не вводится). */
export const REWARD_OPTIONS = ['Любой напиток', 'Любой напиток и десерт', 'Два напитка', 'Десерт'];
const DEFAULT_CHOICE = { card: 0, 'full-moon': 3, place: 0 };
const SETTING = { card: 'reward_card', 'full-moon': 'reward_full_moon', place: 'reward_place' };

/** Победителей рейтинга (1–3, по умолчанию 1): значение берётся сезоном при создании (SPEC 14.8б). */
export const MAX_WINNERS = 3;
export function winnersCount(db) {
  const v = Number(getSetting(db, 'winners_count', '1'));
  return Number.isInteger(v) && v >= 1 && v <= MAX_WINNERS ? v : 1;
}
/** Возвращает { from, to } при изменении, иначе null. Бросает 'bad-winners'. */
export function saveWinnersCount(db, n) {
  if (!Number.isInteger(n) || n < 1 || n > MAX_WINNERS) throw new Error('bad-winners');
  const from = winnersCount(db);
  if (n === from) return null;
  setSetting(db, 'winners_count', n);
  return { from, to: n };
}

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // нет 0/O, 1/I/L
export const REWARD_CODE_LENGTH = 6; // награды, созданные раньше, имеют код из 4 знаков и ещё находятся
const LEGACY_CODE_LENGTH = 4;
export const normalizeRewardCode = (raw) => String(raw ?? '').toUpperCase().replace(/[\s-]/g, '');
export const isRewardCodeShape = (raw) => [LEGACY_CODE_LENGTH, REWARD_CODE_LENGTH].some(n => new RegExp(`^[${CODE_ALPHABET}]{${n}}$`).test(normalizeRewardCode(raw)));
const newRewardCode = () => Array.from({ length: REWARD_CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

// ── Выбор награды для вида ──────────────────────────────────────────────

/** Выбранные варианты: { card, 'full-moon' } — номера в REWARD_OPTIONS. */
export function rewardChoices(db) {
  const out = {};
  for (const k of KINDS) {
    const v = Number(getSetting(db, SETTING[k], String(DEFAULT_CHOICE[k])));
    out[k] = Number.isInteger(v) && v >= 0 && v < REWARD_OPTIONS.length ? v : DEFAULT_CHOICE[k];
  }
  return out;
}

/** Возвращает изменённые виды: [{ kind, from, to }]. Бросает 'bad-option'. */
export function saveRewardChoices(db, choices) {
  const before = rewardChoices(db), changed = [];
  for (const k of KINDS) {
    if (choices[k] === undefined) continue;
    const v = choices[k];
    if (!Number.isInteger(v) || v < 0 || v >= REWARD_OPTIONS.length) throw new Error('bad-option');
    if (v !== before[k]) changed.push({ kind: k, from: before[k], to: v });
  }
  for (const c of changed) setSetting(db, SETTING[c.kind], c.to);
  return changed;
}

// ── Создание ────────────────────────────────────────────────────────────

/** Создаёт награду «ждёт» с текстом на момент создания. Зовётся внутри транзакции подтверждения штампа. */
export function createReward(db, { playerId, kind, seasonId = null, now }) {
  const text = REWARD_OPTIONS[rewardChoices(db)[kind]];
  for (let i = 0; i < 50; i++) {
    const code = newRewardCode();
    if (db.prepare("SELECT 1 FROM rewards WHERE code = ? AND status = 'waiting'").get(code)) continue;
    return Number(db.prepare("INSERT INTO rewards (player_id, kind, season_id, created_at, code, text, expires_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting')")
      .run(playerId, kind, seasonId, now, code, text, now + REWARD_TTL_MS).lastInsertRowid);
  }
  throw new Error('code-space-full');
}

/** Всё, что ждёт и уже просрочено, становится «срок вышел» (штампы не возвращаются). */
export function expireDue(db, now) {
  db.prepare("UPDATE rewards SET status = 'expired' WHERE status = 'waiting' AND expires_at <= ?").run(now);
}

// ── Гость ───────────────────────────────────────────────────────────────

const dto = (r, withCode) => ({
  id: Number(r.id), kind: r.kind, kindName: KIND_NAMES[r.kind] ?? r.kind, text: r.text, status: r.status,
  ...(withCode ? { code: r.code } : {}),
  createdAt: Number(r.created_at), expiresAt: Number(r.expires_at),
  issuedAt: r.issued_at == null ? null : Number(r.issued_at),
});

/** Награды игрока: ждущие с кодом и последние пять закрытых (без кода). */
export function playerRewards(db, playerId, now) {
  expireDue(db, now);
  const waiting = db.prepare("SELECT * FROM rewards WHERE player_id = ? AND status = 'waiting' AND code IS NOT NULL ORDER BY created_at, id").all(playerId).map(r => dto(r, true));
  const closed = db.prepare("SELECT * FROM rewards WHERE player_id = ? AND status != 'waiting' AND code IS NOT NULL ORDER BY COALESCE(issued_at, cancelled_at, expires_at) DESC, id DESC LIMIT 5").all(playerId).map(r => dto(r, false));
  return { waiting, closed };
}

// ── Потолок K ───────────────────────────────────────────────────────────

/** Сколько наград выдано за игровой день `now`. */
export function issuedToday(db, now) {
  const clock = clockAt(db, now);
  const from = gameDayStart(gameDayNumber(now, clock), clock);
  return Number(db.prepare("SELECT COUNT(*) AS n FROM rewards WHERE status = 'issued' AND issued_at >= ?").get(from).n);
}

/** Сколько наград ждёт игрока (для значка на вкладке). */
export const playerWaiting = (db, playerId, now) => Number(db.prepare("SELECT COUNT(*) AS n FROM rewards WHERE player_id = ? AND status = 'waiting' AND code IS NOT NULL AND expires_at > ?").get(playerId, now).n);

export const waitingCount = (db, now) => Number(db.prepare("SELECT COUNT(*) AS n FROM rewards WHERE status = 'waiting' AND code IS NOT NULL AND expires_at > ?").get(now).n);

// ── «Стойка»: найти по коду и выдать ────────────────────────────────────

/**
 * Ищет награду по коду: сначала ждущую, иначе последнюю закрытую с таким кодом.
 * { ok:false, reason:'bad-code'|'not-found' } или { ok:true, reward:{ ...dto, nick, blocked, issuedBy, cancelledAt } }.
 */
export function findReward(db, rawCode, now) {
  if (!isRewardCodeShape(rawCode)) return { ok: false, reason: 'bad-code' };
  expireDue(db, now);
  const code = normalizeRewardCode(rawCode);
  const r = db.prepare(`SELECT r.*, p.nick, p.blocked, b.name AS issuer FROM rewards r JOIN players p ON p.id = r.player_id LEFT JOIN baristas b ON b.id = r.issued_by
    WHERE r.code = ? ORDER BY (r.status = 'waiting') DESC, r.created_at DESC, r.id DESC LIMIT 1`).get(code);
  if (!r) return { ok: false, reason: 'not-found' };
  return {
    ok: true,
    reward: { ...dto(r, true), nick: r.nick, blocked: !!r.blocked, issuedBy: r.issuer ?? null, cancelledAt: r.cancelled_at == null ? null : Number(r.cancelled_at) },
  };
}

/**
 * Выдаёт награду один раз. Причины отказа: 'not-found', 'already-issued' (issuedAt), 'expired', 'cancelled',
 * 'blocked', 'cap' (потолок K на сегодня: награда остаётся ждать), 'bad-pick' и 'pick-required' (выбор напитка, SPEC 14.8г-в).
 * pick — номер размера напитка, skip — «выдать без списания». Расход со склада пишется в той же транзакции.
 */
export function issueReward(db, { rewardId, baristaId = null, now, pick = null, skip = false }) {
  return transaction(db, () => {
    expireDue(db, now);
    const r = db.prepare('SELECT r.*, p.blocked FROM rewards r JOIN players p ON p.id = r.player_id WHERE r.id = ?').get(rewardId);
    if (!r) return { ok: false, reason: 'not-found' };
    if (r.status === 'issued') return { ok: false, reason: 'already-issued', issuedAt: Number(r.issued_at) };
    if (r.status === 'expired') return { ok: false, reason: 'expired' };
    if (r.status === 'cancelled') return { ok: false, reason: 'cancelled' };
    if (r.blocked) return { ok: false, reason: 'blocked' };
    const k = kLimit(db);
    if (issuedToday(db, now) >= k) return { ok: false, reason: 'cap', k };
    const bad = checkPick(db, r.text, { pick, skip });
    if (bad) return { ok: false, reason: bad };
    db.prepare("UPDATE rewards SET status = 'issued', issued_at = ?, issued_by = ? WHERE id = ? AND status = 'waiting'").run(now, baristaId, rewardId);
    return { ok: true, issuedAt: now, text: r.text, usage: applyUsage(db, r, { pick, skip, now }) };
  });
}

// ── Кабинет ─────────────────────────────────────────────────────────────

export const CANCEL_REASON_MAX = 80;

/** Отмена владельцем. Бросает ничего: { ok:false, reason:'not-found'|'not-waiting'|'bad-reason' }. */
export function cancelReward(db, { rewardId, reason = '', now }) {
  const why = String(reason ?? '').trim();
  if (why.length > CANCEL_REASON_MAX) return { ok: false, reason: 'bad-reason' };
  return transaction(db, () => {
    expireDue(db, now);
    const r = db.prepare('SELECT status FROM rewards WHERE id = ?').get(rewardId);
    if (!r) return { ok: false, reason: 'not-found' };
    if (r.status !== 'waiting') return { ok: false, reason: 'not-waiting', status: r.status };
    db.prepare("UPDATE rewards SET status = 'cancelled', cancelled_at = ?, cancel_reason = ? WHERE id = ? AND status = 'waiting'").run(now, why || null, rewardId);
    return { ok: true };
  });
}

const like = (q) => '%' + String(q).replace(/[\\%_]/g, c => '\\' + c) + '%';
export const LOG_PERIODS = ['today', 'yesterday', 'week', 'all'];
export const LOG_STATUSES = ['waiting', 'issued', 'cancelled', 'expired'];

/** Журнал наград: период по дате создания (игровые дни), статусы, поиск по нику или коду, постранично. */
export function rewardLog(db, { period = 'all', statuses = [], q = '', noUsage = false, limit = 30, offset = 0, now }) {
  expireDue(db, now);
  const clock = clockAt(db, now), n = gameDayNumber(now, clock);
  const range = period === 'today' ? [n, n + 1] : period === 'yesterday' ? [n - 1, n] : period === 'week' ? [n - 6, n + 1] : null;
  const where = ['r.code IS NOT NULL'], args = [];
  if (range) { where.push('r.created_at >= ? AND r.created_at < ?'); args.push(gameDayStart(range[0], clock), gameDayStart(range[1], clock)); }
  const st = statuses.filter(s => LOG_STATUSES.includes(s));
  if (st.length) { where.push(`r.status IN (${st.map(() => '?').join(',')})`); args.push(...st); }
  if (noUsage) where.push("EXISTS (SELECT 1 FROM reward_usage u WHERE u.reward_id = r.id AND u.state = 'skipped')");
  const needle = String(q ?? '').trim();
  if (needle) {
    where.push("(COALESCE(p.nick_key, p.nick) LIKE ? ESCAPE '\\' OR r.code = ?)");
    args.push(like(nickKey(needle)), normalizeRewardCode(needle));
  }
  const base = `FROM rewards r JOIN players p ON p.id = r.player_id LEFT JOIN baristas b ON b.id = r.issued_by WHERE ${where.join(' AND ')}`;
  const total = Number(db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...args).n);
  const rows = db.prepare(`SELECT r.*, p.nick, b.name AS issuer ${base} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
  const usage = usageFor(db, rows.map(r => Number(r.id)));
  const items = rows.map(r => ({ ...dto(r, true), nick: r.nick, issuedBy: r.issuer ?? null, cancelledAt: r.cancelled_at == null ? null : Number(r.cancelled_at), cancelReason: r.cancel_reason ?? null, usage: usage[r.id] ?? [] }));
  return { total, items, issuedToday: issuedToday(db, now), k: kLimit(db), waiting: waitingCount(db, now), noUsage: attentionCount(db) };
}
