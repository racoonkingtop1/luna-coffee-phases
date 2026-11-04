// «Закупка» (SPEC 14.8г-г, часть 6г3): что и сколько заказать по формуле 13.4, «Заказано», параметры расчёта.
// Одна функция plan даёт числа для экрана, копирования, печати и «Требует внимания». Количества — в единицах позиции, деньги — копейки.

import { transaction } from './tx.js';
import { getSetting, setSetting } from './params.js';
import { milli } from './num.js';
import { err, checkKey, liveItem, listItems, listSuppliers } from './stock.js';

export const PURCHASE = { cover: 7, delivery: 1, coverMax: 60, deliveryMax: 30, orderedMax: 1_000_000 };

const intSetting = (db, key, def, min, max) => { const v = Number(getSetting(db, key, String(def))); return Number.isInteger(v) && v >= min && v <= max ? v : def; };
export const purchaseParams = (db) => ({
  cover: intSetting(db, 'cover_days', PURCHASE.cover, 1, PURCHASE.coverMax),
  delivery: intSetting(db, 'delivery_days', PURCHASE.delivery, 0, PURCHASE.deliveryMax),
});

/** Параметры расчёта: срок покрытия 1–60 дней, доставка 0–30. Возвращает { before, after }. */
export function setPurchaseParams(db, b) {
  const before = purchaseParams(db);
  if (!Number.isInteger(b?.cover) || b.cover < 1 || b.cover > PURCHASE.coverMax) throw err('bad-range');
  if (!Number.isInteger(b?.delivery) || b.delivery < 0 || b.delivery > PURCHASE.deliveryMax) throw err('bad-range');
  setSetting(db, 'cover_days', b.cover);
  setSetting(db, 'delivery_days', b.delivery);
  return { before, after: { cover: b.cover, delivery: b.delivery } };
}

const byName = (a, b) => a.localeCompare(b, 'ru');

/** Расчёт одной позиции: расход в день, цель, сколько нужно и упаковок. null — в список не попадает. */
export function needOf(i, horizon) {
  const perDay = i.perDay ?? (i.weekNorm ? i.weekNorm / 7 : 0);
  const forecast = perDay * horizon, target = Math.max(i.min, forecast);
  const need = target - i.qty - i.ordered;
  if (!(need > 1e-9)) return null;
  const raw = Math.ceil(need / i.pack - 1e-9), packs = Math.max(raw, i.minOrder);
  return { perDay, forecast, target, need, packs, raised: packs > raw, reason: i.min >= forecast ? 'min' : 'forecast' };
}

/** Список закупки: строки по поставщикам и названиям, позиции без прогноза, итог и «не хватает цен». */
export function plan(db, now) {
  const params = purchaseParams(db), horizon = params.cover + params.delivery;
  const sup = new Map(listSuppliers(db).map(s => [s.id, s.name]));
  const items = listItems(db, now);
  const lines = [], noForecast = [];
  for (const i of items) {
    const n = needOf(i, horizon);
    if (!n) { if (i.source === 'few' && !i.min) noForecast.push(i.name); continue; }
    const sum = i.packPrice > 0 ? Math.round(n.packs * i.packPrice * 100) : null;
    lines.push({
      item: i.id, name: i.name, category: i.category, supplierId: i.supplierId, supplier: i.supplierId == null ? null : sup.get(i.supplierId) ?? null, unit: i.unit,
      pack: i.pack, minOrder: i.minOrder, qty: i.qty, min: i.min, ordered: i.ordered, source: i.source, perDay: n.perDay, forecast: n.forecast, target: n.target,
      need: n.need, packs: n.packs, raised: n.raised, reason: n.reason, packPrice: i.packPrice, sum: sum == null ? null : sum / 100,
    });
  }
  lines.sort((a, b) => (a.supplier === null) - (b.supplier === null) || byName(a.supplier ?? '', b.supplier ?? '') || byName(a.name, b.name));
  noForecast.sort(byName);
  return {
    ...params, horizon, items: items.length, lines, noForecast,
    missing: lines.filter(l => l.sum === null).map(l => l.name),
    total: lines.reduce((s, l) => s + (l.sum === null ? 0 : Math.round(l.sum * 100)), 0) / 100,
  };
}

/** «Заказано» вручную: число в единицах позиции, 0 сбрасывает. Возвращает { name, before, after }. */
export function setOrdered(db, { item, qty }) {
  const row = liveItem(db, item);
  const q = milli(qty, { min: 0, max: PURCHASE.orderedMax * 1000, code: 'bad-qty' });
  db.prepare('UPDATE stock_items SET ordered_milli = ? WHERE id = ?').run(q, row.id);
  return { name: row.name, before: Number(row.ordered_milli) / 1000, after: q / 1000 };
}

/**
 * «Отметить заказанным»: b.lines [{ item, packs }] — то, что показано. Если список с момента показа изменился, ошибка 'changed'.
 * К «Заказано» прибавляется упаковки × объём; повтор по ключу ничего не прибавляет.
 */
export function markOrdered(db, b, { now }) {
  checkKey(b.key);
  if (!Array.isArray(b.lines) || b.lines.length < 1 || b.lines.length > 500) throw err('no-lines');
  return transaction(db, () => {
    if (b.key && db.prepare('SELECT 1 FROM purchase_marks WHERE key = ?').get(b.key)) return { repeat: true, count: 0, total: 0 };
    const cur = new Map(plan(db, now).lines.map(l => [l.item, l]));
    const seen = new Set();
    for (const l of b.lines) {
      if (l === null || typeof l !== 'object' || !Number.isInteger(l.item) || !Number.isInteger(l.packs) || l.packs < 1) throw err('bad-qty');
      if (seen.has(l.item)) throw err('dup-item');
      seen.add(l.item);
      if (cur.get(l.item)?.packs !== l.packs) throw err('changed');
    }
    let total = 0;
    for (const l of b.lines) {
      const line = cur.get(l.item);
      db.prepare('UPDATE stock_items SET ordered_milli = ordered_milli + ? WHERE id = ?').run(Math.round(line.packs * line.pack * 1000), l.item);
      if (line.sum !== null) total += Math.round(line.sum * 100);
    }
    if (b.key) db.prepare('INSERT INTO purchase_marks (key, at) VALUES (?, ?)').run(b.key, now);
    return { count: b.lines.length, total: total / 100 };
  });
}
