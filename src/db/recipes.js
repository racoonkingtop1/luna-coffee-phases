// Напитки (SPEC 14.8г-б, часть 6б): позиции меню, размеры с ценой, состав, полуфабрикаты, добавки, себестоимость и маржа.
// Количества — целые тысячные доли базовой единицы, деньги — копейки. Себестоимость считается в «нанокопейках» (1e-9 коп.) целыми числами
// и округляется до копейки один раз (половина вверх); цена за единицу не округляется (13.4).

import { transaction } from './tx.js';
import { getSetting } from './params.js';
import { nameKey, milli } from './num.js';

export const SECTIONS = ['coffee', 'noncoffee', 'signature', 'desserts', 'other'];
/** Вид позиции для наград (SPEC 14.8г-б): гость его не видит; по умолчанию выводится из раздела. */
export const ITEM_KINDS = ['drink', 'dessert', 'other'];
const DEFAULT_KIND = { coffee: 'drink', noncoffee: 'drink', signature: 'drink', desserts: 'dessert', other: 'other' };
export const VOLUMES = [300, 400];
const UNIT_LIST = ['g', 'ml', 'pcs'];
export const LIMITS = { name: 2, nameMax: 60, priceMax: 100_000, lines: 40, depth: 3 };
export const SHARE = { target: 30, crit: 45 };

const err = (code) => new Error(code);
const NANO = 1_000_000_000n;
const mulDivB = (a, b, d) => (BigInt(a) * BigInt(b) * 2n + BigInt(d)) / (BigInt(d) * 2n);
const kopOf = (nano) => Number(mulDivB(nano, 1, NANO));
const kopSigned = (nano) => (nano < 0n ? -kopOf(-nano) : kopOf(nano));
const r1 = (x) => Math.round(x * 10) / 10;

export function shareSettings(db) {
  const n = (key, d) => { const v = Number(getSetting(db, key, String(d))); return Number.isFinite(v) && v >= 1 && v <= 100 ? v : d; };
  return { target: n('target_share', SHARE.target), crit: n('crit_share', SHARE.crit) };
}

// ── Проверки полей ──────────────────────────────────────────────────────

function parseName(db, table, raw, exceptId = 0) {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < LIMITS.name || name.length > LIMITS.nameMax) throw err('bad-name');
  const key = nameKey(name);
  if (db.prepare(`SELECT 1 FROM ${table} WHERE name_key = ? AND archived = 0 AND id <> ?`).get(key, exceptId)) throw err('name-taken');
  return { name, key };
}
const parsePrice = (p) => { if (!Number.isInteger(p) || p < 0 || p > LIMITS.priceMax) throw err('bad-price'); return p * 100; };
const parseVolume = (v) => { if (v === null) return null; if (!VOLUMES.includes(v)) throw err('bad-volume'); return v; };
const parseSection = (s) => { if (!SECTIONS.includes(s)) throw err('bad-section'); return s; };
const parseKind = (k, section) => { if (k === undefined || k === null) return DEFAULT_KIND[section]; if (!ITEM_KINDS.includes(k)) throw err('bad-kind'); return k; };

const compRow = (db, kind, id) => db.prepare(kind === 'item' ? 'SELECT id, name, archived FROM stock_items WHERE id = ?' : 'SELECT id, name, archived FROM semis WHERE id = ?').get(id);
function parseComp(db, c, code = 'bad-component') {
  if (!c || (c.kind !== 'item' && c.kind !== 'semi') || !Number.isInteger(c.ref)) throw err(code);
  const row = compRow(db, c.kind, c.ref);
  if (!row) throw err(code);
  if (row.archived) throw err('component-archived');
  return { kind: c.kind, ref: c.ref };
}
function parseLines(db, lines, selfSemi = null) {
  if (!Array.isArray(lines) || lines.length > LIMITS.lines) throw err('bad-lines');
  const seen = new Set(), out = [];
  for (const l of lines) {
    const c = parseComp(db, l);
    if (c.kind === 'semi' && c.ref === selfSemi) throw err('cycle');
    const k = c.kind + c.ref;
    if (seen.has(k)) throw err('dup-component');
    seen.add(k);
    out.push({ ...c, qty: milli(l.qty, { min: 1, code: 'bad-qty' }) });
  }
  return out;
}

// ── Вложенность и циклы ─────────────────────────────────────────────────

const semiChildren = (db, id, override) => (override && override.id === id ? override.lines.filter(l => l.kind === 'semi').map(l => l.ref)
  : db.prepare("SELECT comp_id FROM recipe_lines WHERE owner_kind = 'semi' AND owner_id = ? AND comp_kind = 'semi'").all(id).map(r => Number(r.comp_id)));
/** Высота полуфабриката: 1 + самая глубокая цепочка вложенных полуфабрикатов. Цикл — ошибка. */
function semiHeight(db, id, override, stack = []) {
  if (stack.includes(id)) throw err('cycle');
  let h = 0;
  for (const c of semiChildren(db, id, override)) h = Math.max(h, semiHeight(db, c, override, [...stack, id]));
  return 1 + h;
}
/** Сколько уровней над полуфабрикатом (техкарта = 1): 1, если его не включают в другие полуфабрикаты. */
function semiUp(db, id, stack = []) {
  if (stack.includes(id)) return 1;
  let u = 1;
  for (const p of db.prepare("SELECT DISTINCT l.owner_id FROM recipe_lines l JOIN semis s ON s.id = l.owner_id AND s.archived = 0 WHERE l.owner_kind = 'semi' AND l.comp_kind = 'semi' AND l.comp_id = ?").all(id)) u = Math.max(u, semiUp(db, Number(p.owner_id), [...stack, id]) + 1);
  return u;
}
const checkSemiDepth = (db, id, lines) => { if (semiUp(db, id) + semiHeight(db, id, { id, lines }) > LIMITS.depth) throw err('too-deep'); };
const checkSizeDepth = (db, lines) => { for (const l of lines) if (l.kind === 'semi' && 1 + semiHeight(db, l.ref) > LIMITS.depth) throw err('too-deep'); };

// ── Где используется ────────────────────────────────────────────────────

/** Названия живых техкарт, полуфабрикатов и добавок, где компонент в составе. */
export function usedIn(db, kind, id) {
  const rows = db.prepare(`
    SELECT m.name AS n FROM recipe_lines l JOIN menu_sizes s ON l.owner_kind = 'size' AND l.owner_id = s.id JOIN menu_items m ON m.id = s.menu_id
      WHERE m.archived = 0 AND l.comp_kind = ?1 AND l.comp_id = ?2
    UNION SELECT sm.name FROM recipe_lines l JOIN semis sm ON l.owner_kind = 'semi' AND l.owner_id = sm.id WHERE sm.archived = 0 AND l.comp_kind = ?1 AND l.comp_id = ?2
    UNION SELECT m.name FROM modifiers d JOIN menu_items m ON m.id = d.menu_id WHERE m.archived = 0 AND d.archived = 0
      AND ((d.from_kind = ?1 AND d.from_id = ?2) OR (d.to_kind = ?1 AND d.to_id = ?2))`).all(kind, id);
  return rows.map(r => r.n).sort((a, b) => a.localeCompare(b, 'ru'));
}
const usedError = (names) => { const e = err('in-recipes'); e.used = names; return e; };

function archivedComponents(db, owners) {
  const names = new Set();
  for (const [kind, id] of owners) {
    for (const l of db.prepare("SELECT comp_kind, comp_id FROM recipe_lines WHERE owner_kind = ? AND owner_id = ?").all(kind, id)) { const r = compRow(db, l.comp_kind, Number(l.comp_id)); if (r?.archived) names.add(r.name); }
  }
  return [...names];
}

// ── Расчёт себестоимости ────────────────────────────────────────────────

function loadCalc(db) {
  const items = new Map(db.prepare('SELECT id, name, unit, pack_milli, pack_price, loss_pct, avg_micro FROM stock_items').all().map(r => [Number(r.id), r]));
  const semis = new Map(db.prepare('SELECT id, name, unit, yield_milli FROM semis').all().map(r => [Number(r.id), r]));
  const owners = new Map();
  for (const r of db.prepare('SELECT * FROM recipe_lines ORDER BY pos, id').all()) {
    const k = r.owner_kind + ':' + r.owner_id;
    if (!owners.has(k)) owners.set(k, []);
    owners.get(k).push({ kind: r.comp_kind, ref: Number(r.comp_id), qty: Number(r.qty_milli) });
  }
  const memo = new Map();
  /** Цена единицы компонента в нанокопейках с потерями: { nano | null, missing, ref }. */
  const unit = (kind, id, stack = []) => {
    const key = kind + id;
    if (memo.has(key)) return memo.get(key);
    let out;
    if (kind === 'item') {
      const r = items.get(id);
      let pn = null, ref = false;
      if (Number(r.avg_micro) > 0) pn = BigInt(r.avg_micro) * 1000n;
      else if (Number(r.pack_price) > 0) { pn = mulDivB(r.pack_price, 1_000_000_000_000n, r.pack_milli); ref = true; }
      out = pn === null ? { nano: null, missing: [r.name], ref: false } : { nano: mulDivB(pn, 100, 100 - Number(r.loss_pct)), missing: [], ref };
    } else if (stack.includes(id)) out = { nano: null, missing: ['цикл'], ref: false };
    else {
      const L = lines('semi:' + id, [...stack, id]);
      out = L.sum === null ? { nano: null, missing: L.missing, ref: L.ref } : { nano: mulDivB(L.sum, 1000, semis.get(id).yield_milli), missing: [], ref: L.ref };
    }
    memo.set(key, out);
    return out;
  };
  const lines = (ownerKey, stack = []) => {
    let sum = 0n, ref = false;
    const missing = new Set(), rows = [];
    for (const l of owners.get(ownerKey) ?? []) {
      const p = unit(l.kind, l.ref, stack), c = (l.kind === 'item' ? items : semis).get(l.ref);
      const nano = p.nano === null ? null : mulDivB(l.qty, p.nano, 1000);
      if (nano === null) p.missing.forEach(m => missing.add(m)); else sum += nano;
      if (p.ref) ref = true;
      rows.push({ kind: l.kind, ref: l.ref, name: c.name, unit: c.unit, qty: l.qty / 1000, nano, sumKop: nano === null ? null : kopOf(nano), refPrice: p.ref });
    }
    return { rows, sum: missing.size ? null : sum, missing: [...missing], ref };
  };
  return { unit, lines, items, semis, owners };
}

function sizeJson(calc, set, s, mods) {
  const L = calc.lines('size:' + s.id), priceKop = Number(s.price_kop);
  const costKop = L.sum === null ? null : kopOf(L.sum);
  const share = costKop !== null && priceKop > 0 ? r1(costKop / priceKop * 100) : null;
  const level = costKop === null ? null : priceKop === 0 ? 'noprice' : share > set.crit ? 'crit' : share > set.target ? 'warn' : 'ok';
  return {
    id: Number(s.id), volume: s.volume == null ? null : Number(s.volume), price: priceKop / 100, version: Number(s.version),
    cost: costKop === null ? null : costKop / 100, missing: L.missing, refPrice: L.ref, share, level,
    margin: costKop === null ? null : (priceKop - costKop) / 100, markup: costKop ? r1((priceKop - costKop) / costKop * 100) : null,
    hint: costKop && level !== 'ok' ? Math.ceil(costKop * 100 / set.target / 500) * 5 : null,
    lines: L.rows.map(({ nano, ...r }) => ({ ...r, sum: r.sumKop === null ? null : r.sumKop / 100, sumKop: undefined })),
    mods: Object.fromEntries(mods.map(m => [m.id, modCost(calc, m, L, priceKop)])),
  };
}

/** Добавка в размере: замена — количество строки × (цена новой − цена старой), добавить — количество × цена новой. */
function modCost(calc, m, L, sizePriceKop) {
  const to = calc.unit(m.to.kind, m.to.ref);
  let qty = m.qty == null ? 0 : Math.round(m.qty * 1000), from = null;
  if (m.kind === 'swap') {
    const line = L.rows.find(r => r.kind === m.from.kind && r.ref === m.from.ref);
    if (!line) return { absent: true, cost: null, profit: null };
    qty = Math.round(line.qty * 1000);
    from = calc.unit(m.from.kind, m.from.ref);
    if (from.nano === null) return { absent: false, cost: null, profit: null };
  }
  if (to.nano === null) return { absent: false, cost: null, profit: null };
  const delta = mulDivB(qty, to.nano, 1000) - (from ? mulDivB(qty, from.nano, 1000) : 0n);
  const cost = kopSigned(delta);
  return { absent: false, cost: cost / 100, profit: (Number(m.plusKop) - cost) / 100 };
}

const compOf = (calc, kind, id) => (kind ? { kind, ref: Number(id), name: (kind === 'item' ? calc.items : calc.semis).get(Number(id))?.name ?? '?' } : null);
const modJson = (calc, d) => ({
  id: Number(d.id), name: d.name, kind: d.kind, from: compOf(calc, d.from_kind, d.from_id), to: compOf(calc, d.to_kind, d.to_id),
  qty: d.qty_milli == null ? null : Number(d.qty_milli) / 1000, plusKop: Number(d.plus_kop), plus: Number(d.plus_kop) / 100,
});

function itemJson(db, calc, set, r) {
  const mods = db.prepare('SELECT * FROM modifiers WHERE menu_id = ? AND archived = 0 ORDER BY id').all(r.id).map(d => modJson(calc, d));
  const sizes = db.prepare('SELECT * FROM menu_sizes WHERE menu_id = ? ORDER BY volume IS NULL, volume').all(r.id).map(s => sizeJson(calc, set, s, mods));
  return { id: Number(r.id), name: r.name, section: r.section, kind: r.kind, archived: !!r.archived, version: Number(r.version), sizes, modifiers: mods.map(({ plusKop, ...m }) => m) };
}

export function listMenu(db, { archived = false } = {}) {
  const calc = loadCalc(db), set = shareSettings(db);
  const order = (s) => SECTIONS.indexOf(s);
  return db.prepare('SELECT * FROM menu_items WHERE archived = ? ORDER BY name_key').all(archived ? 1 : 0).map(r => itemJson(db, calc, set, r))
    .sort((a, b) => order(a.section) - order(b.section));
}
const oneItem = (db, id) => { const r = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id); return r ? itemJson(db, loadCalc(db), shareSettings(db), r) : null; };
export const menuItemDetail = oneItem;

/**
 * Что списать за одну порцию размера (SPEC 14.8г-в): состав раскрыт до позиций склада, полуфабрикат — пропорционально выходу,
 * расход = количество ÷ (1 − потери). { sizeId, name, volume, kind, archived, costKop | null (нет цены), rows: [{ item, qty (тысячные) }] } или null.
 */
export function sizeUsage(db, sizeId) {
  const row = db.prepare('SELECT s.id, s.volume, m.name, m.kind, m.archived FROM menu_sizes s JOIN menu_items m ON m.id = s.menu_id WHERE s.id = ?').get(sizeId);
  if (!row) return null;
  const calc = loadCalc(db), L = calc.lines('size:' + sizeId), ex = expand(db, calc, 'size:' + sizeId, 1);
  return {
    sizeId: Number(row.id), name: row.name, volume: row.volume == null ? null : Number(row.volume), kind: row.kind, archived: !!row.archived,
    costKop: L.sum === null ? null : kopOf(L.sum), rows: ex.rows, semis: ex.semis,
  };
}

/** Полуфабрикаты, по которым уже была партия: у них ведётся остаток, и расход берётся с него, а не с сырья (SPEC 14.8г-г). */
export const trackedSemis = (db) => new Set(db.prepare("SELECT DISTINCT semi_id FROM semi_moves WHERE kind = 'produce'").all().map(r => Number(r.semi_id)));

/** Раскрытие состава до позиций склада: rows — сырьё (с потерями), semis — полуфабрикаты с остатком (в единице полуфабриката). Количества в тысячных. */
function expand(db, calc, ownerKey, factor) {
  const acc = new Map(), sem = new Map(), tracked = trackedSemis(db);
  const walk = (key, f, stack) => {
    for (const l of calc.owners.get(key) ?? []) {
      if (l.kind === 'item') acc.set(l.ref, (acc.get(l.ref) ?? 0) + l.qty * f * 100 / (100 - Number(calc.items.get(l.ref).loss_pct)));
      else if (tracked.has(l.ref)) sem.set(l.ref, (sem.get(l.ref) ?? 0) + l.qty * f);
      else if (!stack.includes(l.ref)) walk('semi:' + l.ref, f * l.qty / Number(calc.semis.get(l.ref).yield_milli), [...stack, l.ref]);
    }
  };
  walk(ownerKey, factor, []);
  const fin = (m, k) => [...m].map(([ref, q]) => ({ [k]: ref, qty: Math.round(q) })).filter(x => x.qty > 0);
  return { rows: fin(acc, 'item'), semis: fin(sem, 'semi') };
}

/** Что списать за партию полуфабриката на gotMilli готового: { name, unit, yield, rows, semis } или null (цены считает production.js). */
export function productionUsage(db, semiId, gotMilli) {
  const calc = loadCalc(db), s = calc.semis.get(semiId);
  if (!s) return null;
  const ex = expand(db, calc, 'semi:' + semiId, gotMilli / Number(s.yield_milli));
  return { yield: Number(s.yield_milli), unit: s.unit, name: s.name, ...ex };
}

/** Состав размера для смены: добавка меняет строку состава (замена) или добавляет компонент. Возвращает строки или null, если добавка к размеру неприменима. */
function modLines(calc, sizeLines, m) {
  const to = { kind: m.to_kind, ref: Number(m.to_id) };
  if (m.kind === 'add') return [...sizeLines, { ...to, qty: Number(m.qty_milli) }];
  const at = sizeLines.findIndex(l => l.kind === m.from_kind && l.ref === Number(m.from_id));
  if (at < 0) return null;
  return sizeLines.map((l, i) => (i === at ? { ...l, ...to } : l));
}

/** Добавки, применимые к размеру: у замены в составе размера должен быть заменяемый компонент. */
function applicableMods(db, calc, menuId, sizeKey) {
  const lines = calc.owners.get(sizeKey) ?? [];
  return db.prepare('SELECT * FROM modifiers WHERE menu_id = ? AND archived = 0 ORDER BY id').all(menuId).filter(m => modLines(calc, lines, m));
}

/** Меню для ввода смены (SPEC 14.8г-г, 6г2): позиции, размеры с ценой, применимые добавки. Остатков и себестоимости нет. */
export function shiftMenu(db) {
  const calc = loadCalc(db);
  return db.prepare('SELECT * FROM menu_items WHERE archived = 0 ORDER BY name_key').all()
    .sort((a, b) => SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section))
    .map(m => ({
      id: Number(m.id), name: m.name, section: m.section, kind: m.kind,
      sizes: db.prepare('SELECT * FROM menu_sizes WHERE menu_id = ? AND price_kop > 0 ORDER BY volume IS NULL, volume').all(m.id).map(s => ({
        id: Number(s.id), volume: s.volume == null ? null : Number(s.volume), price: Number(s.price_kop) / 100, hasRecipe: (calc.owners.get('size:' + s.id) ?? []).length > 0,
        mods: applicableMods(db, calc, m.id, 'size:' + s.id).map(d => ({ id: Number(d.id), name: d.name, plus: Number(d.plus_kop) / 100 })),
      })),
    })).filter(m => m.sizes.length);
}

/**
 * Расход одной смены по строке (SPEC 14.8г-г, 6г2): порции × состав размера плюс разница по добавкам × их счётчик.
 * mods: [{ id, count }]. Возвращает { size, mods: [{ id, name, count, plusKop }], rows, semis } или бросает 'mod-bad'. null — размера нет.
 */
export function shiftUsage(db, sizeId, portions, mods = []) {
  const size = db.prepare('SELECT s.id, s.volume, s.price_kop, m.id AS menu_id, m.name, m.archived FROM menu_sizes s JOIN menu_items m ON m.id = s.menu_id WHERE s.id = ?').get(sizeId);
  if (!size) return null;
  const calc = loadCalc(db), key = 'size:' + sizeId, lines = calc.owners.get(key) ?? [];
  const base = expand(db, calc, key, 1);
  const rows = new Map(base.rows.map(r => [r.item, r.qty * portions])), semis = new Map(base.semis.map(r => [r.semi, r.qty * portions]));
  const out = [];
  for (const { id, count } of mods) {
    const d = db.prepare('SELECT * FROM modifiers WHERE id = ? AND menu_id = ? AND archived = 0').get(id, size.menu_id);
    const alt = d && modLines(calc, lines, d);
    if (!alt) throw Object.assign(new Error('mod-bad'), { mod: id });
    const tmp = 'mod:' + id + ':' + sizeId;
    calc.owners.set(tmp, alt);
    const ex = expand(db, calc, tmp, 1);
    const diff = (now, before, k) => { const keys = new Set([...now.map(r => r[k]), ...before.map(r => r[k])]); const a = new Map(now.map(r => [r[k], r.qty])), b = new Map(before.map(r => [r[k], r.qty])); return [...keys].map(x => [x, (a.get(x) ?? 0) - (b.get(x) ?? 0)]); };
    for (const [x, dq] of diff(ex.rows, base.rows, 'item')) rows.set(x, (rows.get(x) ?? 0) + dq * count);
    for (const [x, dq] of diff(ex.semis, base.semis, 'semi')) semis.set(x, (semis.get(x) ?? 0) + dq * count);
    out.push({ id: Number(d.id), name: d.name, count, plusKop: Number(d.plus_kop) });
  }
  const fin = (m, k) => [...m].map(([ref, q]) => ({ [k]: ref, qty: Math.round(q) })).filter(x => x.qty > 0);
  return {
    size: { id: Number(size.id), name: size.name, volume: size.volume == null ? null : Number(size.volume), priceKop: Number(size.price_kop), archived: !!size.archived, hasRecipe: lines.length > 0 },
    mods: out, rows: fin(rows, 'item'), semis: fin(semis, 'semi'),
  };
}

function semiJson(db, calc, r) {
  const L = calc.lines('semi:' + r.id), u = calc.unit('semi', Number(r.id));
  return {
    id: Number(r.id), name: r.name, unit: r.unit, yield: Number(r.yield_milli) / 1000, version: Number(r.version), archived: !!r.archived,
    lines: L.rows.map(({ nano, sumKop, ...x }) => ({ ...x, sum: sumKop === null ? null : sumKop / 100 })), batchCost: L.sum === null ? null : kopOf(L.sum) / 100,
    unitCost: u.nano === null ? null : Number(u.nano) / 1e11, missing: u.missing, refPrice: u.ref,
  };
}
export function listSemis(db, { archived = false } = {}) {
  const calc = loadCalc(db);
  return db.prepare('SELECT * FROM semis WHERE archived = ? ORDER BY name_key').all(archived ? 1 : 0).map(r => ({ ...semiJson(db, calc, r), usedBy: usedIn(db, 'semi', Number(r.id)) }));
}
const oneSemi = (db, id) => { const r = db.prepare('SELECT * FROM semis WHERE id = ?').get(id); return r ? semiJson(db, loadCalc(db), r) : null; };

// ── Записи ──────────────────────────────────────────────────────────────

function writeLines(db, kind, id, lines) {
  db.prepare('DELETE FROM recipe_lines WHERE owner_kind = ? AND owner_id = ?').run(kind, id);
  const ins = db.prepare('INSERT INTO recipe_lines (owner_kind, owner_id, comp_kind, comp_id, qty_milli, pos) VALUES (?, ?, ?, ?, ?, ?)');
  lines.forEach((l, i) => ins.run(kind, id, l.kind, l.ref, l.qty, i));
}
const sameLines = (db, kind, id, lines) => {
  const old = db.prepare('SELECT comp_kind, comp_id, qty_milli FROM recipe_lines WHERE owner_kind = ? AND owner_id = ? ORDER BY pos, id').all(kind, id);
  return old.length === lines.length && old.every((o, i) => o.comp_kind === lines[i].kind && Number(o.comp_id) === lines[i].ref && Number(o.qty_milli) === lines[i].qty);
};
const conflict = (current) => { const e = err('version-conflict'); e.current = current; return e; };

/** Новая позиция меню с первым размером (состав пуст). */
export function createMenuItem(db, b, now) {
  return transaction(db, () => {
    const n = parseName(db, 'menu_items', b.name), section = parseSection(b.section), kind = parseKind(b.kind, section), volume = parseVolume(b.volume ?? null), price = parsePrice(b.price);
    const id = Number(db.prepare('INSERT INTO menu_items (name, name_key, section, kind, created_at) VALUES (?, ?, ?, ?, ?)').run(n.name, n.key, section, kind, now).lastInsertRowid);
    const sizeId = Number(db.prepare('INSERT INTO menu_sizes (menu_id, volume, price_kop) VALUES (?, ?, ?)').run(id, volume, price).lastInsertRowid);
    return { id, sizeId, name: n.name };
  });
}

/** Название и раздел по версии; возвращает { before, after } или null, если ничего не изменилось. */
export function updateMenuItem(db, id, version, b) {
  return transaction(db, () => {
    const row = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
    if (!row) throw err('not-found');
    if (Number(row.version) !== version) throw conflict(oneItem(db, id));
    const n = parseName(db, 'menu_items', b.name, id), section = parseSection(b.section), kind = parseKind(b.kind ?? row.kind, section);
    if (n.name === row.name && section === row.section && kind === row.kind) return null;
    db.prepare('UPDATE menu_items SET name = ?, name_key = ?, section = ?, kind = ?, version = version + 1 WHERE id = ?').run(n.name, n.key, section, kind, id);
    return { before: { name: row.name, section: row.section, kind: row.kind }, after: { name: n.name, section, kind } };
  });
}

/** В архив и обратно. Возвращение: название свободно и компоненты не в архиве. */
export function archiveMenuItem(db, id, archived) {
  return transaction(db, () => {
    const row = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
    if (!row) throw err('not-found');
    if (!!row.archived === !!archived) return null;
    if (!archived) {
      parseName(db, 'menu_items', row.name, id);
      const sizes = db.prepare('SELECT id FROM menu_sizes WHERE menu_id = ?').all(id).map(s => ['size', Number(s.id)]);
      const bad = archivedComponents(db, sizes);
      if (bad.length) { const e = err('has-archived'); e.used = bad; throw e; }
    }
    db.prepare('UPDATE menu_items SET archived = ?, version = version + 1 WHERE id = ?').run(archived ? 1 : 0, id);
    return { name: row.name };
  });
}

/** Копия позиции: все размеры с ценой и составом и живые добавки; название «… (копия)». */
export function copyMenuItem(db, id, now) {
  return transaction(db, () => {
    const row = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
    if (!row) throw err('not-found');
    const base = row.name.slice(0, LIMITS.nameMax - 10);
    let name = `${base} (копия)`;
    for (let i = 2; db.prepare('SELECT 1 FROM menu_items WHERE name_key = ? AND archived = 0').get(nameKey(name)); i++) name = `${base} (копия ${i})`;
    const nid = Number(db.prepare('INSERT INTO menu_items (name, name_key, section, kind, created_at) VALUES (?, ?, ?, ?, ?)').run(name, nameKey(name), row.section, row.kind, now).lastInsertRowid);
    for (const s of db.prepare('SELECT * FROM menu_sizes WHERE menu_id = ?').all(id)) {
      const sid = Number(db.prepare('INSERT INTO menu_sizes (menu_id, volume, price_kop) VALUES (?, ?, ?)').run(nid, s.volume, s.price_kop).lastInsertRowid);
      db.prepare("INSERT INTO recipe_lines (owner_kind, owner_id, comp_kind, comp_id, qty_milli, pos) SELECT 'size', ?, comp_kind, comp_id, qty_milli, pos FROM recipe_lines WHERE owner_kind = 'size' AND owner_id = ?").run(sid, s.id);
    }
    db.prepare(`INSERT INTO modifiers (menu_id, name, kind, from_kind, from_id, to_kind, to_id, qty_milli, plus_kop, created_at)
      SELECT ?, name, kind, from_kind, from_id, to_kind, to_id, qty_milli, plus_kop, ? FROM modifiers WHERE menu_id = ? AND archived = 0`).run(nid, now, id);
    return { id: nid, name };
  });
}

/** Новый размер; состав можно скопировать из другого размера той же позиции. */
export function addSize(db, menuId, b) {
  return transaction(db, () => {
    const row = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(menuId);
    if (!row) throw err('not-found');
    const volume = parseVolume(b.volume ?? null), price = parsePrice(b.price);
    const have = db.prepare('SELECT volume FROM menu_sizes WHERE menu_id = ?').all(menuId).map(s => (s.volume == null ? null : Number(s.volume)));
    if (have.includes(volume)) throw err('size-exists');
    if (have.length && (volume === null || have.includes(null))) throw err('bad-volume');
    let from = null;
    if (b.copyFrom !== undefined && b.copyFrom !== null) {
      from = db.prepare('SELECT id FROM menu_sizes WHERE id = ? AND menu_id = ?').get(b.copyFrom, menuId);
      if (!from) throw err('bad-copy');
    }
    const id = Number(db.prepare('INSERT INTO menu_sizes (menu_id, volume, price_kop) VALUES (?, ?, ?)').run(menuId, volume, price).lastInsertRowid);
    if (from) db.prepare("INSERT INTO recipe_lines (owner_kind, owner_id, comp_kind, comp_id, qty_milli, pos) SELECT 'size', ?, comp_kind, comp_id, qty_milli, pos FROM recipe_lines WHERE owner_kind = 'size' AND owner_id = ?").run(id, from.id);
    return { sizeId: id, name: row.name, volume };
  });
}

const sizeRow = (db, id) => db.prepare('SELECT s.*, m.name AS menu_name FROM menu_sizes s JOIN menu_items m ON m.id = s.menu_id WHERE s.id = ?').get(id);
const currentSize = (db, row) => oneItem(db, Number(row.menu_id)).sizes.find(s => s.id === Number(row.id));

/** Состав размера целиком; возвращает { name, before, after } (число строк) или null. */
export function setLines(db, sizeId, version, lines) {
  return transaction(db, () => {
    const row = sizeRow(db, sizeId);
    if (!row) throw err('not-found');
    if (Number(row.version) !== version) throw conflict(currentSize(db, row));
    const parsed = parseLines(db, lines);
    checkSizeDepth(db, parsed);
    if (sameLines(db, 'size', sizeId, parsed)) return null;
    const before = Number(db.prepare("SELECT COUNT(*) AS n FROM recipe_lines WHERE owner_kind = 'size' AND owner_id = ?").get(sizeId).n);
    writeLines(db, 'size', sizeId, parsed);
    db.prepare('UPDATE menu_sizes SET version = version + 1 WHERE id = ?').run(sizeId);
    return { name: row.menu_name, volume: row.volume, before, after: parsed.length };
  });
}

/** Цена размера в целых рублях; пишет историю. Возвращает { name, volume, from, to } или null. */
export function setPrice(db, sizeId, version, price, { ownerId = null, now }) {
  return transaction(db, () => {
    const row = sizeRow(db, sizeId);
    if (!row) throw err('not-found');
    if (Number(row.version) !== version) throw conflict(currentSize(db, row));
    const kop = parsePrice(price);
    if (kop === Number(row.price_kop)) return null;
    db.prepare('UPDATE menu_sizes SET price_kop = ?, version = version + 1 WHERE id = ?').run(kop, sizeId);
    db.prepare('INSERT INTO price_history (size_id, old_kop, new_kop, owner_id, at) VALUES (?, ?, ?, ?, ?)').run(sizeId, row.price_kop, kop, ownerId, now);
    return { name: row.menu_name, volume: row.volume == null ? null : Number(row.volume), from: Number(row.price_kop) / 100, to: kop / 100 };
  });
}

// ── Добавки ─────────────────────────────────────────────────────────────

function parseModifier(db, b) {
  const name = String(b.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < LIMITS.name || name.length > LIMITS.nameMax) throw err('bad-name');
  if (b.kind !== 'swap' && b.kind !== 'add') throw err('bad-mod');
  const to = parseComp(db, b.to, 'bad-mod'), plus = parsePrice(b.plus);
  if (b.kind === 'swap') {
    const from = parseComp(db, b.from, 'bad-mod');
    if (from.kind === to.kind && from.ref === to.ref) throw err('bad-mod');
    return { name, kind: 'swap', from, to, qty: null, plus };
  }
  return { name, kind: 'add', from: null, to, qty: milli(b.qty, { min: 1, code: 'bad-qty' }), plus };
}
export function createModifier(db, menuId, b, now) {
  return transaction(db, () => {
    const m = db.prepare('SELECT name FROM menu_items WHERE id = ?').get(menuId);
    if (!m) throw err('not-found');
    const p = parseModifier(db, b);
    const id = Number(db.prepare('INSERT INTO modifiers (menu_id, name, kind, from_kind, from_id, to_kind, to_id, qty_milli, plus_kop, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(menuId, p.name, p.kind, p.from?.kind ?? null, p.from?.ref ?? null, p.to.kind, p.to.ref, p.qty, p.plus, now).lastInsertRowid);
    return { id, menu: m.name, name: p.name };
  });
}
export function updateModifier(db, id, b) {
  return transaction(db, () => {
    const row = db.prepare('SELECT d.*, m.name AS menu_name FROM modifiers d JOIN menu_items m ON m.id = d.menu_id WHERE d.id = ?').get(id);
    if (!row) throw err('not-found');
    const p = parseModifier(db, b);
    db.prepare('UPDATE modifiers SET name = ?, kind = ?, from_kind = ?, from_id = ?, to_kind = ?, to_id = ?, qty_milli = ?, plus_kop = ? WHERE id = ?')
      .run(p.name, p.kind, p.from?.kind ?? null, p.from?.ref ?? null, p.to.kind, p.to.ref, p.qty, p.plus, id);
    return { menu: row.menu_name, name: p.name };
  });
}
export function archiveModifier(db, id, archived) {
  const row = db.prepare('SELECT d.name, m.name AS menu_name, d.archived FROM modifiers d JOIN menu_items m ON m.id = d.menu_id WHERE d.id = ?').get(id);
  if (!row) throw err('not-found');
  if (!!row.archived === !!archived) return null;
  db.prepare('UPDATE modifiers SET archived = ? WHERE id = ?').run(archived ? 1 : 0, id);
  return { menu: row.menu_name, name: row.name };
}

// ── Полуфабрикаты ───────────────────────────────────────────────────────

function parseSemi(db, b, exceptId = 0) {
  const n = parseName(db, 'semis', b.name, exceptId);
  if (!UNIT_LIST.includes(b.unit)) throw err('bad-unit');
  return { ...n, unit: b.unit, yieldMilli: milli(b.yield, { min: 1, code: 'bad-yield' }) };
}
export function createSemi(db, b, now) {
  return transaction(db, () => {
    const p = parseSemi(db, b);
    const lines = parseLines(db, b.lines ?? []);
    checkSemiDepth(db, -1, lines);
    const id = Number(db.prepare('INSERT INTO semis (name, name_key, unit, yield_milli, created_at) VALUES (?, ?, ?, ?, ?)').run(p.name, p.key, p.unit, p.yieldMilli, now).lastInsertRowid);
    writeLines(db, 'semi', id, lines);
    return { id, name: p.name };
  });
}
export function updateSemi(db, id, version, b) {
  return transaction(db, () => {
    const row = db.prepare('SELECT * FROM semis WHERE id = ?').get(id);
    if (!row) throw err('not-found');
    if (Number(row.version) !== version) throw conflict(oneSemi(db, id));
    const p = parseSemi(db, b, id), lines = parseLines(db, b.lines ?? [], id);
    if (row.unit !== p.unit) { const used = usedIn(db, 'semi', id); if (used.length) throw usedError(used); }
    checkSemiDepth(db, id, lines);
    if (row.name === p.name && row.unit === p.unit && Number(row.yield_milli) === p.yieldMilli && sameLines(db, 'semi', id, lines)) return null;
    db.prepare('UPDATE semis SET name = ?, name_key = ?, unit = ?, yield_milli = ?, version = version + 1 WHERE id = ?').run(p.name, p.key, p.unit, p.yieldMilli, id);
    writeLines(db, 'semi', id, lines);
    return { before: row.name, after: p.name };
  });
}
export function archiveSemi(db, id, archived) {
  return transaction(db, () => {
    const row = db.prepare('SELECT * FROM semis WHERE id = ?').get(id);
    if (!row) throw err('not-found');
    if (!!row.archived === !!archived) return null;
    if (archived) { const used = usedIn(db, 'semi', id); if (used.length) throw usedError(used); }
    else {
      parseName(db, 'semis', row.name, id);
      const bad = archivedComponents(db, [['semi', id]]);
      if (bad.length) { const e = err('has-archived'); e.used = bad; throw e; }
    }
    db.prepare('UPDATE semis SET archived = ?, version = version + 1 WHERE id = ?').run(archived ? 1 : 0, id);
    return { name: row.name };
  });
}
