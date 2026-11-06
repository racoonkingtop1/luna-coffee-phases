// Демо-серверы на одной демо-базе demo.db (настоящая luna.db не используется, ключи тестовые, только для localhost):
//   node src/cli/demo.js          кабинет владельца на :3005 (корень ведёт в /cabinet)
//   node src/cli/demo.js --guest  клиентская часть на :3000 (корень открывает рамку iPhone 16 с панелями)
//   node src/cli/demo.js --stand  «Стойка» бариста на :3010 (корень ведёт в /stand)
//   --reset пересоздаёт данные (серверы при этом должны быть остановлены).
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDemo, DEMO_OWNER, DEMO_MANAGER, DEMO_BARISTA } from './seed-demo.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const path = join(root, 'demo.db');
const guest = process.argv.includes('--guest');
if (process.argv.includes('--reset') || !existsSync(path)) { console.log('Готовлю демо-данные…'); console.log(seedDemo(path)); }

const stand = process.argv.includes('--stand');
process.env.PORT = process.env.PORT || (guest ? '3000' : stand ? '3010' : '3005');
process.env.DB_PATH = path;
process.env.OWNER_KEY ||= 'demo-owner-key';
process.env.RECOVERY_PEPPER ||= 'demo-pepper';
if (!guest) process.env.ROOT_PAGE = stand ? '/stand' : '/cabinet';
await import('../index.js');
const base = `http://localhost:${process.env.PORT}`;
if (guest) console.log(`Клиентская часть: ${base}/ (рамка iPhone 16, панели состояний по бокам)`);
else if (stand) console.log(`«Стойка» бариста: ${base}/stand (бариста ${DEMO_BARISTA.name}, PIN ${DEMO_BARISTA.pin}; код привязки выпускается в кабинете)`);
else {
  console.log(`Кабинет: ${base}/cabinet`);
  console.log(`Владелец: ${DEMO_OWNER.login} / ${DEMO_OWNER.password}; управляющий: ${DEMO_MANAGER.login} / ${DEMO_MANAGER.password}`);
  console.log(`«Стойка»: ${base}/stand (бариста ${DEMO_BARISTA.name}, PIN ${DEMO_BARISTA.pin}; код привязки выпускается в кабинете)`);
}
