// «Производство» (SPEC 14.8г-г, часть 6г1): партия полуфабриката списывает сырьё и даёт остаток полуфабриката.
// Остаток полуфабриката ведётся движениями semi_moves после его первой партии; до неё напитки раскрываются до сырья.
// Количества — тысячные, деньги — копейки, цена за единицу — миллионные доли копейки (как на складе).

import { transaction } from './tx.js';
import { milli, mulDiv } from './num.js';
import { productionUsage } from './recipes.js';
import { err, today, isDay, dayNum, checkKey, text, LIMITS, REASONS, spend, reverseOne, balance } from './stock.js';

export const BATCH_MAX = 10;   // партия не больше 10 выходов техкарты

export const semiBalance = (db, id) => Number(db.prepare('SELECT COALESCE(SUM(qty_milli), 0) AS q FROM semi_moves WHERE semi_id = ?').get(id).q);
/** Цена единицы по последней неотменённой партии; 0 — цены нет. */
export const semiUnit = (db, id) => Number(db.prepare("SELECT unit_micro FROM semi_moves WHERE semi_id = ? AND kind = 'produce' AND reversed_by IS NULL AND unit_micro > 0 ORDER BY id DESC LIMIT 1").get(id)?.unit_micro ?? 0);
const itemName = (db, id) => db.prepare('SELECT name FROM stock_items WHERE id = ?').get(id).name;

export const insertSemi = (db, m) => Number(db.prepare(`INSERT INTO semi_moves (semi_id, kind, day, qty_milli, unit_micro, cost_kop, production_id, reward_usage_id, reason, comment, reverses_id, owner_id, at, key)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(m.semi, m.kind, m.day, m.qty, m.unit ?? 0, m.cost ?? 0, m.production ?? null, m.usage ?? null, m.reason ?? null, m.comment ?? null, m.reverses ?? null, m.owner ?? null, m.at, m.key ?? null).lastInsertRowid);

/** Расход полуфабриката с остатка (по награде или партией другого полуфабриката). Остаток может уйти в минус. */
export function spendSemi(db, { semi, qty, day, kind = 'usage', usageId = null, productionId = null, key = null, at }) {
  const unit = semiUnit(db, semi), cost = mulDiv(qty, unit, 1_000_000_000);
  return { id: insertSemi(db, { semi, kind, day, qty: -qty, unit, cost, usage: usageId, production: productionId, reason: kind === 'usage' && usageId ? 'reward' : 'production', at, key }), unit, cost };
}

/** Список для экрана: полуфабрикаты с остатком и ценой единицы. */
export function listSemiStock(db) {
  return db.prepare('SELECT id, name, unit, yield_milli FROM semis WHERE archived = 0 ORDER BY name_key').all().map(s => {
    const id = Number(s.id), tracked = !!db.prepare("SELECT 1 FROM semi_moves WHERE semi_id = ? AND kind = 'produce'").get(id), u = semiUnit(db, id);
    return { id, name: s.name, unit: s.unit, yield: Number(s.yield_milli) / 1000, tracked, qty: semiBalance(db, id) / 1000, unitCost: u ? u / 1e8 : null };
  });
}

/**
 * Партия. b: { semi, qty (сколько готового получили; по умолчанию выход техкарты), date, comment, key }.
 * Возвращает { id, cost (₽ | null), missing: [названия без цены], negative: [названия, ушедшие в минус], repeat? }.
 */
export function produce(db, b, { ownerId = null, now }) {
  checkKey(b.key);
  const t = today(db, now), day = b.date ?? t;
  if (!isDay(day) || dayNum(day) > dayNum(t)) throw err('future-date');
  const comment = text(b.comment, LIMITS.comment, 'bad-comment') || null;
  return transaction(db, () => {
    if (b.key) { const prev = db.prepare('SELECT id, cost_kop FROM productions WHERE key = ?').get(b.key); if (prev) return { id: Number(prev.id), cost: prev.cost_kop == null ? null : Number(prev.cost_kop) / 100, missing: [], negative: [], repeat: true }; }
    const s = Number.isInteger(b.semi) ? db.prepare('SELECT * FROM semis WHERE id = ? AND archived = 0').get(b.semi) : null;
    if (!s) throw err('bad-semi');
    const yieldM = Number(s.yield_milli);
    const got = b.qty === undefined || b.qty === null ? yieldM : milli(b.qty, { min: 1 });
    if (got > yieldM * BATCH_MAX) throw err('bad-qty');
    const u = productionUsage(db, Number(s.id), got);
    const pid = Number(db.prepare('INSERT INTO productions (semi_id, day, qty_milli, comment, owner_id, at, key) VALUES (?, ?, ?, ?, ?, ?, ?)').run(s.id, day, got, comment, ownerId, now, b.key ?? null).lastInsertRowid);
    let cost = 0;
    const missing = [], touched = [];
    for (const r of u.rows) {
      const m = spend(db, { item: r.item, qty: r.qty, day, kind: 'prod', reason: 'production', at: now });
      db.prepare('UPDATE stock_moves SET production_id = ? WHERE id = ?').run(pid, m.id);
      if (m.unit === 0) missing.push(itemName(db, r.item)); else cost += m.cost;
      touched.push(r.item);
    }
    const nested = [];
    for (const r of u.semis) {
      const m = spendSemi(db, { semi: r.semi, qty: r.qty, day, kind: 'usage', productionId: pid, at: now });
      if (m.unit === 0) missing.push(db.prepare('SELECT name FROM semis WHERE id = ?').get(r.semi).name); else cost += m.cost;
      nested.push(r.semi);
    }
    const total = missing.length ? null : cost;
    db.prepare('UPDATE productions SET cost_kop = ?, missing = ? WHERE id = ?').run(total, missing.length ? missing.join(' | ') : null, pid);
    insertSemi(db, { semi: Number(s.id), kind: 'produce', day, qty: got, unit: total === null ? 0 : mulDiv(total, 1_000_000_000, got), cost: total ?? 0, production: pid, owner: ownerId, at: now });
    const negative = [...touched.filter(i => balance(db, i) < 0).map(i => itemName(db, i)), ...nested.filter(i => semiBalance(db, i) < 0).map(i => db.prepare('SELECT name FROM semis WHERE id = ?').get(i).name)];
    return { id: pid, cost: total === null ? null : total / 100, missing, negative };
  });
}

/** Отмена партии целиком: сырьё возвращается, остаток полуфабриката уменьшается (может уйти в минус, если уже расходовался). */
export function reverseProduction(db, { id, why }, { ownerId = null, now }) {
  const w = text(why, LIMITS.why, 'bad-reason');
  return transaction(db, () => {
    const p = db.prepare('SELECT * FROM productions WHERE id = ?').get(id);
    if (!p) throw err('not-found');
    if (p.reversed) throw err('not-reversible');
    const day = today(db, now);
    for (const m of db.prepare("SELECT * FROM stock_moves WHERE production_id = ? AND kind = 'prod' AND reversed_by IS NULL").all(id)) reverseOne(db, m, { why: w, ownerId, now });
    for (const m of db.prepare('SELECT * FROM semi_moves WHERE production_id = ? AND reversed_by IS NULL ORDER BY id').all(id)) {
      const rid = insertSemi(db, { semi: Number(m.semi_id), kind: 'reversal', day, qty: -Number(m.qty_milli), unit: Number(m.unit_micro), cost: Number(m.cost_kop), production: Number(id), reason: m.reason, comment: w || null, reverses: Number(m.id), owner: ownerId, at: now });
      db.prepare('UPDATE semi_moves SET reversed_by = ? WHERE id = ?').run(rid, m.id);
    }
    db.prepare('UPDATE productions SET reversed = 1 WHERE id = ?').run(id);
    return { semi: Number(p.semi_id), negative: semiBalance(db, Number(p.semi_id)) < 0 };
  });
}

/** Списание полуфабриката (брак партии); только у полуфабриката с остатком. b: { semi, qty, reason, comment, key }. */
export function writeOffSemi(db, b, { ownerId = null, now }) {
  checkKey(b.key);
  if (!REASONS.includes(b.reason)) throw err('bad-reason');
  const comment = text(b.comment, LIMITS.comment, 'bad-comment');
  if (b.reason === 'other' && comment.length < 3) throw err('comment-required');
  return transaction(db, () => {
    if (b.key) { const prev = db.prepare('SELECT id FROM semi_moves WHERE key = ?').get(b.key); if (prev) return { id: Number(prev.id), repeat: true }; }
    const s = Number.isInteger(b.semi) ? db.prepare('SELECT id FROM semis WHERE id = ? AND archived = 0').get(b.semi) : null;
    if (!s || !db.prepare("SELECT 1 FROM semi_moves WHERE semi_id = ? AND kind = 'produce'").get(s.id)) throw err('bad-semi');
    const qty = milli(b.qty, { min: 1 }), unit = semiUnit(db, Number(s.id)), cost = mulDiv(qty, unit, 1_000_000_000);
    const id = insertSemi(db, { semi: Number(s.id), kind: 'writeoff', day: today(db, now), qty: -qty, unit, cost, reason: b.reason, comment: comment || null, owner: ownerId, at: now, key: b.key });
    const after = semiBalance(db, Number(s.id));
    return { id, cost: cost / 100, negative: after < 0, balance: after / 1000 };
  });
}

export function listProductions(db, { limit = 30, offset = 0 } = {}) {
  return db.prepare(`SELECT p.*, s.name, s.unit, o.login FROM productions p JOIN semis s ON s.id = p.semi_id LEFT JOIN owners o ON o.id = p.owner_id ORDER BY p.id DESC LIMIT ? OFFSET ?`).all(limit, offset)
    .map(p => ({ id: Number(p.id), semi: Number(p.semi_id), name: p.name, unit: p.unit, day: p.day, qty: Number(p.qty_milli) / 1000, cost: p.cost_kop == null ? null : Number(p.cost_kop) / 100,
      missing: p.missing ? p.missing.split(' | ') : [], comment: p.comment, reversed: !!p.reversed, at: Number(p.at), login: p.login ?? null }));
}
