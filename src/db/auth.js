// Привязка «Стойки», PIN бариста, сессии (решение 4): блокировка по баристе и устройству, а не на всю кофейню.

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const PAIRING_TTL_MS = 30 * 60_000;
export const SESSION_TTL_MS = 12 * 3_600_000;
export const MAX_FAILED_PINS = 5;
export const PIN_LOCK_MS = 15 * 60_000;

const sha = (s) => createHash('sha256').update(s).digest('hex');
const newToken = () => randomBytes(24).toString('base64url');

export function hashPin(pin) {
  const salt = randomBytes(16);
  return salt.toString('hex') + '$' + scryptSync(pin, salt, 32).toString('hex');
}
function checkPin(pin, stored) {
  const [salt, hash] = stored.split('$');
  const got = scryptSync(pin, Buffer.from(salt, 'hex'), 32);
  return timingSafeEqual(got, Buffer.from(hash, 'hex'));
}

export const PIN_RE = /^\d{6}$/;
/** Старый PIN (4–8 цифр) = первые знаки введённого, остаток — нули: 123400 → 1234, 123000 → 1230, 123. */
function legacyOk(pin, stored) {
  for (let k = 4; k <= 5; k++) if (/^0*$/.test(pin.slice(k)) && checkPin(pin.slice(0, k), stored)) return true;
  return false;
}

export function addBarista(db, { name, pin }) {
  if (!PIN_RE.test(String(pin ?? ''))) throw new Error('bad-pin-format');
  return Number(db.prepare('INSERT INTO baristas (name, pin_hash, pin_legacy) VALUES (?, ?, 0)').run(name, hashPin(pin)).lastInsertRowid);
}

export function setBaristaBlocked(db, id, blocked) {
  db.prepare('UPDATE baristas SET blocked = ?, failed_pins = 0, locked_until = NULL WHERE id = ?').run(blocked ? 1 : 0, id);
}
export function setDeviceBlocked(db, id, blocked) {
  db.prepare('UPDATE devices SET blocked = ? WHERE id = ?').run(blocked ? 1 : 0, id);
}

/** Одноразовый код привязки от владельца. Возвращается один раз, в базе — только хеш. */
export function createPairingCode(db, { now }) {
  const code = randomBytes(5).toString('hex').toUpperCase(); // 10 знаков
  db.prepare('INSERT INTO pairing_codes (code_hash, expires_at) VALUES (?, ?)').run(sha(code), now + PAIRING_TTL_MS);
  return code;
}

/** Привязка устройства по коду: код сгорает. Возвращает { ok, token, id } или { ok:false, reason:'bad-code' }. */
export function pairDevice(db, { code, name, now }) {
  const r = db.prepare('UPDATE pairing_codes SET used = 1 WHERE code_hash = ? AND used = 0 AND expires_at > ?').run(sha(String(code ?? '').toUpperCase()), now);
  if (r.changes !== 1) return { ok: false, reason: 'bad-code' };
  const token = newToken();
  const id = Number(db.prepare('INSERT INTO devices (name, token_hash, created_at) VALUES (?, ?, ?)').run(name, sha(token), now).lastInsertRowid);
  return { ok: true, id, token };
}

export function deviceByToken(db, token) {
  if (!token) return null;
  const d = db.prepare('SELECT * FROM devices WHERE token_hash = ?').get(sha(token));
  return d && !d.blocked ? d : null;
}

export function listBaristas(db) {
  return db.prepare('SELECT id, name FROM baristas WHERE blocked = 0 ORDER BY name').all().map(b => ({ id: Number(b.id), name: b.name }));
}

/** Вход бариста на привязанном устройстве по PIN. После 5 ошибок подряд вход закрыт на 15 минут. */
export function baristaLogin(db, { deviceToken, baristaId, pin, now }) {
  const device = deviceByToken(db, deviceToken);
  if (!device) return { ok: false, reason: 'bad-device' };
  const b = db.prepare('SELECT * FROM baristas WHERE id = ?').get(baristaId);
  if (!b || b.blocked) return { ok: false, reason: 'bad-barista' };
  if (b.locked_until && b.locked_until > now) return { ok: false, reason: 'locked', waitMs: b.locked_until - now };

  const p = String(pin ?? '');
  const good = PIN_RE.test(p) && (checkPin(p, b.pin_hash) || (b.pin_legacy === 1 && legacyOk(p, b.pin_hash)));
  if (!good) {
    const fails = b.failed_pins + 1;
    const lock = fails >= MAX_FAILED_PINS ? now + PIN_LOCK_MS : null;
    db.prepare('UPDATE baristas SET failed_pins = ?, locked_until = ? WHERE id = ?').run(lock ? 0 : fails, lock, b.id);
    return lock ? { ok: false, reason: 'locked', waitMs: PIN_LOCK_MS } : { ok: false, reason: 'bad-pin', left: MAX_FAILED_PINS - fails };
  }
  db.prepare('UPDATE baristas SET failed_pins = 0, locked_until = NULL WHERE id = ?').run(b.id);
  if (b.pin_legacy === 1) db.prepare('UPDATE baristas SET pin_hash = ?, pin_legacy = 0 WHERE id = ?').run(hashPin(p), b.id); // PIN пересохранён как 6 цифр
  const token = newToken();
  db.prepare('INSERT INTO sessions (token_hash, barista_id, device_id, expires_at) VALUES (?, ?, ?, ?)').run(sha(token), b.id, device.id, now + SESSION_TTL_MS);
  return { ok: true, token, baristaId: Number(b.id), name: b.name };
}

/** Сессия «Стойки»: { baristaId, deviceId } или null (просрочена, бариста или устройство заблокированы). */
export function sessionAuth(db, token, now) {
  if (!token) return null;
  const s = db.prepare(`SELECT s.barista_id, s.device_id FROM sessions s
    JOIN baristas b ON b.id = s.barista_id JOIN devices d ON d.id = s.device_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND b.blocked = 0 AND d.blocked = 0`).get(sha(token), now);
  return s ? { baristaId: Number(s.barista_id), deviceId: Number(s.device_id) } : null;
}

export function logout(db, token) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
}

export const LINK_WINDOW_MS = 10 * 60_000;
export const COUNTER_SLACK = 30;

/** Первое появление ссылки: запоминает время, повторно возвращает прежнее. Ничего не сжигает. */
export function linkSeen(db, { uid, counter, now }) {
  db.prepare('INSERT OR IGNORE INTO tag_links (uid, counter, seen_at) VALUES (?, ?, ?)').run(uid, counter, now);
  const r = db.prepare('SELECT seen_at, used FROM tag_links WHERE uid = ? AND counter = ?').get(uid, counter);
  return { seenAt: Number(r.seen_at), used: !!r.used };
}

/**
 * Использование ссылки метки (после проверки подписи). Ссылка сгорает при любом исходе.
 * Отказы: 'tag-replayed' (уже использована или счётчик старше максимального минус 30),
 * 'link-expired' (с первого появления прошло больше 10 минут).
 */
export function useLink(db, { uid, counter, now }) {
  const { seenAt, used } = linkSeen(db, { uid, counter, now });
  if (used) return { ok: false, reason: 'tag-replayed' };
  const top = db.prepare('SELECT MAX(counter) AS m FROM tag_links WHERE uid = ? AND used = 1').get(uid).m;
  db.prepare('UPDATE tag_links SET used = 1 WHERE uid = ? AND counter = ?').run(uid, counter);
  if (top !== null && counter < Number(top) - COUNTER_SLACK) return { ok: false, reason: 'tag-replayed' };
  if (now - seenAt > LINK_WINDOW_MS) return { ok: false, reason: 'link-expired' };
  return { ok: true, expiresAt: seenAt + LINK_WINDOW_MS };
}
