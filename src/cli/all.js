// Общий прототип на localhost:3020 (только для разработки): гость, «Стойка» бариста и кабинет владельца — три рамки iPhone 16 рядом,
// один сервер и одна демо-база demo.db, поэтому данные между «устройствами» ходят так же, как в жизни.
//   node --no-warnings src/cli/all.js [--reset]
// Физически невозможное эмулируют служебные адреса /dev/* (только localhost): касание метки (подписанная ссылка с тестовым ключом),
// выпуск кода привязки «Стойки». Тестовые ключи и пароли годятся только для localhost; настоящая luna.db не используется.
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDemo, DEMO_OWNER, DEMO_MANAGER, DEMO_BARISTA } from './seed-demo.js';
import { openDb } from '../db/store.js';
import { createApi } from '../api/server.js';
import { createStatic } from '../api/static.js';
import { createTagVerifier, signTag } from '../tag/sdm.js';
import { createPairingCode } from '../db/auth.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const path = join(root, 'demo.db');
if (process.argv.includes('--reset') || !existsSync(path)) { console.log('Готовлю демо-данные…'); console.log(seedDemo(path)); }

process.env.OWNER_KEY ||= 'demo-owner-key';
process.env.ROOT_PAGE = '/all';
const PEPPER = process.env.RECOVERY_PEPPER || 'demo-pepper';
const KEYS = { metaKey: '00112233445566778899aabbccddeeff' }; // тестовый ключ метки, только для localhost
const UID = '04a1b2c3d4e5f6';
const db = openDb(path);
const base = createStatic(root);

let lastLink = null;
const nextCounter = () => {
  const top = Number(db.prepare('SELECT MAX(counter) AS m FROM tag_links WHERE uid = ?').get(UID).m ?? 0);
  return Math.max(top, lastLink?.counter ?? 0) + 1;
};
const local = (h = '') => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h);

function serveStatic(req, res, p) {
  if (!p.startsWith('/dev/')) return base(req, res, p);
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
  if (!local(req.headers.host)) return send(404, { error: 'not-found' });
  const u = new URL(req.url, 'http://x');
  if (p === '/dev/tag-link') { // касание метки: новая ссылка с растущим счётчиком; replay=1 повторяет прошлую (проверка «ссылка уже использована»)
    if (u.searchParams.get('replay') !== '1' || !lastLink) { const counter = nextCounter(); lastLink = { counter, ...signTag(KEYS, { uid: UID, counter }) }; }
    return send(200, { url: `/t?e=${lastLink.picc}&c=${lastLink.cmac}&frame=1`, counter: lastLink.counter });
  }
  if (p === '/dev/pair-code') return send(200, { code: createPairingCode(db, { now: Date.now() }) });
  if (p === '/dev/info') return send(200, { owner: DEMO_OWNER, manager: { login: DEMO_MANAGER.login, password: DEMO_MANAGER.password }, barista: DEMO_BARISTA });
  return send(404, { error: 'not-found' });
}

const server = createApi({ db, verifyTag: createTagVerifier(KEYS), serveStatic, pepper: PEPPER });
const port = Number(process.env.PORT) || 3020;
server.listen(port, () => {
  console.log(`Общий прототип: http://localhost:${port}/ (гость · «Стойка» · кабинет в рамках iPhone 16)`);
  console.log(`Владелец: ${DEMO_OWNER.login} / ${DEMO_OWNER.password}; бариста ${DEMO_BARISTA.name}, PIN ${DEMO_BARISTA.pin}`);
});
