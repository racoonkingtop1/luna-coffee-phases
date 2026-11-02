// Запуск сервера. Всё из окружения: PORT, DB_PATH, OWNER_KEY, TAG_META_KEY (hex, 16 байт), TAG_FILE_KEY (необязательно),
// RECOVERY_PEPPER (секретная строка для кодов восстановления; хранится вне базы, при смене старые коды перестают работать).
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from './db/store.js';
import { createApi } from './api/server.js';
import { createStatic } from './api/static.js';
import { createTagVerifier } from './tag/sdm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const verifyTag = env.TAG_META_KEY ? createTagVerifier({ metaKey: env.TAG_META_KEY, fileKey: env.TAG_FILE_KEY }) : null;
if (!verifyTag) console.warn('TAG_META_KEY не задан: касание метки отвечает 501.');
if (!env.OWNER_KEY) console.warn('OWNER_KEY не задан: владельческие запросы закрыты.');

if (!env.RECOVERY_PEPPER) console.warn('RECOVERY_PEPPER не задан: код восстановления не выдаётся, «Уже играл?» отвечает 501.');

const server = createApi({ db: openDb(env.DB_PATH || join(root, 'luna.db')), ownerKey: env.OWNER_KEY ?? '', verifyTag, serveStatic: createStatic(root), pepper: env.RECOVERY_PEPPER ?? '' });
const port = Number(env.PORT) || 3000;
server.listen(port, () => console.log(`Луна Кофе: http://localhost:${port}`));
