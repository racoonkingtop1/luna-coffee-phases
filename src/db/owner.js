// Кабинет владельца: вход, сессии, повторный пароль, журнал действий и операции над игроками (SPEC 13.1, 14.2, 14.3).
// Пароль хранится только хешем; токен сессии — только хешем. Время передаётся снаружи.

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { gameDay, gameDayStart, gameDayNumber } from '../game/day.js';
import { seasonAt, pendingRequests } from './store.js';
import { nickKey } from '../game/nick.js';
import { teamName } from './teams.js';
import { getSetting, setSetting, tagEnabled, clockAt, setClock, getParams, MAX_K, MAX_SHIFT_HOUR } from './params.js';
import { setBaristaBlocked, setDeviceBlocked, hashPin } from './auth.js';

export const MIN_PASSWORD = 12;
export const IDLE_MS = 30 * 60_000;          // простой
export const ABSOLUTE_MS = 12 * 3_600_000;   // предел сессии, без продления
export const FRESH_MS = 5 * 60_000;          // повторный пароль нужен, если последний ввод был раньше
export const MAX_FAILS = 5;
export const LOGIN_LOCK_MS = 15 * 60_000;

const sha = (s) => createHash('sha256').update(s).digest('hex');

function hashPassword(pw) {
  const salt = randomBytes(16);
  return salt.toString('hex') + '$' + scryptSync(pw, salt, 32).toString('hex');
}
function checkPassword(pw, stored) {
  const [salt, hash] = stored.split('$');
  return timingSafeEqual(scryptSync(String(pw), Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}
// Для неизвестного логина считаем тот же хеш, чтобы по времени ответа логин не угадывался.
const DUMMY = hashPassword('dummy-password-for-timing');

export const passwordOk = (pw) => typeof pw === 'string' && [...pw].length >= MIN_PASSWORD && pw.length <= 200;

export function createOwner(db, { login, password, now }) {
  if (!/^[\w.@-]{3,40}$/.test(login ?? '')) throw new Error('bad-login');
  if (!passwordOk(password)) throw new Error('bad-password');
  return Number(db.prepare('INSERT INTO owners (login, pass_hash, created_at) VALUES (?, ?, ?)').run(login, hashPassword(password), now).lastInsertRowid);
}

export function audit(db, { now, ownerId = null, action, target = null, detail = null }) {
  db.prepare('INSERT INTO audit_log (at, owner_id, action, target, detail) VALUES (?, ?, ?, ?, ?)')
    .run(now, ownerId, action, target, detail == null ? null : String(detail).slice(0, 200));
}

export function auditList(db, limit = 50) {
  return db.prepare(`SELECT a.id, a.at, a.action, a.target, a.detail, o.login, o.role, o.name FROM audit_log a LEFT JOIN owners o ON o.id = a.owner_id
    ORDER BY a.id DESC LIMIT ?`).all(limit).map(r => ({ id: Number(r.id), at: Number(r.at), action: r.action, target: r.target, detail: r.detail, login: r.login, role: r.role ?? null, name: r.name ?? null }));
}

// ── Вход ────────────────────────────────────────────────────────────────

/** Ошибка пароля считается по устройству (5 подряд — пауза 15 минут) и по учётной записи (растущая задержка, не блок). */
function failAttempt(db, key, owner, now) {
  const row = db.prepare('SELECT fails FROM login_fails WHERE key = ?').get(key);
  const fails = (row ? Number(row.fails) : 0) + 1;
  const lock = fails >= MAX_FAILS ? now + LOGIN_LOCK_MS : null;
  db.prepare('INSERT OR REPLACE INTO login_fails (key, fails, locked_until) VALUES (?, ?, ?)').run(key, lock ? 0 : fails, lock);
  if (owner) {
    const f = Number(owner.failed) + 1;
    db.prepare('UPDATE owners SET failed = ?, delay_until = ? WHERE id = ?').run(f, now + Math.min(30_000, 1000 * 2 ** (f - 1)), owner.id);
  }
  return lock ? { ok: false, reason: 'locked', waitMs: LOGIN_LOCK_MS } : { ok: false, reason: 'bad-credentials', left: MAX_FAILS - fails };
}

/** Вход по логину и паролю. `device` — отпечаток устройства (хеш адреса), а не сам адрес. */
export function ownerLogin(db, { login, password, device, now }) {
  const key = 'd:' + device;
  const lock = db.prepare('SELECT locked_until FROM login_fails WHERE key = ?').get(key);
  if (lock?.locked_until && Number(lock.locked_until) > now) return { ok: false, reason: 'locked', waitMs: Number(lock.locked_until) - now };
  const owner = db.prepare('SELECT * FROM owners WHERE login = ?').get(String(login ?? ''));
  if (owner?.delay_until && Number(owner.delay_until) > now) return { ok: false, reason: 'delay', waitMs: Number(owner.delay_until) - now };
  // Отключённый отвечает так же, как неверный пароль: причину не раскрываем (SPEC 14.8г-д)
  const ok = checkPassword(password ?? '', owner ? owner.pass_hash : DUMMY) && !!owner && owner.disabled_at == null;
  if (!ok) return failAttempt(db, key, owner, now);
  db.prepare('DELETE FROM login_fails WHERE key = ?').run(key);
  if (Number(owner.must_change) === 1 && Number(owner.invite_until ?? 0) < now) return { ok: false, reason: 'invite-expired' };
  db.prepare('UPDATE owners SET failed = 0, delay_until = NULL, last_login = ? WHERE id = ?').run(now, owner.id);
  const token = randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO owner_sessions (token_hash, owner_id, created_at, last_seen, pass_at) VALUES (?, ?, ?, ?, ?)').run(sha(token), owner.id, now, now, now);
  audit(db, { now, ownerId: Number(owner.id), action: 'login' });
  return { ok: true, token, ownerId: Number(owner.id), login: owner.login, role: owner.role, mustChange: Number(owner.must_change) === 1 };
}

/** Сессия по токену: простой 30 минут и предел 12 часов. Продлевает простой. Возвращает null, если сессии нет. */
export function ownerSession(db, token, now) {
  if (!token) return null;
  const h = sha(token);
  const s = db.prepare('SELECT s.*, o.login, o.role, o.name, o.must_change, o.invite_until, o.disabled_at FROM owner_sessions s JOIN owners o ON o.id = s.owner_id WHERE s.token_hash = ?').get(h);
  if (!s) return null;
  const mustChange = Number(s.must_change) === 1;
  if (s.disabled_at != null || (mustChange && Number(s.invite_until ?? 0) < now) || now - Number(s.last_seen) > IDLE_MS || now - Number(s.created_at) > ABSOLUTE_MS) {
    db.prepare('DELETE FROM owner_sessions WHERE token_hash = ?').run(h);
    return null;
  }
  db.prepare('UPDATE owner_sessions SET last_seen = ? WHERE token_hash = ?').run(now, h);
  const expiresAt = Math.min(now + IDLE_MS, Number(s.created_at) + ABSOLUTE_MS);
  return { ownerId: Number(s.owner_id), login: s.login, role: s.role, name: s.name, mustChange, passAt: Number(s.pass_at), fresh: now - Number(s.pass_at) <= FRESH_MS, expiresAt };
}

/** Повторный пароль: те же счётчики ошибок, что и при входе. */
export function reauth(db, { token, password, device, now }) {
  const s = ownerSession(db, token, now);
  if (!s) return { ok: false, reason: 'unauthorized' };
  const key = 'd:' + device;
  const lock = db.prepare('SELECT locked_until FROM login_fails WHERE key = ?').get(key);
  if (lock?.locked_until && Number(lock.locked_until) > now) return { ok: false, reason: 'locked', waitMs: Number(lock.locked_until) - now };
  const owner = db.prepare('SELECT * FROM owners WHERE id = ?').get(s.ownerId);
  if (!checkPassword(password ?? '', owner.pass_hash)) return failAttempt(db, key, null, now);
  db.prepare('DELETE FROM login_fails WHERE key = ?').run(key);
  db.prepare('UPDATE owner_sessions SET pass_at = ? WHERE token_hash = ?').run(now, sha(token));
  return { ok: true };
}

export function ownerLogout(db, token, now) {
  const s = ownerSession(db, token, now);
  db.prepare('DELETE FROM owner_sessions WHERE token_hash = ?').run(sha(token ?? ''));
  if (s) audit(db, { now, ownerId: s.ownerId, action: 'logout' });
}

/** «Выйти на всех устройствах»: закрывает все сессии владельца, включая эту. */
export function logoutAll(db, ownerId, now) {
  db.prepare('DELETE FROM owner_sessions WHERE owner_id = ?').run(ownerId);
  audit(db, { now, ownerId, action: 'logout-all' });
}

/** Смена пароля: нужен новый пароль не короче 12 знаков; другие сессии закрываются. */
export function changePassword(db, { ownerId, token, newPassword, now }) {
  if (!passwordOk(newPassword)) return { ok: false, reason: 'bad-password' };
  db.prepare('UPDATE owners SET pass_hash = ?, must_change = 0, invite_until = NULL WHERE id = ?').run(hashPassword(newPassword), ownerId);
  db.prepare('DELETE FROM owner_sessions WHERE owner_id = ? AND token_hash <> ?').run(ownerId, sha(token));
  audit(db, { now, ownerId, action: 'password-change' });
  return { ok: true };
}

// ── Настройки ───────────────────────────────────────────────────────────

export { getSetting, setSetting, tagEnabled };

/** Проверка и запись параметров игры. Возвращает { ok } или { ok:false, reason }. */
export function saveParams(db, { k, shiftHour, offsetMin, ownerId, now }) {
  if (!Number.isInteger(k) || k < 0 || k > MAX_K) return { ok: false, reason: 'bad-k' };
  if (!Number.isInteger(shiftHour) || shiftHour < 0 || shiftHour > MAX_SHIFT_HOUR) return { ok: false, reason: 'bad-hour' };
  if (!Number.isInteger(offsetMin) || offsetMin % 15 !== 0 || offsetMin < -720 || offsetMin > 840) return { ok: false, reason: 'bad-zone' };
  const before = getParams(db, now);
  if (k !== before.k) {
    setSetting(db, 'k_per_day', k);
    audit(db, { now, ownerId, action: 'param-k', detail: `${before.k} → ${k}` });
  }
  const c = setClock(db, { offsetMin, shiftHour, now });
  if (c.changed) audit(db, { now, ownerId, action: 'param-clock', detail: `UTC${offsetMin >= 0 ? '+' : '−'}${Math.abs(offsetMin) / 60}, смена ${String(shiftHour).padStart(2, '0')}:00` });
  else if (before.pending) audit(db, { now, ownerId, action: 'param-clock-cancel' });
  return { ok: true };
}

// ── Журнал штампов (SPEC 14.8, только владелец) ─────────────────────────

/** Период по игровым дням: today | yesterday | week (7 дней, включая сегодня). Типы: confirmed | rejected. */
export function stampLog(db, { period = 'today', kinds = [], q = '', limit = 30, offset = 0, now }) {
  const clock = clockAt(db, now);
  const n = gameDayNumber(now, clock);
  const [fromN, toN] = period === 'yesterday' ? [n - 1, n] : period === 'week' ? [n - 6, n + 1] : [n, n + 1];
  const from = gameDayStart(fromN, clock), to = gameDayStart(toN, clock);
  const status = kinds.length ? kinds.map(k => (k === 'rejected' ? 'rejected' : 'confirmed')) : ['confirmed', 'rejected'];
  const marks = [...new Set(status)].map(() => '?').join(',');
  const args = [...new Set(status), from, to, ...(q ? [like(nickKey(q))] : [])];
  const where = `r.status IN (${marks}) AND r.decided_at >= ? AND r.decided_at < ?${q ? " AND COALESCE(p.nick_key, p.nick) LIKE ? ESCAPE '\\'" : ''}`;
  const base = `FROM stamp_requests r JOIN players p ON p.id = r.player_id LEFT JOIN baristas b ON b.id = r.decided_by LEFT JOIN stamps s ON s.request_id = r.id WHERE ${where}`;
  const total = Number(db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...args).n);
  const items = db.prepare(`SELECT r.id, r.status, r.decided_at AS at, r.reject_reason AS reason, p.nick, p.team, b.name AS barista, s.visit ${base}
    ORDER BY r.decided_at DESC, r.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset)
    .map(r => ({ id: Number(r.id), kind: r.status, at: Number(r.at), nick: r.nick, team: teamName(db, r.team), barista: r.barista, reason: r.status === 'rejected' ? r.reason : null, visit: r.visit == null ? null : !!r.visit }));
  const by = db.prepare(`SELECT b.name AS name, COUNT(*) AS n FROM stamp_requests r JOIN players p ON p.id = r.player_id LEFT JOIN baristas b ON b.id = r.decided_by
    WHERE r.status = 'confirmed' AND r.decided_at >= ? AND r.decided_at < ? GROUP BY b.id ORDER BY n DESC`).all(from, to)
    .map(r => ({ name: r.name ?? '—', count: Number(r.n) }));
  return { total, items, confirmed: by.reduce((a, x) => a + x.count, 0), byBarista: by };
}

// ── Обзор ───────────────────────────────────────────────────────────────

export function overview(db, now) {
  const clock = clockAt(db, now);
  const today = gameDay(now, clock), weekFrom = gameDay(now - 6 * 86_400_000, clock), activeFrom = gameDay(now - 13 * 86_400_000, clock);
  const n = (sql, ...a) => Number(db.prepare(sql).get(...a).n);
  const dayStart = gameDayStart(gameDayNumber(now, clock), clock);
  const last = db.prepare('SELECT MAX(seen_at) AS m FROM tag_links').get().m;
  const { state, season } = seasonAt(db, now);
  return {
    visitsToday: n('SELECT COUNT(*) AS n FROM visits WHERE day = ?', today),
    visitsWeek: n('SELECT COUNT(*) AS n FROM visits WHERE day >= ?', weekFrom),
    activePlayers: n('SELECT COUNT(DISTINCT player_id) AS n FROM visits WHERE day >= ?', activeFrom),
    players: n('SELECT COUNT(*) AS n FROM players'),
    pending: pendingRequests(db, now).length,
    tag: { enabled: tagEnabled(db), touchesToday: n('SELECT COUNT(*) AS n FROM tag_links WHERE seen_at >= ?', dayStart), lastAt: last == null ? null : Number(last) },
    season: { state, id: season ? Number(season.id) : null },
    // смены за игровой день (не отменённые) и порции в них: счётчик «Смены сегодня» на «Обзоре»
    shifts: { today: n('SELECT COUNT(*) AS n FROM shifts WHERE reversed = 0 AND day = ?', today), portions: n('SELECT COALESCE(SUM(l.portions), 0) AS n FROM shift_lines l JOIN shifts s ON s.id = l.shift_id WHERE s.reversed = 0 AND s.day = ?', today) },
    events: auditList(db, 8),
  };
}

// ── Игроки (SPEC 14.2, 14.3) ────────────────────────────────────────────

const like = (q) => '%' + String(q).replace(/[\\%_]/g, c => '\\' + c) + '%';

export function listPlayers(db, { q = '', limit = 30, offset = 0, now }) {
  const { season } = seasonAt(db, now);
  const sid = season ? Number(season.id) : -1;
  const where = q ? "WHERE COALESCE(p.nick_key, p.nick) LIKE ? ESCAPE '\\'" : '';
  const args = q ? [like(nickKey(q))] : [];
  const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM players p ${where}`).get(...args).n);
  const rows = db.prepare(`SELECT p.id, p.nick, p.team, p.hidden, p.blocked, p.block_reason, p.nick_reset, p.created_at,
      (SELECT COUNT(*) FROM visits v WHERE v.player_id = p.id AND v.season_id = ?) AS visits,
      (SELECT COALESCE(SUM(amount), 0) FROM stars_log s WHERE s.player_id = p.id AND s.season_id = ?) AS stars
    FROM players p ${where} ORDER BY p.id DESC LIMIT ? OFFSET ?`).all(sid, sid, ...args, limit, offset)
    .map(r => ({ id: Number(r.id), nick: r.nick, team: teamName(db, r.team), hidden: !!r.hidden, blocked: !!r.blocked, blockReason: r.block_reason, nickReset: !!r.nick_reset, visits: Number(r.visits), stars: Number(r.stars) }));
  return { total, players: rows };
}

const playerRow = (db, id) => db.prepare('SELECT id, nick FROM players WHERE id = ?').get(id);

export function setPlayerHidden(db, { playerId, hidden, ownerId, now }) {
  const p = playerRow(db, playerId);
  if (!p) return { ok: false, reason: 'not-found' };
  db.prepare('UPDATE players SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, playerId);
  audit(db, { now, ownerId, action: hidden ? 'nick-hide' : 'nick-show', target: p.nick });
  return { ok: true };
}

/** Сбросить ник: скрытие плюс экран «Выбери новый» у игрока; смена бесплатная (SPEC 14.3). */
export function resetPlayerNick(db, { playerId, ownerId, now }) {
  const p = playerRow(db, playerId);
  if (!p) return { ok: false, reason: 'not-found' };
  db.prepare('UPDATE players SET hidden = 1, nick_reset = 1 WHERE id = ?').run(playerId);
  audit(db, { now, ownerId, action: 'nick-reset', target: p.nick });
  return { ok: true };
}

/** Блок: причина обязательна; ждущая заявка отменяется (штампы целы). Снятие блока причину стирает. */
export function blockPlayer(db, { playerId, blocked, reason, ownerId, now }) {
  const p = playerRow(db, playerId);
  if (!p) return { ok: false, reason: 'not-found' };
  const why = String(reason ?? '').trim();
  if (blocked && (why.length < 3 || why.length > 120)) return { ok: false, reason: 'bad-reason' };
  db.prepare('UPDATE players SET blocked = ?, block_reason = ? WHERE id = ?').run(blocked ? 1 : 0, blocked ? why : null, playerId);
  if (blocked) db.prepare("UPDATE stamp_requests SET status = 'cancelled', decided_at = ? WHERE player_id = ? AND status = 'pending'").run(now, playerId);
  audit(db, { now, ownerId, action: blocked ? 'block' : 'unblock', target: p.nick, detail: blocked ? why : null });
  return { ok: true };
}

// ── «Стойка» ────────────────────────────────────────────────────────────

export function standInfo(db, now) {
  return {
    baristas: db.prepare('SELECT id, name, blocked, locked_until FROM baristas ORDER BY name').all()
      .map(b => ({ id: Number(b.id), name: b.name, disabled: !!b.blocked, lockedUntil: b.locked_until && Number(b.locked_until) > now ? Number(b.locked_until) : null })),
    devices: db.prepare('SELECT id, name, blocked, created_at FROM devices ORDER BY id').all()
      .map(d => ({ id: Number(d.id), name: d.name, disabled: !!d.blocked, createdAt: Number(d.created_at) })),
  };
}

export function setBaristaDisabled(db, { id, disabled, ownerId, now }) {
  const b = db.prepare('SELECT name FROM baristas WHERE id = ?').get(id);
  if (!b) return { ok: false, reason: 'not-found' };
  setBaristaBlocked(db, id, disabled);
  if (disabled) db.prepare('DELETE FROM sessions WHERE barista_id = ?').run(id);
  audit(db, { now, ownerId, action: disabled ? 'barista-off' : 'barista-on', target: b.name });
  return { ok: true };
}

/** Разблокировка после всплеска неверных PIN. */
export function unlockBarista(db, { id, ownerId, now }) {
  const b = db.prepare('SELECT name FROM baristas WHERE id = ?').get(id);
  if (!b) return { ok: false, reason: 'not-found' };
  db.prepare('UPDATE baristas SET failed_pins = 0, locked_until = NULL WHERE id = ?').run(id);
  audit(db, { now, ownerId, action: 'barista-unlock', target: b.name });
  return { ok: true };
}

/** Новый PIN бариста; его сессии закрываются. */
export function setBaristaPin(db, { id, pin, ownerId, now }) {
  const b = db.prepare('SELECT name FROM baristas WHERE id = ?').get(id);
  if (!b) return { ok: false, reason: 'not-found' };
  if (!/^\d{6}$/.test(String(pin ?? ''))) return { ok: false, reason: 'bad-pin-format' };
  db.prepare('UPDATE baristas SET pin_legacy = 0, pin_hash = ?, failed_pins = 0, locked_until = NULL WHERE id = ?').run(hashPin(String(pin)), id);
  db.prepare('DELETE FROM sessions WHERE barista_id = ?').run(id);
  audit(db, { now, ownerId, action: 'barista-pin', target: b.name });
  return { ok: true };
}

export function setDeviceDisabled(db, { id, disabled, ownerId, now }) {
  const d = db.prepare('SELECT name FROM devices WHERE id = ?').get(id);
  if (!d) return { ok: false, reason: 'not-found' };
  setDeviceBlocked(db, id, disabled);
  if (disabled) db.prepare('DELETE FROM sessions WHERE device_id = ?').run(id);
  audit(db, { now, ownerId, action: disabled ? 'device-off' : 'device-on', target: d.name });
  return { ok: true };
}

// ── Сезон ───────────────────────────────────────────────────────────────

export function seasonsInfo(db, now) {
  const { state } = seasonAt(db, now);
  const list = db.prepare('SELECT id, starts_at, ends_at, paused, gap_after_days, closed_at, closed_by, winners FROM seasons ORDER BY starts_at DESC LIMIT 10').all()
    .map(s => ({ id: Number(s.id), startsAt: Number(s.starts_at), endsAt: Number(s.ends_at), paused: !!s.paused, gapAfterDays: Number(s.gap_after_days),
      closedAt: s.closed_at == null ? null : Number(s.closed_at), closedBy: s.closed_by ?? null, winnersCount: Number(s.winners),
      winner: s.closed_at == null ? null : db.prepare("SELECT p.nick, COALESCE((SELECT SUM(amount) FROM stars_log WHERE player_id = p.id AND season_id = ?), 0) AS stars FROM badges b JOIN players p ON p.id = b.player_id WHERE b.kind = 'winner' AND b.season_id = ? AND b.place = 1").get(s.id, s.id) ?? null,
      pauseFrom: s.paused ? Number(db.prepare('SELECT from_at FROM season_pauses WHERE season_id = ? AND to_at IS NULL').get(s.id)?.from_at ?? 0) || null : null,
      pausedDays: Number(db.prepare('SELECT COALESCE(SUM(shift_days), 0) AS n FROM season_pauses WHERE season_id = ?').get(s.id).n) }));
  return { state, seasons: list };
}
