// Код восстановления (SPEC 1): 12 символов без похожих (около 59 бит), показывается группами по 4.
// В базе только HMAC-SHA-256 с «перцем» (секрет вне базы).
import { createHmac, randomInt } from 'node:crypto';

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // нет 0/O, 1/I/L
export const CODE_LENGTH = 12;

export function newCode() {
  return Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
}

/** Приводит ввод гостя к чистому виду: без пробелов и дефисов, заглавные. */
export function normalizeCode(raw) {
  return String(raw ?? '').toUpperCase().replace(/[\s-]/g, '');
}

export const groupCode = (code) => code.match(/.{1,4}/g).join(' ');

export function hashCode(pepper, code) {
  return createHmac('sha256', pepper).update(normalizeCode(code)).digest('hex');
}

export const isCodeShape = (raw) => new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`).test(normalizeCode(raw));
