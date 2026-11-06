// Проверка подписи метки NTAG 424 DNA (SDM): расшифровка PICCData и проверка CMAC. Только node:crypto.
// Ссылка метки несёт два поля: picc (16 байт, AES-128-CBC) и cmac (8 байт). Оба в hex.
// Ключи метки (по умолчанию одинаковые) задаёт владелец; в код они не попадают.

import { createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto';

const ZERO_IV = Buffer.alloc(16);
const RB = 0x87;

function encryptBlock(key, block) {
  const c = createCipheriv('aes-128-ecb', key, null);
  c.setAutoPadding(false);
  return Buffer.concat([c.update(block), c.final()]);
}

function shiftLeft(buf) {
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = ((buf[i] << 1) & 0xff) | (i + 1 < buf.length ? buf[i + 1] >> 7 : 0);
  return out;
}

/** AES-CMAC по RFC 4493, ключ 16 байт. */
export function aesCmac(key, message) {
  const l = encryptBlock(key, Buffer.alloc(16));
  const k1 = shiftLeft(l); if (l[0] & 0x80) k1[15] ^= RB;
  const k2 = shiftLeft(k1); if (k1[0] & 0x80) k2[15] ^= RB;

  const n = Math.max(1, Math.ceil(message.length / 16));
  const complete = message.length > 0 && message.length % 16 === 0;
  const last = Buffer.alloc(16);
  if (complete) {
    message.copy(last, 0, (n - 1) * 16);
    for (let i = 0; i < 16; i++) last[i] ^= k1[i];
  } else {
    const tail = message.subarray((n - 1) * 16);
    tail.copy(last);
    last[tail.length] = 0x80;
    for (let i = 0; i < 16; i++) last[i] ^= k2[i];
  }
  let x = Buffer.alloc(16);
  for (let b = 0; b < n - 1; b++) {
    const y = Buffer.from(x);
    for (let i = 0; i < 16; i++) y[i] ^= message[b * 16 + i];
    x = encryptBlock(key, y);
  }
  for (let i = 0; i < 16; i++) last[i] ^= x[i];
  return encryptBlock(key, last);
}

const HEX = /^[0-9a-fA-F]+$/;
const hex = (s, bytes) => (typeof s === 'string' && s.length === bytes * 2 && HEX.test(s) ? Buffer.from(s, 'hex') : null);

/**
 * Проверка одного касания. Возвращает { ok:true, uid, counter } или { ok:false }.
 * Счётчик на повтор проверяет вызывающий (acceptTagCounter), здесь только подпись.
 */
export function checkSdm({ metaKey, fileKey = metaKey }, { picc, cmac }) {
  const enc = hex(picc, 16), mac = hex(cmac, 8);
  if (!enc || !mac) return { ok: false };

  const d = createDecipheriv('aes-128-cbc', metaKey, ZERO_IV);
  d.setAutoPadding(false);
  const plain = Buffer.concat([d.update(enc), d.final()]);
  if ((plain[0] & 0xc0) !== 0xc0) return { ok: false };      // нет UID и счётчика в PICCData
  if ((plain[0] & 0x0f) !== 7) return { ok: false };          // ожидаем 7-байтный UID
  const uid = plain.subarray(1, 8);
  const ctr = plain.subarray(8, 11);                          // младший байт первым

  const sv = Buffer.concat([Buffer.from([0x3c, 0xc3, 0x00, 0x01, 0x00, 0x80]), uid, ctr]);
  const session = aesCmac(fileKey, sv);
  const full = aesCmac(session, Buffer.alloc(0));
  const want = Buffer.from([1, 3, 5, 7, 9, 11, 13, 15].map(i => full[i])); // в метку попадают нечётные байты
  if (!timingSafeEqual(want, mac)) return { ok: false };

  return { ok: true, uid: uid.toString('hex'), counter: ctr[0] | (ctr[1] << 8) | (ctr[2] << 16) };
}

/**
 * Только для демо на localhost: собирает подписанное касание метки (picc и cmac), которое checkSdm примет.
 * Так в общем прототипе работает кнопка «Коснуться метки»; на настоящем сервере метку подписывает чип.
 */
export function signTag(keys, { uid, counter }) {
  const metaKey = hex(keys?.metaKey, 16);
  const fileKey = keys?.fileKey ? hex(keys.fileKey, 16) : metaKey;
  const id = hex(uid, 7);
  if (!metaKey || !fileKey || !id) throw new Error('bad-tag-input');
  const plain = Buffer.alloc(16);
  plain[0] = 0xc7;
  id.copy(plain, 1);
  plain[8] = counter & 0xff; plain[9] = (counter >> 8) & 0xff; plain[10] = (counter >> 16) & 0xff;
  const c = createCipheriv('aes-128-cbc', metaKey, ZERO_IV);
  c.setAutoPadding(false);
  const picc = Buffer.concat([c.update(plain), c.final()]);
  const sv = Buffer.concat([Buffer.from([0x3c, 0xc3, 0x00, 0x01, 0x00, 0x80]), id, plain.subarray(8, 11)]);
  const full = aesCmac(aesCmac(fileKey, sv), Buffer.alloc(0));
  const cmac = Buffer.from([1, 3, 5, 7, 9, 11, 13, 15].map(i => full[i]));
  return { picc: picc.toString('hex'), cmac: cmac.toString('hex') };
}

/** Готовая функция для createApi({ verifyTag }). */
export function createTagVerifier(keys) {
  const metaKey = hex(keys?.metaKey, 16);
  const fileKey = keys?.fileKey ? hex(keys.fileKey, 16) : metaKey;
  if (!metaKey || !fileKey) throw new Error('bad-tag-key');
  return (params) => checkSdm({ metaKey, fileKey }, params ?? {});
}
