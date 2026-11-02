// Создание владельца кабинета: node src/cli/create-owner.js <логин>
// Пароль вводится в терминале без показа и нигде не печатается и не попадает в историю команд.

import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../db/store.js';
import { createOwner, MIN_PASSWORD, passwordOk } from '../db/owner.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const login = process.argv[2];
if (!login) { console.error('Использование: node src/cli/create-owner.js <логин>'); process.exit(2); }
if (!process.stdin.isTTY) { console.error('Нужен терминал: пароль вводится вручную.'); process.exit(2); }

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
// Пока идёт ввод пароля, символы не выводятся.
let muted = false;
const write = rl._writeToOutput.bind(rl);
rl._writeToOutput = (s) => { if (!muted) write(s); };
const ask = (q) => new Promise((resolve) => { process.stdout.write(q); muted = true; rl.question('', (a) => { muted = false; process.stdout.write('\n'); resolve(a); }); });

const pw = await ask(`Пароль (не короче ${MIN_PASSWORD} знаков): `);
const again = await ask('Ещё раз: ');
rl.close();
if (pw !== again) { console.error('Пароли не совпали.'); process.exit(1); }
if (!passwordOk(pw)) { console.error(`Пароль короче ${MIN_PASSWORD} знаков.`); process.exit(1); }

const db = openDb(process.env.DB_PATH || join(root, 'luna.db'));
try { createOwner(db, { login, password: pw, now: Date.now() }); }
catch (e) { console.error(/UNIQUE/.test(String(e.message)) ? 'Такой логин уже есть.' : e.message === 'bad-login' ? 'Логин: 3–40 знаков (буквы, цифры, . _ @ -).' : e.message); process.exit(1); }
console.log('Владелец создан: ' + login);
