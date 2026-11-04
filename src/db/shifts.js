// «Смена» (SPEC 14.8г-г, часть 6г2): документ продаж за игровой день. Запись списывает сырьё по техкартам (вид движения sale),
// сохраняет снимок цен и себестоимости; отмена — сторно целиком. Количества — тысячные, деньги — копейки.

import { transaction } from './tx.js';
import { shiftUsage } from './recipes.js';
import { insertSemi, spendSemi, semiBalance } from './production.js';
import { err, today, isDay, dayNum, checkKey, text, LIMITS, spend, reverseOne, balance } from './stock.js';

export const SHIFT = { portionsMax: 999, revenueMax: 1_000_000, rangeDays: 93 };

const sizeName = (name, volume) => (volume == null ? name : `${name} ${volume} мл`);

function revenueKop(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > SHIFT.revenueMax) throw err('bad-revenue');
  const k = Math.round(v * 100);
  if (Math.abs(k - v * 100) > 1e-3) throw err('bad-revenue');
  return k;
}

/** Разбор строк документа: размер, порции, добавки. Проверка без записи; нет техкарты — ошибка со списком позиций. */
function parseLines(db, raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > LIMITS.lines) throw err('no-lines');
  const seen = new Set(), out = [], blocked = [];
  for (const l of raw) {
    if (l === null || typeof l !== 'object' || !Number.isInteger(l.size)) throw err('bad-line');
    if (seen.has(l.size)) throw err('dup-line');
    seen.add(l.size);
    if (!Number.isInteger(l.qty) || l.qty < 1 || l.qty > SHIFT.portionsMax) throw err('bad-qty');
    const mods = Array.isArray(l.mods) ? l.mods.filter(m => m && Number(m.count) !== 0) : [];
    const ids = new Set();
    for (const m of mods) {
      if (!Number.isInteger(m.id) || !Number.isInteger(m.count) || m.count < 1 || m.count > l.qty || ids.has(m.id)) throw err('mod-bad');
      ids.add(m.id);
    }
    const u = shiftUsage(db, l.size, l.qty, mods);
    if (!u) throw err('bad-line');
    if (u.size.archived || !u.size.hasRecipe || u.size.priceKop <= 0) blocked.push(sizeName(u.size.name, u.size.volume));
    out.push({ ...l, usage: u });
  }
  if (blocked.length) { const e = err('no-recipe'); e.items = blocked; throw e; }
  return out;
}

/**
 * Запись смены. b: { date, comment, revenue (₽ | null), lines: [{ size, qty, mods: [{ id, count }] }], key }.
 * Возвращает { id, number, day, portions, list, fact, cost (₽ | null), missing, negative, repeat? }.
 */
export function recordShift(db, b, ctx) {
  return transaction(db, () => writeShift(db, { ...b, source: 'manual', fileHash: null }, ctx));
}

/**
 * Запись смены внутри уже открытой транзакции (так несколько смен импорта пишутся разом, SPEC 14.8г-ж).
 * Дополнительно b.source ('manual' | 'import') и b.fileHash; из запроса клиента они не берутся.
 */
export function writeShift(db, b, { ownerId = null, now }) {
  checkKey(b.key);
  const t = today(db, now), day = b.date ?? t;
  if (!isDay(day) || dayNum(day) > dayNum(t)) throw err('future-date');
  const comment = text(b.comment, LIMITS.comment, 'bad-comment') || null;
  const fact = revenueKop(b.revenue);
  {
    if (b.key) { const prev = db.prepare('SELECT * FROM shifts WHERE key = ?').get(b.key); if (prev) return { ...brief(db, prev), repeat: true }; }
    const lines = parseLines(db, b.lines);
    const number = Number(db.prepare('SELECT COALESCE(MAX(number), 0) AS n FROM shifts WHERE day = ?').get(day).n) + 1;
    const sid = Number(db.prepare('INSERT INTO shifts (day, number, comment, fact_kop, owner_id, at, key, source, file_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(day, number, comment, fact, ownerId, now, b.key ?? null, b.source ?? 'manual', b.fileHash ?? null).lastInsertRowid);
    let list = 0, portions = 0;
    const touched = new Set(), semiTouched = new Set(), missingAll = new Set();
    for (const l of lines) {
      const u = l.usage;
      let cost = 0;
      const missing = [];
      for (const r of u.rows) {
        const m = spend(db, { item: r.item, qty: r.qty, day, kind: 'sale', reason: 'sale', at: now });
        db.prepare('UPDATE stock_moves SET shift_id = ? WHERE id = ?').run(sid, m.id);
        if (m.unit === 0) missing.push(db.prepare('SELECT name FROM stock_items WHERE id = ?').get(r.item).name); else cost += m.cost;
        touched.add(r.item);
      }
      for (const r of u.semis) {
        const m = spendSemi(db, { semi: r.semi, qty: r.qty, day, kind: 'usage', at: now });
        db.prepare("UPDATE semi_moves SET shift_id = ?, reason = 'sale' WHERE id = ?").run(sid, m.id);
        if (m.unit === 0) missing.push(db.prepare('SELECT name FROM semis WHERE id = ?').get(r.semi).name); else cost += m.cost;
        semiTouched.add(r.semi);
      }
      const lid = Number(db.prepare('INSERT INTO shift_lines (shift_id, size_id, name, volume, portions, price_kop, cost_kop, missing) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(sid, u.size.id, u.size.name, u.size.volume, l.qty, u.size.priceKop, missing.length ? null : cost, missing.length ? [...new Set(missing)].join(' | ') : null).lastInsertRowid);
      let plus = 0;
      for (const m of u.mods) { db.prepare('INSERT INTO shift_line_mods (line_id, modifier_id, name, count, plus_kop) VALUES (?, ?, ?, ?, ?)').run(lid, m.id, m.name, m.count, m.plusKop); plus += m.count * m.plusKop; }
      list += l.qty * u.size.priceKop + plus;
      portions += l.qty;
      missing.forEach(x => missingAll.add(x));
    }
    db.prepare('UPDATE shifts SET list_kop = ? WHERE id = ?').run(list, sid);
    const negative = [...[...touched].filter(i => balance(db, i) < 0).map(i => db.prepare('SELECT name FROM stock_items WHERE id = ?').get(i).name),
      ...[...semiTouched].filter(i => semiBalance(db, i) < 0).map(i => db.prepare('SELECT name FROM semis WHERE id = ?').get(i).name)];
    return { ...brief(db, db.prepare('SELECT * FROM shifts WHERE id = ?').get(sid)), portions, missing: [...missingAll], negative };
  }
}

/** Итоги смены для ответа и журнала. */
export { brief as shiftBrief };
function brief(db, s) {
  const L = db.prepare('SELECT portions, cost_kop FROM shift_lines WHERE shift_id = ?').all(s.id);
  const missing = L.some(l => l.cost_kop == null);
  const cost = missing ? null : L.reduce((a, l) => a + Number(l.cost_kop), 0);
  return {
    id: Number(s.id), number: Number(s.number), day: s.day, portions: L.reduce((a, l) => a + Number(l.portions), 0), list: Number(s.list_kop) / 100,
    fact: s.fact_kop == null ? null : Number(s.fact_kop) / 100, cost: cost === null ? null : cost / 100, missing: [], negative: [],
  };
}

/** Отмена смены целиком: расход возвращается в партии, остаток полуфабриката возвращается. */
export function reverseShift(db, { id, why }, { ownerId = null, now }) {
  const w = text(why, LIMITS.why, 'bad-reason');
  return transaction(db, () => {
    const s = db.prepare('SELECT * FROM shifts WHERE id = ?').get(id);
    if (!s) throw err('not-found');
    if (s.reversed) throw err('already-reversed');
    const day = today(db, now);
    for (const m of db.prepare("SELECT * FROM stock_moves WHERE shift_id = ? AND kind = 'sale' AND reversed_by IS NULL").all(id)) { reverseOne(db, m, { why: w, ownerId, now }); }
    for (const m of db.prepare('SELECT * FROM semi_moves WHERE shift_id = ? AND reversed_by IS NULL ORDER BY id').all(id)) {
      const rid = insertSemi(db, { semi: Number(m.semi_id), kind: 'reversal', day, qty: -Number(m.qty_milli), unit: Number(m.unit_micro), cost: Number(m.cost_kop), reason: m.reason, comment: w || null, reverses: Number(m.id), owner: ownerId, at: now });
      db.prepare('UPDATE semi_moves SET reversed_by = ? WHERE id = ?').run(rid, m.id);
    }
    db.prepare('UPDATE shifts SET reversed = 1 WHERE id = ?').run(id);
    return { day: s.day, number: Number(s.number) };
  });
}

/** Журнал смен за период (включительно), новые сверху. */
export function listShifts(db, { from, to }, now) {
  const t = today(db, now);
  const end = to ?? t, start = from ?? new Date((dayNum(end) - 13) * 86_400_000).toISOString().slice(0, 10);
  if (!isDay(start) || !isDay(end) || dayNum(start) > dayNum(end) || dayNum(end) - dayNum(start) + 1 > SHIFT.rangeDays) throw err('bad-range');
  return db.prepare(`SELECT s.*, o.login FROM shifts s LEFT JOIN owners o ON o.id = s.owner_id WHERE s.day BETWEEN ? AND ? ORDER BY s.day DESC, s.id DESC`).all(start, end).map(s => {
    const L = db.prepare('SELECT * FROM shift_lines WHERE shift_id = ? ORDER BY id').all(s.id).map(l => ({
      id: Number(l.id), size: Number(l.size_id), name: l.name, volume: l.volume == null ? null : Number(l.volume), portions: Number(l.portions), price: Number(l.price_kop) / 100,
      cost: l.cost_kop == null ? null : Number(l.cost_kop) / 100, missing: l.missing ? l.missing.split(' | ') : [],
      mods: db.prepare('SELECT modifier_id, name, count, plus_kop FROM shift_line_mods WHERE line_id = ?').all(l.id).map(m => ({ id: Number(m.modifier_id), name: m.name, count: Number(m.count), plus: Number(m.plus_kop) / 100 })),
    }));
    const missing = L.some(l => l.cost === null), cost = missing ? null : Math.round(L.reduce((a, l) => a + l.cost * 100, 0)) / 100, rev = s.fact_kop == null ? Number(s.list_kop) / 100 : Number(s.fact_kop) / 100;
    return {
      id: Number(s.id), day: s.day, number: Number(s.number), comment: s.comment, list: Number(s.list_kop) / 100, fact: s.fact_kop == null ? null : Number(s.fact_kop) / 100,
      portions: L.reduce((a, l) => a + l.portions, 0), lines: L, cost, share: cost !== null && rev > 0 ? Math.round(cost / rev * 1000) / 10 : null,
      missing: [...new Set(L.flatMap(l => l.missing))], reversed: !!s.reversed, at: Number(s.at), login: s.login ?? null, source: s.source ?? 'manual',
    };
  });
}

/** День смены: строка «Наградами игры» и число смен (SPEC 14.8г-г). */
export function shiftDay(db, day, now) {
  const d = day ?? today(db, now);
  if (!isDay(d)) throw err('bad-range');
  const w = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(portions), 0) AS p, COALESCE(SUM(total_cost_kop), 0) AS c, COALESCE(SUM(CASE WHEN total_cost_kop IS NULL THEN 1 ELSE 0 END), 0) AS nc FROM reward_usage WHERE day = ? AND state = 'written'").get(d);
  const k = db.prepare("SELECT COUNT(*) AS n FROM reward_usage WHERE day = ? AND state = 'skipped' AND checked_at IS NULL AND late_at IS NULL").get(d);
  const shifts = db.prepare('SELECT COUNT(*) AS n FROM shifts WHERE day = ? AND reversed = 0').get(d);
  return { day: d, rewards: { count: Number(w.p), cost: Number(w.c) / 100, noPrice: Number(w.nc), unwritten: Number(k.n) }, shifts: Number(shifts.n), nextNumber: Number(db.prepare('SELECT COALESCE(MAX(number), 0) AS n FROM shifts WHERE day = ?').get(d).n) + 1 };
}
