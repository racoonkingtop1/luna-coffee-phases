// «Отчёты» (SPEC 14.8г-г, часть 6г4): маржа по позициям, расход и цены, расхождения инвентаризаций, CSV текущей вкладки.
// Только чтение: ничего не пишет и остатки не трогает. Берутся неотменённые документы по игровому дню. Деньги наружу — рубли, внутри — копейки.

import { gameDay } from '../game/day.js';
import { clockAt } from './params.js';
import { seasonAt } from './store.js';
import { REASONS, err, isDay, dayNum, today } from './stock.js';

export const REPORT = { week: 7, month: 30, maxDays: 366, top: 10, tabs: ['margin', 'usage', 'inv'] };

const dayStr = (n) => new Date(n * 86_400_000).toISOString().slice(0, 10);
const rub = (kop) => Math.round(kop) / 100;
const sizeName = (name, volume) => (volume == null ? name : `${name} ${volume} мл`);
const pct1 = (a, b) => (b > 0 ? Math.round(a / b * 1000) / 10 : null);

/**
 * Период отчёта. q: { period: week | month | season | custom, from, to }.
 * Возвращает { kind, from, to, days }. Неверный период — 'bad-period', нет текущего сезона — 'no-season'.
 */
export function resolvePeriod(db, now, q = {}) {
  const t = today(db, now), tn = dayNum(t), kind = q.period ?? 'week';
  let from, to = tn;
  if (kind === 'week') from = tn - (REPORT.week - 1);
  else if (kind === 'month') from = tn - (REPORT.month - 1);
  else if (kind === 'season') {
    const s = seasonAt(db, now);
    if (!s.season) throw err('no-season');
    from = Math.max(dayNum(gameDay(Number(s.season.starts_at), clockAt(db, Number(s.season.starts_at)))), tn - (REPORT.maxDays - 1));
  } else if (kind === 'custom') {
    if (!isDay(q.from) || !isDay(q.to)) throw err('bad-period');
    from = dayNum(q.from); to = dayNum(q.to);
    if (from > to || to > tn || to - from + 1 > REPORT.maxDays) throw err('bad-period');
  } else throw err('bad-period');
  return { kind, from: dayStr(from), to: dayStr(to), days: to - from + 1 };
}

/** Начало текущего сезона (игровой день) или null: нужен экрану, чтобы выключить пункт «Сезон». */
export function seasonFrom(db, now) {
  const s = seasonAt(db, now);
  return s.season ? gameDay(Number(s.season.starts_at), clockAt(db, Number(s.season.starts_at))) : null;
}

// ── Маржа ──

export function margin(db, p) {
  const lines = db.prepare(`SELECT l.size_id, l.name, l.volume, l.portions, l.price_kop, l.cost_kop, l.missing,
      COALESCE((SELECT SUM(m.plus_kop * m.count) FROM shift_line_mods m WHERE m.line_id = l.id), 0) AS plus
    FROM shift_lines l JOIN shifts s ON s.id = l.shift_id WHERE s.reversed = 0 AND s.day BETWEEN ? AND ? ORDER BY l.id`).all(p.from, p.to);
  const by = new Map(), missing = new Set();
  let noCostLines = 0;
  for (const l of lines) {
    const key = Number(l.size_id), rev = Number(l.portions) * Number(l.price_kop) + Number(l.plus);
    const r = by.get(key) ?? { size: key, name: '', portions: 0, revenue: 0, costed: 0, cost: 0, lines: 0, noCost: 0 };
    r.name = sizeName(l.name, l.volume == null ? null : Number(l.volume));   // последний снимок названия
    r.portions += Number(l.portions); r.revenue += rev; r.lines++;
    if (l.cost_kop == null) { r.noCost++; noCostLines++; for (const n of String(l.missing ?? '').split(' | ')) if (n) missing.add(n); } else { r.costed += rev; r.cost += Number(l.cost_kop); }
    by.set(key, r);
  }
  const rows = [...by.values()].map(r => ({
    size: r.size, name: r.name, portions: r.portions, revenue: rub(r.revenue),
    cost: r.lines > r.noCost ? rub(r.cost) : null, margin: r.lines > r.noCost ? rub(r.costed - r.cost) : null,
    share: r.lines > r.noCost ? pct1(r.cost, r.costed) : null, partial: r.noCost > 0 && r.noCost < r.lines,
    _m: r.lines > r.noCost ? r.costed - r.cost : -Infinity,
  })).sort((a, b) => b._m - a._m || a.name.localeCompare(b.name, 'ru')).map(({ _m, ...r }) => r);
  const sum = (f) => [...by.values()].reduce((s, r) => s + f(r), 0);
  const costed = sum(r => r.costed), cost = sum(r => r.cost), revenue = sum(r => r.revenue);
  const sh = db.prepare('SELECT COUNT(*) AS n FROM shifts WHERE reversed = 0 AND day BETWEEN ? AND ?').get(p.from, p.to);
  const f = db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(list_kop - fact_kop), 0) AS d FROM shifts WHERE reversed = 0 AND fact_kop IS NOT NULL AND day BETWEEN ? AND ?').get(p.from, p.to);
  const w = db.prepare("SELECT COUNT(DISTINCT reward_id) AS n, COALESCE(SUM(total_cost_kop), 0) AS c FROM reward_usage WHERE state = 'written' AND day BETWEEN ? AND ?").get(p.from, p.to);
  const k = db.prepare("SELECT COUNT(DISTINCT reward_id) AS n FROM reward_usage WHERE state = 'skipped' AND day BETWEEN ? AND ?").get(p.from, p.to);
  return {
    shifts: Number(sh.n), rows, missing: [...missing].sort((a, b) => a.localeCompare(b, 'ru')), noCostLines,
    total: { portions: sum(r => r.portions), revenue: rub(revenue), cost: rub(cost), margin: rub(costed - cost), share: pct1(cost, costed) },
    fact: Number(f.n) ? { shifts: Number(f.n), diff: rub(Number(f.d)) } : null,
    loyalty: { count: Number(w.n), total: rub(Number(w.c)), avg: Number(w.n) ? rub(Number(w.c) / Number(w.n)) : null, share: pct1(Number(w.c), revenue), skipped: Number(k.n) },
  };
}

// ── Расход, списания, цены ──

export function usage(db, p) {
  const items = db.prepare(`SELECT m.item_id, i.name, i.unit, SUM(-m.qty_milli) AS q, SUM(m.cost_kop) AS c, SUM(CASE WHEN m.unit_micro = 0 THEN 1 ELSE 0 END) AS np
    FROM stock_moves m JOIN stock_items i ON i.id = m.item_id
    WHERE m.kind IN ('sale', 'usage', 'prod', 'writeoff') AND m.reversed_by IS NULL AND m.day BETWEEN ? AND ?
    GROUP BY m.item_id ORDER BY c DESC, i.name`).all(p.from, p.to);
  const totalKop = items.reduce((s, r) => s + Number(r.c), 0);
  const rows = items.map(r => ({ item: Number(r.item_id), name: r.name, unit: r.unit, qty: Number(r.q) / 1000, cost: rub(Number(r.c)), share: pct1(Number(r.c), totalKop), noPrice: Number(r.np) > 0 }));
  const wo = db.prepare(`SELECT reason, COUNT(*) AS n, SUM(cost_kop) AS c FROM stock_moves WHERE kind = 'writeoff' AND reversed_by IS NULL AND day BETWEEN ? AND ? GROUP BY reason`).all(p.from, p.to);
  const writeoffs = REASONS.map(key => {
    const r = wo.find(x => x.reason === key);
    return r ? { reason: key, count: Number(r.n), total: rub(Number(r.c)) } : null;
  }).filter(Boolean);
  const other = db.prepare(`SELECT comment FROM stock_moves WHERE kind = 'writeoff' AND reason = 'other' AND reversed_by IS NULL AND comment IS NOT NULL AND day BETWEEN ? AND ? ORDER BY id DESC LIMIT 3`).all(p.from, p.to).map(r => r.comment);
  // Динамика закупочных цен: цена упаковки по первой и последней поставке периода (из движения прихода, не из средней цены).
  const rec = db.prepare(`SELECT m.item_id, i.name, i.pack_milli, m.unit_micro, m.flag FROM stock_moves m JOIN stock_items i ON i.id = m.item_id
    WHERE m.kind = 'receipt' AND m.reversed_by IS NULL AND m.day BETWEEN ? AND ? ORDER BY m.item_id, m.day, m.id`).all(p.from, p.to);
  const groups = new Map();
  for (const r of rec) { const g = groups.get(Number(r.item_id)) ?? { item: Number(r.item_id), name: r.name, pack: Number(r.pack_milli), list: [], jump: false }; g.list.push(Number(r.unit_micro)); if (r.flag === 'price-jump') g.jump = true; groups.set(g.item, g); }
  const packRub = (g, micro) => Math.round(micro * g.pack / 1e9) / 100;
  const prices = [...groups.values()].map(g => {
    const priced = g.list.filter(u => u > 0), first = priced[0], last = priced[priced.length - 1];
    return {
      item: g.item, name: g.name, deliveries: g.list.length, noPrice: priced.length === 0, jump: g.jump,
      first: first == null ? null : packRub(g, first), last: last == null ? null : packRub(g, last),
      change: priced.length > 1 ? Math.round((last / first - 1) * 1000) / 10 : null,
    };
  }).sort((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0) || a.name.localeCompare(b.name, 'ru'));
  const sales = db.prepare('SELECT COUNT(*) AS n FROM shifts WHERE reversed = 0 AND day BETWEEN ? AND ?').get(p.from, p.to);
  return { shifts: Number(sales.n), rows, total: rub(totalKop), writeoffs, writeoffTotal: rub(wo.reduce((s, r) => s + Number(r.c), 0)), otherComments: other, prices };
}

// ── Расхождения ──

export function discrepancies(db, p) {
  const docs = db.prepare('SELECT id, day, lines_n, short_kop, over_kop FROM inventories WHERE reversed = 0 AND day BETWEEN ? AND ? ORDER BY day, id').all(p.from, p.to)
    .map(r => ({ id: Number(r.id), day: r.day, lines: Number(r.lines_n), short: rub(Number(r.short_kop)), over: rub(Number(r.over_kop)), net: rub(Number(r.over_kop) - Number(r.short_kop)) }));
  const top = db.prepare(`SELECT l.item_id, i.name, COUNT(*) AS n, SUM(-l.value_kop) AS s FROM inventory_lines l JOIN inventories v ON v.id = l.inventory_id JOIN stock_items i ON i.id = l.item_id
    WHERE v.reversed = 0 AND v.day BETWEEN ? AND ? AND l.value_kop < 0 GROUP BY l.item_id ORDER BY s DESC, i.name LIMIT ?`).all(p.from, p.to, REPORT.top)
    .map(r => ({ item: Number(r.item_id), name: r.name, count: Number(r.n), short: rub(Number(r.s)) }));
  const sum = (k) => docs.reduce((s, d) => s + Math.round(d[k] * 100), 0) / 100;
  return { docs, top, total: { short: sum('short'), over: sum('over'), net: sum('net') } };
}

/** Отчёт одной вкладки. tab: margin | usage | inv. */
export function report(db, tab, p) {
  if (tab === 'margin') return margin(db, p);
  if (tab === 'usage') return usage(db, p);
  if (tab === 'inv') return discrepancies(db, p);
  throw err('bad-tab');
}

// ── CSV ──

const BOM = '﻿';
/** Текстовая ячейка: опасное начало (= + - @, табуляция, возврат) гасится апострофом, затем кавычки по правилам CSV. */
export function csvText(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
const csvMoney = (n) => (n == null ? '' : n.toFixed(2).replace('.', ','));
const csvNum = (n, d = 3) => (n == null ? '' : String(Number(n.toFixed(d))).replace('.', ','));
const csvPct = (n) => (n == null ? '' : n.toFixed(1).replace('.', ','));

/** Выгрузка вкладки: { name, text, rows }. Пустая вкладка — 'no-data'. Ников и данных игроков нет. */
export function csv(db, tab, p) {
  const out = [];
  if (tab === 'margin') {
    const d = margin(db, p);
    if (!d.rows.length) throw err('no-data');
    out.push(['Позиция', 'Порций', 'Выручка по прейскуранту, ₽', 'Себестоимость, ₽', 'Маржа, ₽', 'Доля себестоимости, %']);
    for (const r of d.rows) out.push([csvText(r.name), r.portions, csvMoney(r.revenue), csvMoney(r.cost), csvMoney(r.margin), csvPct(r.share)]);
    out.push(['Итого', d.total.portions, csvMoney(d.total.revenue), csvMoney(d.total.cost), csvMoney(d.total.margin), csvPct(d.total.share)]);
  } else if (tab === 'usage') {
    const d = usage(db, p);
    if (!d.rows.length) throw err('no-data');
    out.push(['Позиция', 'Единица', 'Израсходовано', 'Стоимость, ₽', 'Доля, %']);
    for (const r of d.rows) out.push([csvText(r.name), r.unit, csvNum(r.qty), csvMoney(r.cost), csvPct(r.share)]);
    out.push(['Итого', '', '', csvMoney(d.total), '']);
  } else if (tab === 'inv') {
    const rows = db.prepare(`SELECT v.day, i.name, i.unit, l.book_milli, l.fact_milli, l.diff_milli, l.value_kop FROM inventory_lines l JOIN inventories v ON v.id = l.inventory_id JOIN stock_items i ON i.id = l.item_id
      WHERE v.reversed = 0 AND v.day BETWEEN ? AND ? ORDER BY v.day, v.id, i.name`).all(p.from, p.to);
    if (!rows.length) throw err('no-data');
    out.push(['Дата', 'Позиция', 'Единица', 'Учёт', 'Факт', 'Разница', 'Сумма, ₽']);
    for (const r of rows) out.push([r.day, csvText(r.name), r.unit, csvNum(Number(r.book_milli) / 1000), csvNum(Number(r.fact_milli) / 1000), csvNum(Number(r.diff_milli) / 1000), csvMoney(rub(Number(r.value_kop)))]);
  } else throw err('bad-tab');
  return { name: `luna-${tab}-${p.from}-${p.to}.csv`, text: BOM + out.map(r => r.join(';')).join('\r\n') + '\r\n', rows: out.length - 1 };
}
