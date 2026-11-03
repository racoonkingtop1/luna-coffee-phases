// Инвентаризация вслепую (SPEC 14.8г-г, часть 6г1): факт по позициям, расхождения по закупочной цене без потерь.
// Расчёт ничего не пишет; применение пересчитывает по текущему учёту и записывает движения вида count.
// Недостача снимается с самых старых партий, излишек становится новой партией по средней цене.

import { transaction } from './tx.js';
import { milli, mulDiv } from './num.js';
import { err, today, isDay, dayNum, checkKey, text, LIMITS, liveItem, balance, spend, newBatch, insertMove, priceMicro, reverseOne } from './stock.js';

const money = (qty, unit) => (qty < 0 ? -1 : 1) * mulDiv(Math.abs(qty), unit, 1_000_000_000);

/** Строки расчёта: b.lines [{ item, fact }], fact пусто — «не считали». Возвращает { day, rows, short, over, n } (суммы в копейках). */
function calc(db, b, now) {
  const t = today(db, now), day = b.date ?? t;
  if (!isDay(day) || dayNum(day) > dayNum(t)) throw err('future-date');
  if (!Array.isArray(b.lines) || b.lines.length > 1000) throw err('bad-line');
  const seen = new Set(), rows = [];
  let short = 0, over = 0;
  for (const l of b.lines) {
    if (l === null || typeof l !== 'object') throw err('bad-line');
    if (l.fact === undefined || l.fact === null || l.fact === '') continue;
    const item = liveItem(db, l.item);
    if (seen.has(item.id)) throw err('dup-item');
    seen.add(item.id);
    const fact = milli(l.fact), book = balance(db, item.id), diff = fact - book, unit = priceMicro(item), value = money(diff, unit);
    if (value < 0) short -= value; else over += value;
    rows.push({ item: Number(item.id), name: item.name, unit: item.unit, fact, book, diff, unitMicro: unit, value });
  }
  if (!rows.length) throw err('no-lines');
  return { day, rows, short, over };
}
const view = (c) => ({
  day: c.day, n: c.rows.length, short: c.short / 100, over: c.over / 100, net: (c.over - c.short) / 100,
  rows: c.rows.map(r => ({ item: r.item, name: r.name, unit: r.unit, fact: r.fact / 1000, book: r.book / 1000, diff: r.diff / 1000, value: r.value / 100, noPrice: r.unitMicro === 0 && r.diff !== 0,
    big: r.book !== 0 && Math.abs(r.diff) * 20 > Math.abs(r.book) })),   // расхождение больше 5 % от учёта подсвечивается
});

/** «Показать расхождения»: ничего не пишет. */
export function previewInventory(db, b, { now }) {
  return view(calc(db, b, now));
}

/**
 * «Применить факт». b: { date, lines, expect: { [item]: учёт, который видел пользователь }, key }.
 * Если учёт изменился с момента расчёта, ничего не пишется: бросает 'changed' с e.preview (новый расчёт).
 */
export function applyInventory(db, b, { ownerId = null, now }) {
  checkKey(b.key);
  return transaction(db, () => {
    if (b.key) { const prev = db.prepare('SELECT * FROM inventories WHERE key = ?').get(b.key); if (prev) return { id: Number(prev.id), repeat: true, n: Number(prev.lines_n), short: Number(prev.short_kop) / 100, over: Number(prev.over_kop) / 100, net: (Number(prev.over_kop) - Number(prev.short_kop)) / 100 }; }
    const c = calc(db, b, now);
    if (b.expect && typeof b.expect === 'object' && c.rows.some(r => b.expect[r.item] !== undefined && Math.round(b.expect[r.item] * 1000) !== r.book)) {
      const e = err('changed'); e.preview = view(c); throw e;
    }
    const id = Number(db.prepare('INSERT INTO inventories (day, lines_n, short_kop, over_kop, owner_id, at, key) VALUES (?, ?, ?, ?, ?, ?, ?)').run(c.day, c.rows.length, c.short, c.over, ownerId, now, b.key ?? null).lastInsertRowid);
    for (const r of c.rows) {
      let moveId = null;
      if (r.diff > 0) {
        const batch = newBatch(db, { item: r.item, day: c.day, qty: r.diff, expires: null });
        moveId = insertMove(db, { item: r.item, kind: 'count', day: c.day, qty: r.diff, unit: r.unitMicro, cost: mulDiv(r.diff, r.unitMicro, 1_000_000_000), batch, reason: 'inventory', owner: ownerId, at: now });
      } else if (r.diff < 0) {
        moveId = spend(db, { item: r.item, qty: -r.diff, day: c.day, kind: 'count', reason: 'inventory', at: now }).id;
        db.prepare('UPDATE stock_moves SET owner_id = ? WHERE id = ?').run(ownerId, moveId);
      }
      db.prepare('INSERT INTO inventory_lines (inventory_id, item_id, fact_milli, book_milli, diff_milli, unit_micro, value_kop, move_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, r.item, r.fact, r.book, r.diff, r.unitMicro, r.value, moveId);
    }
    return { id, n: c.rows.length, changed: c.rows.filter(r => r.diff !== 0).length, short: c.short / 100, over: c.over / 100, net: (c.over - c.short) / 100 };
  });
}

/** Отмена документа целиком: сторно всех его движений. Остаток может уйти в минус. */
export function reverseInventory(db, { id, why }, { ownerId = null, now }) {
  const w = text(why, LIMITS.why, 'bad-reason');
  return transaction(db, () => {
    const inv = db.prepare('SELECT * FROM inventories WHERE id = ?').get(id);
    if (!inv) throw err('not-found');
    if (inv.reversed) throw err('not-reversible');
    const negative = [];
    for (const l of db.prepare('SELECT move_id FROM inventory_lines WHERE inventory_id = ? AND move_id IS NOT NULL').all(id)) {
      const m = db.prepare('SELECT * FROM stock_moves WHERE id = ? AND reversed_by IS NULL').get(l.move_id);
      if (!m) continue;
      reverseOne(db, m, { why: w, ownerId, now });
      if (balance(db, Number(m.item_id)) < 0) negative.push(Number(m.item_id));
    }
    db.prepare('UPDATE inventories SET reversed = 1 WHERE id = ?').run(id);
    return { negative };
  });
}

export function listInventories(db, { limit = 30, offset = 0 } = {}) {
  return db.prepare('SELECT i.*, o.login FROM inventories i LEFT JOIN owners o ON o.id = i.owner_id ORDER BY i.id DESC LIMIT ? OFFSET ?').all(limit, offset)
    .map(i => ({ id: Number(i.id), day: i.day, n: Number(i.lines_n), short: Number(i.short_kop) / 100, over: Number(i.over_kop) / 100, net: (Number(i.over_kop) - Number(i.short_kop)) / 100, reversed: !!i.reversed, at: Number(i.at), login: i.login ?? null }));
}
