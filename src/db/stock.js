// Склад (SPEC 14.8г-а, часть 6а): позиции, поставщики, поставки с партиями, списания, начальный остаток, сторно.
// Остаток = сумма движений; движения не меняются и не удаляются, ошибка гасится обратной записью.
// Количества — целые тысячные доли базовой единицы, деньги — копейки, цена за единицу — миллионные доли копейки.

import { transaction } from './tx.js';
import { clockAt } from './params.js';
import { gameDay } from '../game/day.js';
import { nameKey, mulDiv, milli } from './num.js';
import { usedIn } from './recipes.js';

export const CATEGORIES = ['liquid', 'food', 'household', 'other'];
export const UNITS = ['g', 'ml', 'pcs'];
export const REASONS = ['defect', 'expired', 'tasting', 'treat', 'reward', 'other'];
export const LIMITS = { name: 2, nameMax: 60, packMin: 1000, packMax: 10_000_000_000, priceMax: 1_000_000_000, shelfMax: 3650, lines: 100, comment: 120, why: 80, invoice: 40, qtyMax: 10_000_000_000 };
export const EXPIRY = { crit: 3, warn: 7 };       // дней до конца срока годности партии
export const DAYS = { crit: 3, warn: 7 };         // запас в днях

const MICRO = 1_000_000n;
export const err = (code) => new Error(code);
function kop(x, code = 'bad-price') {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw err(code);
  const m = Math.round(x * 100);
  if (Math.abs(m - x * 100) > 1e-3 || m < 0 || m > LIMITS.priceMax) throw err(code);
  return m;
}
export const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
export const dayNum = (s) => Math.floor(Date.parse(s + 'T00:00:00Z') / 86_400_000);
export const today = (db, now) => gameDay(now, clockAt(db, now));
export const checkKey = (key) => { if (key !== undefined && key !== null && !(typeof key === 'string' && key.length >= 8 && key.length <= 64)) throw err('bad-key'); };
export const text = (v, max, code) => { const s = String(v ?? '').trim(); if (s.length > max) throw err(code); return s; };

// ── Поставщики ──────────────────────────────────────────────────────────

function supplierName(db, raw, exceptId = 0) {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < LIMITS.name || name.length > LIMITS.nameMax) throw err('bad-name');
  const key = nameKey(name);
  if (db.prepare('SELECT 1 FROM suppliers WHERE name_key = ? AND archived = 0 AND id <> ?').get(key, exceptId)) throw err('name-taken');
  return { name, key };
}
export function createSupplier(db, { name, now }) {
  const n = supplierName(db, name);
  return Number(db.prepare('INSERT INTO suppliers (name, name_key, created_at) VALUES (?, ?, ?)').run(n.name, n.key, now).lastInsertRowid);
}
/** Возвращает { from, to } или null, если название то же. */
export function renameSupplier(db, { id, name }) {
  const row = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(id);
  if (!row) throw err('not-found');
  const n = supplierName(db, name, id);
  if (n.name === row.name) return null;
  db.prepare('UPDATE suppliers SET name = ?, name_key = ? WHERE id = ?').run(n.name, n.key, id);
  return { from: row.name, to: n.name };
}
export function archiveSupplier(db, { id, archived }) {
  const row = db.prepare('SELECT name, archived FROM suppliers WHERE id = ?').get(id);
  if (!row) throw err('not-found');
  if (!archived) supplierName(db, row.name, id);
  db.prepare('UPDATE suppliers SET archived = ? WHERE id = ?').run(archived ? 1 : 0, id);
  return { name: row.name };
}
export const listSuppliers = (db) => db.prepare('SELECT id, name, archived FROM suppliers ORDER BY archived, name_key').all()
  .map(r => ({ id: Number(r.id), name: r.name, archived: !!r.archived }));

// ── Позиции ─────────────────────────────────────────────────────────────

const itemJson = (r) => ({
  id: Number(r.id), name: r.name, category: r.category, unit: r.unit,
  pack: Number(r.pack_milli) / 1000, packPrice: Number(r.pack_price) / 100, lossPct: Number(r.loss_pct),
  min: Number(r.min_milli) / 1000, supplierId: r.supplier_id == null ? null : Number(r.supplier_id),
  shelfDays: r.shelf_days == null ? null : Number(r.shelf_days), weekNorm: r.week_milli == null ? null : Number(r.week_milli) / 1000,
  avgPrice: Number(r.avg_micro) / 1e8, version: Number(r.version), archived: !!r.archived,
  ordered: Number(r.ordered_milli ?? 0) / 1000, minOrder: Number(r.min_order ?? 1),
});

/** Разбор полей позиции; возвращает значения для базы. Бросает 'bad-…'. */
function parseItem(db, b, exceptId = 0) {
  const name = String(b.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < LIMITS.name || name.length > LIMITS.nameMax) throw err('bad-name');
  const key = nameKey(name);
  if (db.prepare('SELECT 1 FROM stock_items WHERE name_key = ? AND archived = 0 AND id <> ?').get(key, exceptId)) throw err('name-taken');
  if (!CATEGORIES.includes(b.category)) throw err('bad-category');
  if (!UNITS.includes(b.unit)) throw err('bad-unit');
  const pack = milli(b.pack, { min: LIMITS.packMin, max: LIMITS.packMax, code: 'bad-pack' });
  const price = kop(b.packPrice);
  if (!Number.isInteger(b.lossPct) || b.lossPct < 0 || b.lossPct > 90) throw err('bad-loss');
  const min = milli(b.min ?? 0, { code: 'bad-min' });
  let supplier = null;
  if (b.supplierId !== null && b.supplierId !== undefined) {
    if (!Number.isInteger(b.supplierId) || !db.prepare('SELECT 1 FROM suppliers WHERE id = ? AND archived = 0').get(b.supplierId)) throw err('bad-supplier');
    supplier = b.supplierId;
  }
  let shelf = null;
  if (b.shelfDays !== null && b.shelfDays !== undefined) {
    if (!Number.isInteger(b.shelfDays) || b.shelfDays < 0 || b.shelfDays > LIMITS.shelfMax) throw err('bad-shelf');
    shelf = b.shelfDays;
  }
  const week = b.weekNorm === null || b.weekNorm === undefined ? null : milli(b.weekNorm, { code: 'bad-week' });
  let minOrder = null;
  if (b.minOrder !== undefined && b.minOrder !== null) {
    if (!Number.isInteger(b.minOrder) || b.minOrder < 1 || b.minOrder > 999) throw err('bad-min-order');
    minOrder = b.minOrder;
  }
  return { name, key, category: b.category, unit: b.unit, pack, price, loss: b.lossPct, min, supplier, shelf, week, minOrder };
}

export function createItem(db, b, now) {
  const p = parseItem(db, b);
  return Number(db.prepare(`INSERT INTO stock_items (name, name_key, category, unit, pack_milli, pack_price, loss_pct, min_milli, supplier_id, shelf_days, week_milli, min_order, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(p.name, p.key, p.category, p.unit, p.pack, p.price, p.loss, p.min, p.supplier, p.shelf, p.week, p.minOrder ?? 1, now).lastInsertRowid);
}

export const hasMoves = (db, id) => !!db.prepare('SELECT 1 FROM stock_moves WHERE item_id = ?').get(id);
export const balance = (db, id) => Number(db.prepare('SELECT COALESCE(SUM(qty_milli), 0) AS q FROM stock_moves WHERE item_id = ?').get(id).q);

/** Правка по версии. Возвращает { before, after } (записи позиции) или null, если ничего не изменилось. */
export function updateItem(db, id, version, b) {
  const row = db.prepare('SELECT * FROM stock_items WHERE id = ?').get(id);
  if (!row) throw err('not-found');
  if (Number(row.version) !== version) { const e = err('version-conflict'); e.current = itemJson(row); throw e; }
  const p = parseItem(db, b, id);
  p.minOrder ??= Number(row.min_order ?? 1);
  if (row.unit !== p.unit && (hasMoves(db, id) || usedIn(db, 'item', id).length)) throw err('unit-locked');
  const same = row.name === p.name && row.category === p.category && row.unit === p.unit && Number(row.pack_milli) === p.pack && Number(row.pack_price) === p.price
    && Number(row.loss_pct) === p.loss && Number(row.min_milli) === p.min && (row.supplier_id ?? null) === p.supplier && (row.shelf_days ?? null) === p.shelf && (row.week_milli ?? null) === p.week && Number(row.min_order ?? 1) === p.minOrder;
  if (same) return null;
  db.prepare(`UPDATE stock_items SET name = ?, name_key = ?, category = ?, unit = ?, pack_milli = ?, pack_price = ?, loss_pct = ?, min_milli = ?, supplier_id = ?, shelf_days = ?, week_milli = ?, min_order = ?, version = version + 1 WHERE id = ?`)
    .run(p.name, p.key, p.category, p.unit, p.pack, p.price, p.loss, p.min, p.supplier, p.shelf, p.week, p.minOrder, id);
  return { before: itemJson(row), after: itemJson(db.prepare('SELECT * FROM stock_items WHERE id = ?').get(id)) };
}

/** В архив можно только при нулевом остатке; из архива — если название не занято. */
export function archiveItem(db, id, archived) {
  const row = db.prepare('SELECT * FROM stock_items WHERE id = ?').get(id);
  if (!row) throw err('not-found');
  if (!!row.archived === !!archived) return null;
  if (archived) {
    const used = usedIn(db, 'item', id);
    if (used.length) { const e = err('in-recipes'); e.used = used; throw e; }
    if (balance(db, id) !== 0) throw err('not-empty');
  }
  if (!archived && db.prepare('SELECT 1 FROM stock_items WHERE name_key = ? AND archived = 0 AND id <> ?').get(row.name_key, id)) throw err('name-taken');
  db.prepare('UPDATE stock_items SET archived = ?, version = version + 1 WHERE id = ?').run(archived ? 1 : 0, id);
  return { name: row.name };
}

// ── Средняя цена и состояние ────────────────────────────────────────────

/** Средняя цена по правилу 13.4: проход по неотменённым движениям в порядке «день, номер». */
function replayAvg(db, id) {
  const rows = db.prepare('SELECT kind, qty_milli, unit_micro, reverses_id, reversed_by FROM stock_moves WHERE item_id = ? ORDER BY day, id').all(id);
  let qty = 0, avg = 0;
  for (const r of rows) {
    if (r.reverses_id != null || r.reversed_by != null) continue;
    const q = Number(r.qty_milli);
    if (r.kind === 'receipt' || r.kind === 'opening') {
      const p = Number(r.unit_micro);
      avg = qty > 0 ? Number((BigInt(qty) * BigInt(avg) * 2n + BigInt(q) * BigInt(p) * 2n + BigInt(qty + q)) / (BigInt(qty + q) * 2n)) : p;
    }
    qty += q;
  }
  return avg;
}
export const refreshAvg = (db, id) => db.prepare('UPDATE stock_items SET avg_micro = ? WHERE id = ?').run(replayAvg(db, id), id);

export const FACT_WINDOW = 14, FACT_MIN_DAYS = 3;   // окно факта в игровых днях (до вчера) и минимум дней со сменами

/** Расход за окно факта: { data: дней со сменами, used: Map(позиция → тысячные) }; сегодняшний день не закончен, окно кончается вчерашним. */
export function usageStats(db, todayIso) {
  const to = dayNum(todayIso) - 1, iso = (n) => new Date(n * 86_400_000).toISOString().slice(0, 10), a = iso(to - FACT_WINDOW + 1), b = iso(to);
  const data = Number(db.prepare('SELECT COUNT(DISTINCT day) AS n FROM shifts WHERE reversed = 0 AND day BETWEEN ? AND ?').get(a, b).n);
  const used = new Map(db.prepare("SELECT item_id, -SUM(qty_milli) AS q FROM stock_moves WHERE kind IN ('sale', 'usage', 'prod') AND reversed_by IS NULL AND day BETWEEN ? AND ? GROUP BY item_id").all(a, b).map(r => [Number(r.item_id), Number(r.q)]));
  return { data, used };
}

/** Состояние позиции: perDay (расход в день по факту, в единицах) заменяет норму в неделю, когда он задан. */
export function itemState({ qty, min, weekNorm, nextExpiry, perDay = null }, todayIso) {
  let days = null;
  if (perDay) days = qty / perDay;
  else if (weekNorm) days = qty / (weekNorm / 7);
  let level = 'ok';
  if (qty < 0 || qty < min) level = 'crit';
  else if (days === null) level = qty === 0 && min === 0 ? 'idle' : 'ok';
  else if (days < DAYS.crit) level = 'crit';
  else if (days < DAYS.warn) level = 'warn';
  let expiry = null;
  if (nextExpiry) {
    const left = dayNum(nextExpiry) - dayNum(todayIso);
    expiry = { date: nextExpiry, days: left, level: left <= EXPIRY.crit ? 'crit' : left <= EXPIRY.warn ? 'warn' : 'ok' };
  }
  return { level, days: days === null ? null : Math.max(0, Math.round(days * 10) / 10), expiry };
}

/** Источник расхода: факт за 14 дней (от 3 дней со сменами), иначе норма в неделю; none — не расходуется, few — мало данных. */
const stateOf = (db, r, todayIso, st = usageStats(db, todayIso)) => {
  const qty = Number(r.qty) / 1000, used = st.used.get(Number(r.id)) ?? 0, norm = r.week_milli == null ? null : Number(r.week_milli) / 1000;
  const fact = st.data >= FACT_MIN_DAYS && used > 0, perDay = fact ? used / FACT_WINDOW / 1000 : null;
  const source = fact ? 'fact' : norm ? 'norm' : used > 0 ? 'few' : 'none';
  return { ...itemState({ qty, min: Number(r.min_milli) / 1000, weekNorm: norm, nextExpiry: r.next_expiry, perDay }, todayIso), source, perDay, dataDays: st.data };
};

const LIST_SQL = `SELECT i.*, COALESCE((SELECT SUM(qty_milli) FROM stock_moves WHERE item_id = i.id), 0) AS qty,
  (SELECT MIN(expires) FROM stock_batches WHERE item_id = i.id AND qty_left > 0 AND expires IS NOT NULL) AS next_expiry FROM stock_items i`;

export function listItems(db, now, { archived = false } = {}) {
  const t = today(db, now), st = usageStats(db, t);
  return db.prepare(LIST_SQL + ' WHERE i.archived = ? ORDER BY i.name_key').all(archived ? 1 : 0)
    .map(r => ({ ...itemJson(r), qty: Number(r.qty) / 1000, ...stateOf(db, r, t, st) }));
}

/** Счётчики для «Обзора»: позиции на исходе (критично по остатку и запасу) и позиции с истекающим сроком. */
export function stockSummary(db, now) {
  const items = listItems(db, now);
  // lastInventory — день последней не отменённой инвентаризации: поставка с более ранней датой помечается «задним числом» (SPEC 13.4, 14.8г-а)
  const inv = db.prepare('SELECT MAX(day) AS d FROM inventories WHERE reversed = 0').get();
  return { low: items.filter(i => i.level === 'crit').length, expiring: items.filter(i => i.expiry && i.expiry.level !== 'ok').length, items: items.length, lastInventory: inv?.d ?? null };
}

export function itemDetail(db, id, now) {
  const r = db.prepare(LIST_SQL + ' WHERE i.id = ?').get(id);
  if (!r) return null;
  const t = today(db, now);
  const batches = db.prepare('SELECT id, day, qty_in, qty_left, expires FROM stock_batches WHERE item_id = ? AND qty_left > 0 ORDER BY day, id').all(id)
    .map(b => ({ id: Number(b.id), day: b.day, qtyIn: Number(b.qty_in) / 1000, qtyLeft: Number(b.qty_left) / 1000, expires: b.expires }));
  return { ...itemJson(r), qty: Number(r.qty) / 1000, ...stateOf(db, r, t), batches };
}

const moveJson = (m) => ({
  id: Number(m.id), item: Number(m.item_id), kind: m.kind, day: m.day, qty: Number(m.qty_milli) / 1000, unitPrice: Number(m.unit_micro) / 1e8,
  cost: Number(m.cost_kop) / 100, delivery: m.delivery_id == null ? null : Number(m.delivery_id), reason: m.reason, comment: m.comment, flag: m.flag,
  reverses: m.reverses_id == null ? null : Number(m.reverses_id), reversed: m.reversed_by != null, at: Number(m.at), login: m.login ?? null,
  rewardCode: m.reward_code ?? null,
});
export function listMoves(db, { item = null, kind = null, limit = 50, offset = 0 } = {}) {
  const where = [item && 'm.item_id = ?', kind && 'm.kind = ?'].filter(Boolean);
  return db.prepare(`SELECT m.*, o.login, i.name AS item_name, rw.code AS reward_code FROM stock_moves m LEFT JOIN owners o ON o.id = m.owner_id JOIN stock_items i ON i.id = m.item_id
    LEFT JOIN reward_usage u ON u.id = m.reward_usage_id LEFT JOIN rewards rw ON rw.id = u.reward_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.id DESC LIMIT ? OFFSET ?`).all(...[item, kind].filter(Boolean), limit, offset)
    .map(m => ({ ...moveJson(m), itemName: m.item_name }));
}
export function listDeliveries(db, { limit = 30, offset = 0 } = {}) {
  return db.prepare(`SELECT d.*, s.name AS supplier, o.login,
    (SELECT COUNT(*) FROM stock_moves WHERE delivery_id = d.id AND kind = 'receipt') AS lines FROM stock_deliveries d
    LEFT JOIN suppliers s ON s.id = d.supplier_id LEFT JOIN owners o ON o.id = d.owner_id ORDER BY d.id DESC LIMIT ? OFFSET ?`).all(limit, offset)
    .map(d => ({ id: Number(d.id), day: d.day, supplier: d.supplier, invoice: d.invoice, total: Number(d.total_kop) / 100, lines: Number(d.lines), reversed: !!d.reversed, at: Number(d.at), login: d.login }));
}

// ── Записи ──────────────────────────────────────────────────────────────

export function newBatch(db, { item, day, qty, expires }) {
  return Number(db.prepare('INSERT INTO stock_batches (item_id, day, qty_in, qty_left, expires) VALUES (?, ?, ?, ?, ?)').run(item, day, qty, qty, expires).lastInsertRowid);
}
export const insertMove = (db, m) => Number(db.prepare(`INSERT INTO stock_moves (item_id, kind, day, qty_milli, unit_micro, cost_kop, batch_id, delivery_id, reason, comment, flag, reverses_id, owner_id, at, key)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(m.item, m.kind, m.day, m.qty, m.unit ?? 0, m.cost ?? 0, m.batch ?? null, m.delivery ?? null, m.reason ?? null, m.comment ?? null, m.flag ?? null, m.reverses ?? null, m.owner ?? null, m.at, m.key ?? null).lastInsertRowid);

export function liveItem(db, id) {
  if (!Number.isInteger(id)) throw err('bad-item');
  const row = db.prepare('SELECT * FROM stock_items WHERE id = ? AND archived = 0').get(id);
  if (!row) throw err('bad-item');
  return row;
}
const expiresFor = (day, given, shelfDays) => {
  if (given !== undefined && given !== null && given !== '') {
    if (!isDay(given) || dayNum(given) < dayNum(day)) throw err('bad-expires');
    return given;
  }
  return shelfDays == null ? null : new Date((dayNum(day) + shelfDays) * 86_400_000).toISOString().slice(0, 10);
};
/** Цена за единицу (миллионные доли копейки) из цены упаковки в копейках. */
export const unitMicro = (packKop, packMilli) => mulDiv(BigInt(packKop) * MICRO, 1000, packMilli);

/**
 * Поставка. b: { date, supplierId, invoice, lines: [{ item, packs, price, expires }], key }.
 * Возвращает { id, total, repeat?, lines: [{ item, qty, jump, avgBefore, avgAfter }] }.
 */
export function receiveDelivery(db, b, { ownerId = null, now }) {
  checkKey(b.key);
  const t = today(db, now);
  const day = b.date ?? t;
  if (!isDay(day) || dayNum(day) > dayNum(t)) throw err('future-date');
  const invoice = text(b.invoice, LIMITS.invoice, 'bad-invoice') || null;
  let supplier = null;
  if (b.supplierId !== null && b.supplierId !== undefined) {
    if (!Number.isInteger(b.supplierId) || !db.prepare('SELECT 1 FROM suppliers WHERE id = ? AND archived = 0').get(b.supplierId)) throw err('bad-supplier');
    supplier = b.supplierId;
  }
  if (!Array.isArray(b.lines) || b.lines.length < 1 || b.lines.length > LIMITS.lines) throw err('no-lines');
  return transaction(db, () => {
    if (b.key) {
      const prev = db.prepare('SELECT id, total_kop FROM stock_deliveries WHERE key = ?').get(b.key);
      if (prev) return { id: Number(prev.id), total: Number(prev.total_kop) / 100, repeat: true, lines: [] };
    }
    const seen = new Set(), prepared = [];
    for (const l of b.lines) {
      if (l === null || typeof l !== 'object') throw err('bad-line');
      const item = liveItem(db, l.item);
      if (seen.has(item.id)) throw err('dup-item');
      seen.add(item.id);
      const packs = milli(l.packs, { min: 1, code: 'bad-qty' });
      const price = kop(l.price);
      prepared.push({ item, packs, price, expires: expiresFor(day, l.expires, item.shelf_days) });
    }
    const total = prepared.reduce((s, l) => s + mulDiv(l.packs, l.price, 1000), 0);
    const did = Number(db.prepare('INSERT INTO stock_deliveries (day, supplier_id, invoice, total_kop, owner_id, at, key) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(day, supplier, invoice, total, ownerId, now, b.key ?? null).lastInsertRowid);
    const out = [];
    for (const l of prepared) {
      const qty = mulDiv(l.packs, l.item.pack_milli, 1000);
      const unit = unitMicro(l.price, l.item.pack_milli);
      const base = Number(l.item.pack_price);
      const jump = base > 0 && Math.abs(l.price - base) * 10 > base * 3;
      const batch = newBatch(db, { item: l.item.id, day, qty, expires: l.expires });
      insertMove(db, { item: l.item.id, kind: 'receipt', day, qty, unit, cost: mulDiv(l.packs, l.price, 1000), batch, delivery: did, flag: jump ? 'price-jump' : null, owner: ownerId, at: now });
      const avgBefore = Number(l.item.avg_micro);
      refreshAvg(db, l.item.id);
      db.prepare('UPDATE stock_items SET ordered_milli = MAX(0, ordered_milli - ?) WHERE id = ?').run(qty, l.item.id);   // принятая поставка гасит «Заказано» (6г3)
      out.push({ item: Number(l.item.id), qty: qty / 1000, jump, avgBefore: avgBefore / 1e8, avgAfter: Number(db.prepare('SELECT avg_micro FROM stock_items WHERE id = ?').get(l.item.id).avg_micro) / 1e8 });
    }
    return { id: did, total: total / 100, lines: out };
  });
}

/** Начальный остаток: разовая запись, пока по позиции нет других движений. b: { item, qty, price (₽ за единицу), expires, key }. */
export function openingBalance(db, b, { ownerId = null, now }) {
  checkKey(b.key);
  return transaction(db, () => {
    if (b.key) { const prev = db.prepare('SELECT id FROM stock_moves WHERE key = ?').get(b.key); if (prev) return { id: Number(prev.id), repeat: true }; }
    const item = liveItem(db, b.item);
    const qty = milli(b.qty, { min: 1 });
    if (typeof b.price !== 'number' || !Number.isFinite(b.price) || b.price < 0 || b.price > 1_000_000 || Math.abs(Math.round(b.price * 1e4) - b.price * 1e4) > 1e-3) throw err('bad-price');
    if (hasMoves(db, item.id)) throw err('has-moves');
    const day = today(db, now);
    const unit = Math.round(b.price * 1e4) * 10_000;
    const batch = newBatch(db, { item: item.id, day, qty, expires: expiresFor(day, b.expires, item.shelf_days) });
    const id = insertMove(db, { item: item.id, kind: 'opening', day, qty, unit, cost: mulDiv(qty, unit, 1_000_000_000), batch, owner: ownerId, at: now, key: b.key });
    refreshAvg(db, item.id);
    return { id };
  });
}

/** Снимает расход с выбранной партии, остальное — с самых старых; запись в stock_alloc нужна для сторно. Остаток вне партий остаётся минусом. */
export function consumeBatches(db, itemId, qty, moveId, chosen = null) {
  let left = qty;
  const order = [...(chosen ? [chosen] : []), ...db.prepare('SELECT * FROM stock_batches WHERE item_id = ? AND qty_left > 0 AND id <> ? ORDER BY day, id').all(itemId, chosen ? chosen.id : 0)];
  for (const bt of order) {
    if (left <= 0) break;
    const take = Math.min(left, Number(bt.qty_left));
    db.prepare('UPDATE stock_batches SET qty_left = qty_left - ? WHERE id = ?').run(take, bt.id);
    db.prepare('INSERT INTO stock_alloc (move_id, batch_id, qty_milli) VALUES (?, ?, ?)').run(moveId, bt.id, take);
    left -= take;
  }
}

/**
 * Расход по награде (SPEC 14.8г-в): движение «usage», причина reward, по средней цене (поставок не было — по справочной цене упаковки).
 * Зовётся внутри транзакции выдачи; key делает запись однократной. Остаток может уйти в минус.
 */
export function usageMove(db, { item, qty, day, usageId, key, at }) {
  const id = spend(db, { item, qty, day, kind: 'usage', reason: 'reward', key, at }).id;
  db.prepare('UPDATE stock_moves SET reward_usage_id = ? WHERE id = ?').run(usageId, id);
  return id;
}

/** Цена единицы для расхода: средняя закупочная, иначе справочная цена упаковки; 0 — цены нет. */
export function priceMicro(row) {
  const avg = Number(row.avg_micro);
  return avg > 0 ? avg : Number(row.pack_price) > 0 ? unitMicro(row.pack_price, row.pack_milli) : 0;
}

/** Расход со склада без блокировки: движение вида kind (минус), партии списываются с самых старых. Возвращает { id, unit, cost }. */
export function spend(db, { item, qty, day, kind, reason, key = null, at }) {
  const row = db.prepare('SELECT * FROM stock_items WHERE id = ?').get(item);
  const unit = priceMicro(row), cost = mulDiv(qty, unit, 1_000_000_000);
  const id = insertMove(db, { item, kind, day, qty: -qty, unit, cost, reason, at, key });
  consumeBatches(db, item, qty, id);
  return { id, unit, cost };
}

/** Списание. b: { item, qty (в базовой единице), reason, comment, batch, key }. Остаток может уйти в минус: negative = true. */
export function writeOff(db, b, { ownerId = null, now }) {
  checkKey(b.key);
  if (!REASONS.includes(b.reason)) throw err('bad-reason');
  const comment = text(b.comment, LIMITS.comment, 'bad-comment');
  if (b.reason === 'other' && comment.length < 3) throw err('comment-required');
  return transaction(db, () => {
    if (b.key) { const prev = db.prepare('SELECT id FROM stock_moves WHERE key = ?').get(b.key); if (prev) return { id: Number(prev.id), repeat: true }; }
    const item = liveItem(db, b.item);
    const qty = milli(b.qty, { min: 1 });
    let chosen = null;
    if (b.batch !== undefined && b.batch !== null) {
      if (b.reason !== 'expired') throw err('bad-batch');
      chosen = db.prepare('SELECT * FROM stock_batches WHERE id = ? AND item_id = ? AND qty_left > 0').get(b.batch, item.id);
      if (!chosen) throw err('bad-batch');
    }
    const day = today(db, now), avg = Number(item.avg_micro);
    const id = insertMove(db, { item: item.id, kind: 'writeoff', day, qty: -qty, unit: avg, cost: mulDiv(qty, avg, 1_000_000_000), reason: b.reason, comment: comment || null, owner: ownerId, at: now, key: b.key });
    consumeBatches(db, item.id, qty, id, chosen);
    const after = balance(db, item.id);
    return { id, cost: mulDiv(qty, avg, 1_000_000_000) / 100, negative: after < 0, balance: after / 1000 };
  });
}

export function reverseOne(db, m, { why, ownerId, now }) {
  const day = today(db, now);
  const rid = insertMove(db, { item: m.item_id, kind: 'reversal', day, qty: -Number(m.qty_milli), unit: Number(m.unit_micro), cost: Number(m.cost_kop), batch: m.batch_id, delivery: m.delivery_id, reason: m.reason, comment: why || null, reverses: m.id, owner: ownerId, at: now });
  db.prepare('UPDATE stock_moves SET reversed_by = ? WHERE id = ?').run(rid, m.id);
  const alloc = db.prepare('SELECT batch_id, qty_milli FROM stock_alloc WHERE move_id = ?').all(m.id);
  if (alloc.length) {
    for (const a of alloc) db.prepare('UPDATE stock_batches SET qty_left = qty_left + ? WHERE id = ?').run(a.qty_milli, a.batch_id);
  } else if (m.batch_id != null) {
    db.prepare('UPDATE stock_batches SET qty_left = 0 WHERE id = ?').run(m.batch_id);
  }
  refreshAvg(db, m.item_id);
  return rid;
}
const whyOf = (v) => { const s = text(v, LIMITS.why, 'bad-reason'); return s; };

/** Сторно списания или начального остатка. Поставка отменяется целиком: reverseDelivery. */
export function reverseMove(db, { id, why }, { ownerId = null, now }) {
  const w = whyOf(why);
  return transaction(db, () => {
    const m = db.prepare('SELECT * FROM stock_moves WHERE id = ?').get(id);
    if (!m) throw err('not-found');
    if (m.kind === 'reversal' || m.reversed_by != null) throw err('not-reversible');
    if (m.kind === 'receipt') throw err('use-delivery');
    if (m.kind === 'usage') throw err('not-reversible');
    if (m.kind === 'count') throw err('use-inventory');
    if (m.kind === 'prod') throw err('use-production');
    if (m.kind === 'sale') throw err('use-shift');
    const rid = reverseOne(db, m, { why: w, ownerId, now });
    return { id: rid, negative: balance(db, Number(m.item_id)) < 0, item: Number(m.item_id), kind: m.kind };
  });
}

export function reverseDelivery(db, { id, why }, { ownerId = null, now }) {
  const w = whyOf(why);
  return transaction(db, () => {
    const d = db.prepare('SELECT * FROM stock_deliveries WHERE id = ?').get(id);
    if (!d) throw err('not-found');
    if (d.reversed) throw err('not-reversible');
    const negative = [];
    for (const m of db.prepare("SELECT * FROM stock_moves WHERE delivery_id = ? AND kind = 'receipt' AND reversed_by IS NULL").all(id)) {
      reverseOne(db, m, { why: w, ownerId, now });
      if (balance(db, Number(m.item_id)) < 0) negative.push(Number(m.item_id));
    }
    db.prepare('UPDATE stock_deliveries SET reversed = 1 WHERE id = ?').run(id);
    return { negative };
  });
}
