// Пользователи кабинета и роль «управляющий» (SPEC 14.8г-д, часть 6д2; 14.9).
// Приглашение: одноразовый временный пароль (показывается один раз, в базе только хеш), срок 24 часа, при первом входе обязательная смена.
// Пароли и хеши в журнал не попадают.

import { randomInt, randomBytes, scryptSync } from 'node:crypto';
import { transaction } from './tx.js';
import { audit } from './owner.js';

export const INVITE_MS = 24 * 3_600_000;
export const ROLES = ['owner', 'manager'];
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';       // без похожих знаков: нет 0/O, 1/I/L
const err = (code) => new Error(code);

const hashPassword = (pw) => { const salt = randomBytes(16); return salt.toString('hex') + '$' + scryptSync(pw, salt, 32).toString('hex'); };
const tempPassword = () => Array.from({ length: 9 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('').replace(/(.{3})(.{3})/, '$1-$2-');

/** Статус: active — входит, invited — приглашение действует, expired — приглашение истекло, disabled — отключён. */
const statusOf = (r, now) => (r.disabled_at != null ? 'disabled' : Number(r.must_change) === 1 ? (Number(r.invite_until ?? 0) < now ? 'expired' : 'invited') : 'active');

export function listUsers(db, now) {
  return db.prepare('SELECT * FROM owners ORDER BY role = \'owner\' DESC, id').all().map(r => ({
    id: Number(r.id), login: r.login, name: r.name ?? null, role: r.role, status: statusOf(r, now),
    lastLogin: r.last_login == null ? null : Number(r.last_login), inviteUntil: r.invite_until == null ? null : Number(r.invite_until),
  }));
}

const activeOwners = (db, exceptId = 0) => Number(db.prepare("SELECT COUNT(*) n FROM owners WHERE role = 'owner' AND disabled_at IS NULL AND must_change = 0 AND id <> ?").get(exceptId).n);
const userRow = (db, id) => { const r = db.prepare('SELECT * FROM owners WHERE id = ?').get(id); if (!r) throw err('not-found'); return r; };
const notSelf = (r, selfId) => { if (Number(r.id) === selfId) throw err('self'); };

/** Новый управляющий: имя 1–40, логин латиницей, цифрами и дефисом 3–32, без повторов без учёта регистра. */
export function inviteUser(db, { name, login, ownerId, now }) {
  const nm = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  if (!nm || [...nm].length > 40) throw err('bad-name');
  if (typeof login !== 'string' || !/^[a-z0-9-]{3,32}$/i.test(login)) throw err('bad-login');
  return transaction(db, () => {
    if (db.prepare('SELECT 1 FROM owners WHERE lower(login) = lower(?)').get(login)) throw err('login-taken');
    const pw = tempPassword(), until = now + INVITE_MS;
    const id = Number(db.prepare("INSERT INTO owners (login, pass_hash, created_at, role, name, must_change, invite_until) VALUES (?, ?, ?, 'manager', ?, 1, ?)").run(login, hashPassword(pw), now, nm, until).lastInsertRowid);
    audit(db, { now, ownerId, action: 'user-invite', target: login, detail: `управляющий ${nm}` });
    return { id, login, tempPassword: pw, inviteUntil: until };
  });
}

/** «Пригласить снова»: только тому, кто ещё не задал свой пароль. Новый пароль и новый срок, прежний пароль не действует. */
export function reinviteUser(db, { id, ownerId, now }) {
  return transaction(db, () => {
    const r = userRow(db, id);
    if (Number(r.must_change) !== 1 || r.disabled_at != null) throw err('bad-state');
    const pw = tempPassword(), until = now + INVITE_MS;
    db.prepare('UPDATE owners SET pass_hash = ?, invite_until = ?, failed = 0, delay_until = NULL WHERE id = ?').run(hashPassword(pw), until, id);
    db.prepare('DELETE FROM owner_sessions WHERE owner_id = ?').run(id);
    audit(db, { now, ownerId, action: 'user-invite', target: r.login, detail: 'повторно' });
    return { id, login: r.login, tempPassword: pw, inviteUntil: until };
  });
}

/** «Отозвать»: удаляет пользователя, который ещё не входил со своим паролем. */
export function revokeUser(db, { id, ownerId, now }) {
  return transaction(db, () => {
    const r = userRow(db, id);
    if (Number(r.must_change) !== 1) throw err('bad-state');
    db.prepare('DELETE FROM owner_sessions WHERE owner_id = ?').run(id);
    db.prepare('DELETE FROM owners WHERE id = ?').run(id);
    audit(db, { now, ownerId, action: 'user-revoke', target: r.login });
    return { ok: true };
  });
}

/** Отключение и возврат доступа. Сессии отключённого закрываются; последнего владельца отключить нельзя, себя тоже. */
export function setUserDisabled(db, { id, disabled, ownerId, now }) {
  return transaction(db, () => {
    const r = userRow(db, id);
    notSelf(r, ownerId);
    if (typeof disabled !== 'boolean') throw err('bad-flag');
    if (disabled && r.disabled_at != null) throw err('bad-state');
    if (!disabled && r.disabled_at == null) throw err('bad-state');
    if (disabled && r.role === 'owner' && Number(r.must_change) === 0 && activeOwners(db, id) === 0) throw err('last-owner');
    db.prepare('UPDATE owners SET disabled_at = ? WHERE id = ?').run(disabled ? now : null, id);
    if (disabled) db.prepare('DELETE FROM owner_sessions WHERE owner_id = ?').run(id);
    audit(db, { now, ownerId, action: disabled ? 'user-off' : 'user-on', target: r.login });
    return { ok: true };
  });
}

/** Смена роли владелец ↔ управляющий. Сессии этого человека закрываются; последнего владельца понизить нельзя, себя тоже. */
export function setUserRole(db, { id, role, ownerId, now }) {
  return transaction(db, () => {
    const r = userRow(db, id);
    notSelf(r, ownerId);
    if (!ROLES.includes(role)) throw err('bad-role');
    if (r.role === role) throw err('bad-state');
    if (r.role === 'owner' && Number(r.must_change) === 0 && r.disabled_at == null && activeOwners(db, id) === 0) throw err('last-owner');
    db.prepare('UPDATE owners SET role = ? WHERE id = ?').run(role, id);
    db.prepare('DELETE FROM owner_sessions WHERE owner_id = ?').run(id);
    audit(db, { now, ownerId, action: 'role-change', target: r.login, detail: `${r.role === 'owner' ? 'владелец' : 'управляющий'} → ${role === 'owner' ? 'владелец' : 'управляющий'}` });
    return { ok: true };
  });
}

// ── Права управляющего (белый список; остальное — отказ) ────────────────

const READ = [
  /^\/api\/owner\/(me|overview|players|rewards|reward-options|params|seasons|top-week|stamp-log|purchase|reports|menu)$/,
  /^\/api\/owner\/seasons\/\d+\/summary$/,
  /^\/api\/owner\/(stock|shifts)(\/.*)?$/,
  /^\/api\/owner\/cash-names$/,
];
const WRITE = [
  /^\/api\/owner\/(password|logout-all|reauth)$/,
  /^\/api\/owner\/purchase\/(ordered|mark)$/,
  /^\/api\/owner\/reports\/csv$/,
  /^\/api\/owner\/(stock|shifts|menu|semis)(\/.*)?$/,
  /^\/api\/owner\/cash-names(\/\d+\/delete)?$/,
];
/** Может ли управляющий вызвать этот маршрут. «Игра» только на чтение; «Система» закрыта, кроме своего пароля. */
export const managerMay = (method, path) => (method === 'GET' ? READ : method === 'POST' ? WRITE : []).some(re => re.test(path));
/** Пока пароль временный, открыты только «кто я» и смена пароля. */
export const mustChangeMay = (method, path) => (method === 'GET' && path === '/api/owner/me') || (method === 'POST' && path === '/api/owner/password');
