// Демо-данные для показа кабинета: node src/cli/seed-demo.js [путь к базе]  (по умолчанию demo.db рядом с проектом).
// Настоящую luna.db не трогает: если файл уже есть, пересоздаёт его с нуля. Все данные выдуманные, пароли тестовые (только для localhost).
// Время идёт по дням от -140 до сегодня, и каждое действие пишется «тогдашним» временем, поэтому склад, отчёты и рейтинг сходятся сами.

import { existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, scryptSync } from 'node:crypto';
import { openDb, addSeason, createPlayer, createStampRequest, confirmRequest } from '../db/store.js';
import { createOwner, audit } from '../db/owner.js';
import { inviteUser } from '../db/users.js';
import { addBarista, createPairingCode, pairDevice } from '../db/auth.js';
import { createSupplier, createItem, openingBalance, receiveDelivery, writeOff, balance } from '../db/stock.js';
import { createSemi, createMenuItem, addSize, setLines, createModifier } from '../db/recipes.js';
import { produce } from '../db/production.js';
import { recordShift } from '../db/shifts.js';
import { closeSeason } from '../db/season-end.js';
import { setTeam } from '../db/teams.js';
import { issueReward } from '../db/rewards.js';

export const DEMO_OWNER = { login: 'demo-owner', password: 'luna-demo-2026' };
export const DEMO_MANAGER = { login: 'demo-manager', password: 'luna-manager-2026', name: 'Анна Смирнова' };
export const DEMO_BARISTA = { name: 'Мария', pin: '123400' };

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY = 86_400_000, TZ = 5 * 3_600_000;
const dayIso = (ms) => new Date(ms + TZ).toISOString().slice(0, 10);
const at = (iso, hh, mm = 0) => Date.parse(`${iso}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:00`);

// Предсказуемые «случайные» числа: повторный запуск даёт ту же базу.
let seed = 20261105;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));

const passHash = (pw) => { const salt = randomBytes(16); return salt.toString('hex') + '$' + scryptSync(pw, salt, 32).toString('hex'); };

export function seedDemo(path) {
  for (const f of [path, path + '-wal', path + '-shm']) if (existsSync(f)) rmSync(f);
  const db = openDb(path);
  const real = Date.now();
  const todayMs = real;                    // последний день — сегодняшний
  const days = Array.from({ length: 141 }, (_, i) => dayIso(todayMs - (140 - i) * DAY));
  const t0 = at(days[0], 9);

  // ── Пользователи кабинета и «Стойка» ──
  const ownerId = createOwner(db, { ...DEMO_OWNER, now: t0 });
  const inv = inviteUser(db, { name: DEMO_MANAGER.name, login: DEMO_MANAGER.login, ownerId, now: t0 });
  db.prepare('UPDATE owners SET pass_hash = ?, must_change = 0, invite_until = NULL, last_login = ? WHERE id = ?').run(passHash(DEMO_MANAGER.password), real - 3 * 3_600_000, inv.id);
  const baristas = [addBarista(db, DEMO_BARISTA), addBarista(db, { name: 'Игорь', pin: '432100' })];
  pairDevice(db, { code: createPairingCode(db, { now: t0 }), name: 'Планшет на стойке', now: t0 });

  // ── Склад ──
  const sup = {
    coffee: createSupplier(db, { name: 'Обжарка «Зерно»', now: t0 }), milk: createSupplier(db, { name: 'Молочный двор', now: t0 }),
    opt: createSupplier(db, { name: 'ГорОпт', now: t0 }), bake: createSupplier(db, { name: 'Пекарня №3', now: t0 }),
  };
  const base = { lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
  const mk = (name, unit, pack, packPrice, s, extra = {}) => createItem(db, { ...base, name, category: extra.category ?? 'liquid', unit, pack, packPrice, supplierId: sup[s], ...extra }, t0);
  const I = {
    beans: mk('Кофе в зёрнах, эспрессо-смесь', 'g', 1000, 1650, 'coffee', { category: 'food', lossPct: 2, min: 2000, weekNorm: 3500, minOrder: 1 }),
    beansF: mk('Кофе в зёрнах, фильтр', 'g', 1000, 1900, 'coffee', { category: 'food', min: 500, weekNorm: 700 }),
    milk: mk('Молоко 3,2%', 'ml', 1000, 98, 'milk', { shelfDays: 7, min: 10_000, weekNorm: 38_000, minOrder: 6 }),
    oat: mk('Овсяное молоко', 'ml', 1000, 210, 'opt', { shelfDays: 90, min: 3000, weekNorm: 6000, minOrder: 6 }),
    cream: mk('Сливки 33%', 'ml', 1000, 420, 'milk', { shelfDays: 10, min: 1000, weekNorm: 2500 }),
    water: mk('Вода питьевая', 'ml', 5000, 120, 'opt', { category: 'other', min: 10_000 }),
    cocoa: mk('Какао-порошок', 'g', 1000, 780, 'opt', { category: 'food', min: 300, weekNorm: 600 }),
    choco: mk('Шоколад тёмный', 'g', 1000, 1100, 'opt', { category: 'food', min: 300, weekNorm: 500 }),
    sugar: mk('Сахар', 'g', 1000, 80, 'opt', { category: 'food', min: 500, weekNorm: 800 }),
    caramel: mk('Сироп «Солёная карамель»', 'ml', 1000, 560, 'opt', { shelfDays: 365, min: 300, weekNorm: 450 }),
    vanilla: mk('Сироп «Ваниль»', 'ml', 1000, 540, 'opt', { shelfDays: 365, min: 300, weekNorm: 400 }),
    pistachio: mk('Сироп «Фисташка»', 'ml', 1000, 640, 'opt', { shelfDays: 365, min: 300, weekNorm: 250 }),
    tea: mk('Чай чёрный листовой', 'g', 500, 690, 'opt', { category: 'food', min: 100, weekNorm: 150 }),
    matcha: mk('Матча', 'g', 100, 1450, 'opt', { category: 'food', min: 50, weekNorm: 80 }),
    croissant: mk('Круассан заморозка', 'pcs', 24, 1320, 'bake', { category: 'food', shelfDays: 60, min: 10, weekNorm: 40 }),
    cheesecake: mk('Чизкейк', 'pcs', 8, 1760, 'bake', { category: 'food', shelfDays: 4, min: 3, weekNorm: 16 }),
    brownie: mk('Брауни', 'pcs', 12, 1080, 'bake', { category: 'food', shelfDays: 5, min: 4, weekNorm: 14 }),
    cup300: mk('Стакан 300 мл', 'pcs', 50, 450, 'opt', { category: 'household', min: 100, weekNorm: 280 }),
    cup400: mk('Стакан 400 мл', 'pcs', 50, 520, 'opt', { category: 'household', min: 100, weekNorm: 240 }),
    lid: mk('Крышка', 'pcs', 100, 480, 'opt', { category: 'household', min: 150, weekNorm: 520 }),
    napkin: mk('Салфетки', 'pcs', 500, 190, 'opt', { category: 'household', min: 300 }),
    filter: mk('Фильтры для воронки', 'pcs', 100, 350, 'opt', { category: 'household', min: 50, weekNorm: 40 }),
    cleaner: mk('Средство для кофемашины', 'g', 1000, 1250, 'opt', { category: 'other', min: 200 }),
  };
  const rec = (name) => ({ kind: 'item', ref: I[name] });

  // Полуфабрикат: шоколадный сироп (варим партиями).
  const syrup = createSemi(db, { name: 'Шоколадный соус', unit: 'ml', yield: 1000, lines: [
    { kind: 'item', ref: I.cocoa, qty: 150 }, { kind: 'item', ref: I.sugar, qty: 250 }, { kind: 'item', ref: I.water, qty: 700 }, { kind: 'item', ref: I.choco, qty: 100 },
  ] }, t0).id;

  // ── Меню и техкарты ──
  const L = (name, qty) => ({ ...rec(name), qty });
  const cup = (v) => [L(v === 300 ? 'cup300' : 'cup400', 1), L('lid', 1)];
  const drink = (name, section, vols, make) => {
    const m = createMenuItem(db, { name, section, volume: vols[0][0], price: vols[0][1] }, t0);
    const sizes = [m.sizeId];
    for (const [v, p] of vols.slice(1)) sizes.push(addSize(db, m.id, { volume: v, price: p }).sizeId);
    vols.forEach(([v], i) => setLines(db, sizes[i], 1, [...make(v === 300 ? 1 : 1.3), ...cup(v)]));
    return { id: m.id, sizes };
  };
  const q = (n, k) => Math.round(n * k);
  const espresso = drink('Эспрессо', 'coffee', [[300, 150]], () => [L('beans', 9), L('water', 30)].slice(0, 1).concat([{ ...rec('water'), qty: 40 }]));
  const americano = drink('Американо', 'coffee', [[300, 170], [400, 200]], k => [L('beans', q(18, 1)), { ...rec('water'), qty: q(250, k) }]);
  const cappuccino = drink('Капучино', 'coffee', [[300, 230], [400, 270]], k => [L('beans', 18), { ...rec('milk'), qty: q(180, k) }]);
  const latte = drink('Латте', 'coffee', [[300, 250], [400, 290]], k => [L('beans', 18), { ...rec('milk'), qty: q(230, k) }]);
  const flat = drink('Флэт уайт', 'coffee', [[300, 270]], () => [L('beans', 20), { ...rec('milk'), qty: 150 }]);
  const filter = drink('Фильтр-кофе', 'coffee', [[300, 190]], () => [L('beansF', 15), { ...rec('water'), qty: 280 }, L('filter', 1)]);
  const mocha = drink('Мокка', 'signature', [[300, 290], [400, 330]], k => [L('beans', 18), { ...rec('milk'), qty: q(190, k) }, { kind: 'semi', ref: syrup, qty: q(30, k) }]);
  const caramel = drink('Солёная карамель', 'signature', [[300, 310], [400, 350]], k => [L('beans', 18), { ...rec('milk'), qty: q(200, k) }, { ...rec('caramel'), qty: q(25, k) }]);
  const pistachio = drink('Фисташковый латте', 'signature', [[300, 330], [400, 370]], k => [L('beans', 18), { ...rec('milk'), qty: q(200, k) }, { ...rec('pistachio'), qty: q(25, k) }, { ...rec('cream'), qty: 20 }]);
  const cocoa = drink('Какао', 'noncoffee', [[300, 220], [400, 260]], k => [{ ...rec('milk'), qty: q(230, k) }, { ...rec('cocoa'), qty: q(20, k) }, { ...rec('sugar'), qty: 10 }]);
  const matcha = drink('Матча-латте', 'noncoffee', [[300, 310], [400, 350]], k => [{ ...rec('matcha'), qty: q(4, k) }, { ...rec('milk'), qty: q(220, k) }]);
  const tea = drink('Чай чёрный', 'noncoffee', [[300, 160], [400, 190]], k => [{ ...rec('tea'), qty: q(4, k) }, { ...rec('water'), qty: q(280, k) }]);
  const dessert = (name, price, item) => { const m = createMenuItem(db, { name, section: 'desserts', volume: null, price }, t0); setLines(db, m.sizeId, 1, [{ ...rec(item), qty: 1 }, L('napkin', 1)]); return { id: m.id, sizes: [m.sizeId] }; };
  const croissant = dessert('Круассан', 150, 'croissant');
  const cheesecake = dessert('Чизкейк', 280, 'cheesecake');
  const brownie = dessert('Брауни', 210, 'brownie');

  // Добавки
  const mods = {};
  for (const [m, name] of [[cappuccino, 'cap'], [latte, 'lat'], [flat, 'flat'], [mocha, 'moc']]) {
    mods[name + 'Oat'] = createModifier(db, m.id, { name: 'Овсяное молоко', kind: 'swap', from: rec('milk'), to: rec('oat'), plus: 60 }, t0).id;
  }
  const extras = [];
  for (const m of [cappuccino, latte, americano, flat]) extras.push(createModifier(db, m.id, { name: 'Ваниль', kind: 'add', to: { ...rec('vanilla') }, qty: 15, plus: 40 }, t0).id);
  const shot = createModifier(db, americano.id, { name: 'Двойной эспрессо', kind: 'add', to: rec('beans'), qty: 9, plus: 50 }, t0).id;

  // ── Сезоны (прошлый уже закрыт, текущий идёт) ──
  const s1 = addSeason(db, { startsAt: at(days[0], 0), endsAt: at(days[84], 0) });
  const s2 = addSeason(db, { startsAt: at(days[85], 0), endsAt: at(dayIso(todayMs + 40 * DAY), 0) });

  // ── Гости ──
  const nicks = ['Лунатик', 'Кофеман', 'Звёздочка', 'Ночной_кот', 'Полнолуние', 'Эспрессо', 'Метеорит', 'Орион', 'Сатурн', 'Комета', 'Капучино', 'Астра', 'Мокка', 'Галактика', 'Рассвет', 'Тиамат', 'Луноход', 'Облако'];
  const players = [];
  const stats = { req: 0, ok: 0 };

  const sizesAll = [espresso, americano, cappuccino, latte, flat, filter, mocha, caramel, pistachio, cocoa, matcha, tea, croissant, cheesecake, brownie];
  const weights = [3, 6, 9, 10, 4, 3, 5, 5, 4, 3, 3, 3, 4, 3, 3];
  const sizeList = sizesAll.flatMap((m, i) => m.sizes.map(s => ({ m, s, w: weights[i] })));
  const pickSize = () => { const tot = sizeList.reduce((a, x) => a + x.w, 0); let r = rnd() * tot; for (const x of sizeList) { r -= x.w; if (r <= 0) return x; } return sizeList[0]; };
  const modsOf = { [cappuccino.sizes[0]]: mods.capOat, [latte.sizes[0]]: mods.latOat, [flat.sizes[0]]: mods.flatOat, [mocha.sizes[0]]: mods.mocOat };

  const rewardsToIssue = [];
  for (let di = 0; di < days.length; di++) {
    const iso = days[di], morning = at(iso, 9, 5), midday = at(iso, 13, 30), evening = Math.min(at(iso, 21, 0), real);
    const isToday = di === days.length - 1;
    const stockPhase = di >= 98;                   // склад, смены и закупка — последние 6 недель

    // Новые гости
    if (players.length < nicks.length && (di % 7 === 0 || di === 1)) {
      for (let k = 0; k < (di === 0 ? 4 : 3) && players.length < nicks.length; k++) {
        const p = createPlayer(db, { nick: nicks[players.length], now: morning });
        players.push({ ...p, since: di });
        try { setTeam(db, { playerId: p.id, team: players.length % 5 + 1, now: morning }); } catch { /* созвездия: окно выбора может быть закрыто */ }
      }
    }

    // Склад: начальные остатки, затем поставки раз в неделю и молоко дважды
    if (di === 98) {
      const start = { beans: 6000, beansF: 1000, milk: 30_000, oat: 9000, cream: 3000, water: 25_000, cocoa: 1500, choco: 1200, sugar: 3000, caramel: 1500, vanilla: 1500, pistachio: 900, tea: 500, matcha: 200, croissant: 24, cheesecake: 8, brownie: 12, cup300: 300, cup400: 250, lid: 600, napkin: 1000, filter: 150, cleaner: 800 };
      const unitPrice = (n) => { const r = db.prepare('SELECT pack_price, pack_milli FROM stock_items WHERE id = ?').get(I[n]); return Number(r.pack_price) / 100 / (Number(r.pack_milli) / 1000); };
      for (const [n, qty] of Object.entries(start)) openingBalance(db, { item: I[n], qty, price: unitPrice(n) }, { ownerId, now: morning });
      try { produce(db, { semi: syrup }, { ownerId, now: morning }); } catch { /* нет цены */ }
    }
    if (stockPhase && di > 98) {
      const wd = (di - 98) % 7;
      const deliver = (s, lines, invoice) => receiveDelivery(db, { date: iso, supplierId: sup[s], invoice, lines }, { ownerId, now: midday });
      const jitter = (p) => Math.round(p * (1 + (rnd() - 0.5) * 0.08) * 100) / 100;
      const price = (n) => Number(db.prepare('SELECT pack_price FROM stock_items WHERE id = ?').get(I[n]).pack_price) / 100;
      const line = (n, packs, k = 1) => ({ item: I[n], packs, price: jitter(price(n) * k) });
      if (wd === 1 || wd === 4) deliver('milk', [line('milk', 24), line('cream', 3)], `М-${1000 + di}`);
      if (wd === 2) deliver('coffee', [line('beans', 4), line('beansF', 1, 1.05)], `З-${200 + di}`);
      if (wd === 3) deliver('bake', [line('croissant', 1), line('cheesecake', 2), line('brownie', 1)], `П-${300 + di}`);
      if (wd === 5) deliver('opt', [line('oat', 6), line('cup300', 4), line('cup400', 3), line('lid', 6), line('sugar', 2), line('cocoa', 1), line('caramel', 1, di > 125 ? 1.45 : 1), line('water', 4), line('pistachio', 1), line('matcha', 1), line('tea', 1)], `О-${400 + di}`);   // сироп подорожал: «скачок цены» в журнале
      if (wd === 6 && di % 14 === 6) { try { produce(db, { semi: syrup }, { ownerId, now: midday }); } catch { /* пропуск */ } }
      if (wd === 3 && di % 14 === 3 && balance(db, I.brownie) > 6_000) writeOff(db, { item: I.brownie, qty: 2, date: iso, reason: 'expired' }, { ownerId, now: evening });
      if (wd === 5 && balance(db, I.milk) > 20_000_000) writeOff(db, { item: I.milk, qty: 1000, date: iso, reason: 'defect' }, { ownerId, now: evening });
    }

    // Смена: 40–110 порций в день, по выходным больше
    if (stockPhase) {
      const dow = new Date(at(iso, 12)).getUTCDay();
      const total = between(24, 42) + (dow === 0 || dow === 6 ? 14 : 0);
      const counts = new Map();
      for (let n = 0; n < total; n++) { const x = pickSize(); counts.set(x.s, (counts.get(x.s) ?? 0) + 1); }
      const lines = [...counts].map(([size, qty]) => {
        const line = { size, qty };
        const mo = modsOf[size];
        if (mo) line.mods = [{ id: mo, count: Math.max(1, Math.round(qty * 0.25)) }];
        return line;
      });
      try { recordShift(db, { date: iso, lines, revenue: null, comment: dow === 6 ? 'Субботний наплыв' : null }, { ownerId, now: evening }); }
      catch (e) { console.warn(`Смена ${iso} пропущена: ${e.message}`); }
    }

    // Штампы
    if (di >= 1) {
      const seasonId = di < 85 ? s1 : s2;
      const active = players.filter(p => p.since < di);
      for (const p of active) {
        const freq = 0.15 + (p.id % 5) * 0.12;
        if (rnd() > freq) continue;
        const when = at(iso, between(8, 19), between(0, 55));
        const t = Math.min(when, real - 60_000);
        stats.req++;
        const rq = createStampRequest(db, { playerId: p.id, now: t });
        const res = confirmRequest(db, { requestId: rq.id, baristaId: pick(baristas), now: t + 45_000 });
        if (res.ok) stats.ok++;
      }
      void seasonId;
    }

    // Закрыть прошлый сезон на следующий день после конца
    if (di === 85) closeSeason(db, s1, { now: at(iso, 0, 5), by: 'date' });
    // Выдача части накопленных наград
    if (di % 6 === 0 && di > 10) rewardsToIssue.push(di);
    if (rewardsToIssue.length && di % 6 === 3) {
      const t = Math.min(at(iso, 15, 0), real);
      const list = db.prepare("SELECT id FROM rewards WHERE status = 'waiting' AND expires_at > ? ORDER BY id LIMIT 2").all(t);
      for (const r of list) { try { issueReward(db, { rewardId: Number(r.id), baristaId: baristas[0], now: t, skip: true }); } catch { /* пропуск */ } }
    }
    void isToday;
  }

  // Несколько позиций «на исходе» (владелец поднял минимум), чтобы работали «Закупка» и подсветка склада.
  for (const [n, min] of [['caramel', 2000], ['filter', 140], ['tea', 800], ['cup400', 400]]) db.prepare('UPDATE stock_items SET min_milli = ? WHERE id = ?').run(min * 1000, I[n]);
  // Журнал действий владельца: серверные маршруты пишут его сами, здесь — несколько записей для показа.
  const journal = [[130, 'login', null, null], [112, 'menu-price', 'Латте 300 мл', '240 → 250 ₽'], [98, 'stock-opening', 'Начальные остатки', '23 позиции'], [84, 'season-close', 'Сезон 1', 'закрыт по дате'],
    [60, 'login', null, null], [41, 'menu-price', 'Фисташковый латте 300 мл', '320 → 330 ₽'], [20, 'login', null, null], [9, 'stock-delivery', 'Поставка О-' + (400 + 131), 'Сироп «Солёная карамель»: цена выросла'], [2, 'login', null, null]];
  for (const [ago, action, target, detail] of journal) audit(db, { now: at(days[140 - ago], 10), ownerId, action, target, detail });

  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const count = (sql) => Number(db.prepare(sql).get().n);
  const summary = {
    игроки: count('SELECT COUNT(*) n FROM players'), штампы: count('SELECT COUNT(*) n FROM stamps'), награды: count('SELECT COUNT(*) n FROM rewards'),
    позиции_склада: count('SELECT COUNT(*) n FROM stock_items'), поставки: count('SELECT COUNT(*) n FROM stock_deliveries'), смены: count('SELECT COUNT(*) n FROM shifts'),
    позиции_меню: count('SELECT COUNT(*) n FROM menu_items'), сезоны: count('SELECT COUNT(*) n FROM seasons'), заявки_всего: stats.req, штампов_поставлено: stats.ok,
  };
  db.close();
  return summary;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const path = process.argv[2] || join(root, 'demo.db');
  if (/luna\.db$/i.test(path)) { console.error('Это настоящая база: сидер её не трогает.'); process.exit(2); }
  console.log(seedDemo(path));
  console.log(`Демо-база готова: ${path}`);
}
