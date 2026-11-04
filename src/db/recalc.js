// «Пересчитать период» (SPEC 14.8г-е, часть 6е): строки смен без себестоимости получают её по нынешним ценам и техкартам.
// Строки, у которых себестоимость уже есть, не меняются; движения склада не трогаются. Прежнее хранится, пересчёт можно отменить.

import { transaction } from './tx.js';
import { mulDiv } from './num.js';
import { err, checkKey, priceMicro } from './stock.js';
import { shiftUsage } from './recipes.js';
import { semiUnit } from './production.js';
import { margin, resolvePeriod } from './reports.js';

const MICRO_BILLION = 1_000_000_000;

/** Себестоимость строки по нынешним ценам. { cost } или { missing: [названия] } (нет цены, нет техкарты, добавка в архиве). */
function priceLine(db, l, mods) {
  let u;
  try { u = shiftUsage(db, Number(l.size_id), Number(l.portions), mods); } catch { return { missing: ['добавка в архиве'] }; }
  if (!u || u.size.archived || !u.size.hasRecipe) return { missing: ['нет техкарты'] };
  let cost = 0;
  const missing = [];
  for (const r of u.rows) {
    const row = db.prepare('SELECT * FROM stock_items WHERE id = ?').get(r.item), unit = priceMicro(row);
    if (unit === 0) missing.push(row.name); else cost += mulDiv(r.qty, unit, MICRO_BILLION);
  }
  for (const r of u.semis) {
    const unit = semiUnit(db, r.semi);
    if (unit === 0) missing.push(db.prepare('SELECT name FROM semis WHERE id = ?').get(r.semi).name); else cost += mulDiv(r.qty, unit, MICRO_BILLION);
  }
  return missing.length ? { missing: [...new Set(missing)] } : { cost };
}

/** Расчёт без записи: что получит цену, что останется без неё, маржа было → станет (копейки). */
export function recalcPreview(db, now, q) {
  const p = resolvePeriod(db, now, q);
  const shifts = Number(db.prepare('SELECT COUNT(*) n FROM shifts WHERE reversed = 0 AND day BETWEEN ? AND ?').get(p.from, p.to).n);
  if (!shifts) throw err('no-data');
  const cand = db.prepare(`SELECT l.*, s.id AS shift, COALESCE((SELECT SUM(m.plus_kop * m.count) FROM shift_line_mods m WHERE m.line_id = l.id), 0) AS plus
    FROM shift_lines l JOIN shifts s ON s.id = l.shift_id WHERE s.reversed = 0 AND s.day BETWEEN ? AND ? AND l.cost_kop IS NULL ORDER BY l.id`).all(p.from, p.to);
  const before = Math.round(margin(db, p).total.margin * 100);
  const priced = [], stuck = new Map();
  let gain = 0;
  for (const l of cand) {
    const mods = db.prepare('SELECT modifier_id AS id, count FROM shift_line_mods WHERE line_id = ?').all(l.id).map(m => ({ id: Number(m.id), count: Number(m.count) }));
    const r = priceLine(db, l, mods);
    if (r.cost === undefined) { for (const n of r.missing) stuck.set(n, (stuck.get(n) ?? 0) + 1); continue; }
    priced.push({ id: Number(l.id), shift: Number(l.shift), cost: r.cost });
    gain += Number(l.portions) * Number(l.price_kop) + Number(l.plus) - r.cost;
  }
  return {
    period: p, noCostLines: cand.length, lines: priced.length, shifts: new Set(priced.map(x => x.shift)).size, stillMissing: [...stuck.keys()].sort((a, b) => a.localeCompare(b, 'ru')),
    stuckLines: cand.length - priced.length, beforeKop: before, afterKop: before + gain, _priced: priced,
  };
}

const publicPreview = ({ _priced, ...r }) => r;
export const previewJson = (db, now, q) => publicPreview(recalcPreview(db, now, q));

/** Запись. b: { period, from, to, key, expect: { lines, afterKop } }. Один раз на ключ. Возвращает { id, lines, shifts, beforeKop, afterKop, stillMissing, repeat? }. */
export function recalcApply(db, now, b, { ownerId = null } = {}) {
  checkKey(b.key);
  return transaction(db, () => {
    if (b.key) {
      const prev = db.prepare('SELECT * FROM cost_recalcs WHERE key = ?').get(b.key);
      if (prev) return { id: Number(prev.id), lines: Number(prev.lines), shifts: Number(prev.shifts), beforeKop: Number(prev.before_kop), afterKop: Number(prev.after_kop), stillMissing: [], repeat: true };
    }
    const pv = recalcPreview(db, now, b);
    if (!pv._priced.length) { const e = err('nothing'); e.preview = { stillMissing: pv.stillMissing }; throw e; }
    if (b.expect && (b.expect.lines !== pv.lines || b.expect.afterKop !== pv.afterKop)) { const e = err('changed'); e.preview = publicPreview(pv); throw e; }
    const id = Number(db.prepare('INSERT INTO cost_recalcs (at, owner_id, from_day, to_day, lines, shifts, before_kop, after_kop, key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(now, ownerId, pv.period.from, pv.period.to, pv.lines, pv.shifts, pv.beforeKop, pv.afterKop, b.key ?? null).lastInsertRowid);
    for (const x of pv._priced) {
      const old = db.prepare('SELECT missing FROM shift_lines WHERE id = ?').get(x.id);
      db.prepare('INSERT INTO cost_recalc_lines (recalc_id, line_id, old_missing, new_cost) VALUES (?, ?, ?, ?)').run(id, x.id, old.missing ?? null, x.cost);
      db.prepare('UPDATE shift_lines SET cost_kop = ?, missing = NULL WHERE id = ?').run(x.cost, x.id);
    }
    return { id, lines: pv.lines, shifts: pv.shifts, beforeKop: pv.beforeKop, afterKop: pv.afterKop, stillMissing: pv.stillMissing, period: pv.period };
  });
}

/** Состояние пересчёта: можно ли отменить (все его строки не менялись и смены не отменены). */
function undoState(db, r) {
  if (Number(r.undone)) return 'undone';
  const L = db.prepare(`SELECT c.new_cost, l.cost_kop, s.reversed FROM cost_recalc_lines c JOIN shift_lines l ON l.id = c.line_id JOIN shifts s ON s.id = l.shift_id WHERE c.recalc_id = ?`).all(r.id);
  return L.every(x => x.cost_kop != null && Number(x.cost_kop) === Number(x.new_cost) && !Number(x.reversed)) ? 'ok' : 'changed';
}

/** Отмена: прежние значения возвращаются. Нельзя, если строки изменились позже или смена отменена. */
export function recalcUndo(db, now, { id }) {
  return transaction(db, () => {
    const r = db.prepare('SELECT * FROM cost_recalcs WHERE id = ?').get(id);
    if (!r) throw err('not-found');
    const st = undoState(db, r);
    if (st === 'undone') throw err('already-undone');
    if (st !== 'ok') throw err('not-latest');
    for (const x of db.prepare('SELECT * FROM cost_recalc_lines WHERE recalc_id = ?').all(id)) {
      db.prepare('UPDATE shift_lines SET cost_kop = NULL, missing = ? WHERE id = ?').run(x.old_missing ?? null, x.line_id);
    }
    db.prepare('UPDATE cost_recalcs SET undone = 1 WHERE id = ?').run(id);
    return { id: Number(id), lines: Number(r.lines), from: r.from_day, to: r.to_day, beforeKop: Number(r.before_kop), afterKop: Number(r.after_kop) };
  });
}

/** Последний пересчёт, который ещё можно отменить: нужен экрану «Маржа». */
export function lastRecalc(db) {
  const r = db.prepare('SELECT * FROM cost_recalcs WHERE undone = 0 ORDER BY id DESC LIMIT 1').get();
  if (!r || undoState(db, r) !== 'ok') return null;
  return { id: Number(r.id), at: Number(r.at), from: r.from_day, to: r.to_day, lines: Number(r.lines), beforeKop: Number(r.before_kop), afterKop: Number(r.after_kop) };
}
