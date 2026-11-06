import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv } from 'node:crypto';
import { aesCmac, checkSdm, createTagVerifier, signTag } from '../src/tag/sdm.js';

const h = (s) => Buffer.from(s, 'hex');

test('AES-CMAC: векторы RFC 4493', () => {
  const key = h('2b7e151628aed2a6abf7158809cf4f3c');
  assert.equal(aesCmac(key, Buffer.alloc(0)).toString('hex'), 'bb1d6929e95937287fa37d129b756746');
  assert.equal(aesCmac(key, h('6bc1bee22e409f96e93d7e117393172a')).toString('hex'), '070a16b46b4d4144f79bdd9dd04a287c');
  const m40 = h('6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e5130c81c46a35ce411');
  assert.equal(aesCmac(key, m40).toString('hex'), 'dfa66747de9ae63030ca32611497c827');
});

// Метка собирается теми же примитивами, но по описанию NXP: PICCData = C7 | UID | счётчик (младший байт первым).
function makeTag(key, uid, counter) {
  const plain = Buffer.concat([Buffer.from([0xc7]), h(uid), Buffer.from([counter & 255, (counter >> 8) & 255, (counter >> 16) & 255]), Buffer.alloc(5)]);
  const c = createCipheriv('aes-128-cbc', key, Buffer.alloc(16)); c.setAutoPadding(false);
  const picc = Buffer.concat([c.update(plain), c.final()]);
  const sv = Buffer.concat([h('3cc300010080'), h(uid), plain.subarray(8, 11)]);
  const full = aesCmac(aesCmac(key, sv), Buffer.alloc(0));
  const cmac = Buffer.from([1, 3, 5, 7, 9, 11, 13, 15].map(i => full[i]));
  return { picc: picc.toString('hex'), cmac: cmac.toString('hex') };
}

test('SDM: верная метка даёт UID и счётчик', () => {
  const key = h('00112233445566778899aabbccddeeff');
  const tag = makeTag(key, '04958caa5c5e80', 70000);
  assert.deepEqual(checkSdm({ metaKey: key }, tag), { ok: true, uid: '04958caa5c5e80', counter: 70000 });
});

test('SDM: подделка, чужой ключ и мусор отклоняются', () => {
  const key = h('00112233445566778899aabbccddeeff');
  const tag = makeTag(key, '04958caa5c5e80', 5);
  const flipped = { ...tag, cmac: tag.cmac.replace(/.$/, c => (c === '0' ? '1' : '0')) };
  assert.equal(checkSdm({ metaKey: key }, flipped).ok, false);
  assert.equal(checkSdm({ metaKey: Buffer.alloc(16) }, tag).ok, false);
  assert.equal(checkSdm({ metaKey: key }, { picc: 'zz', cmac: '00' }).ok, false);
  assert.equal(checkSdm({ metaKey: key }, {}).ok, false);
});

test('createTagVerifier: ключ обязателен и должен быть 16 байт в hex', () => {
  assert.throws(() => createTagVerifier({}), /bad-tag-key/);
  assert.throws(() => createTagVerifier({ metaKey: '1234' }), /bad-tag-key/);
  const key = '00112233445566778899aabbccddeeff';
  const verify = createTagVerifier({ metaKey: key });
  assert.equal(verify(makeTag(h(key), '04958caa5c5e80', 1)).ok, true);
});

test('signTag (демо-касание): собранная ссылка совпадает с независимой сборкой теста и проходит проверку; чужой ключ и счётчик не подходят', () => {
  const key = '00112233445566778899aabbccddeeff';
  const verify = createTagVerifier({ metaKey: key });
  const t = signTag({ metaKey: key }, { uid: '04a1b2c3d4e5f6', counter: 70000 });
  assert.deepEqual(t, makeTag(h(key), '04a1b2c3d4e5f6', 70000));
  assert.deepEqual(verify(t), { ok: true, uid: '04a1b2c3d4e5f6', counter: 70000 });
  assert.equal(createTagVerifier({ metaKey: 'ffeeddccbbaa99887766554433221100' })(t).ok, false);
  assert.throws(() => signTag({ metaKey: key }, { uid: '12', counter: 1 }), /bad-tag-input/);
});
