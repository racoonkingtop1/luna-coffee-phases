// «Импорт продаж» из кассы (SPEC 14.8г-ж, часть 6ж): файл CSV превращается в обычные смены (6г2), по одной на день.
// Формат файла не зашит: столбцы подбираются по заголовкам или указываются вручную и запоминаются.
// Разбор — чистая функция parseSales (проверяется тестом); файл и его строки в базе не хранятся, только отпечаток.
import { createHash } from 'node:crypto';
import { transaction } from './tx.js';
import { writeShift, shiftBrief } from './shifts.js';
import { shiftMenu } from './recipes.js';
import { err, today, isDay, dayNum } from './stock.js';
import { getSetting, setSetting } from './params.js';

export const IMPORT = { maxChars: 5_000_000, maxRows: 20_000, maxDays: 31, commentMax: 120, nameMax: 60, keyMax: 53 };

export const normName = (s) => String(s ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
export const nameKey = (s) => normName(s).toLowerCase().replace(/ё/g, 'е');
const sizeLabel = (name, volume) => (volume == null ? name : `${name} ${volume} мл`);

// ── Разбор CSV ───────────────────────────────────────────────────────

/** Разделитель: «;», запятая или табуляция; берётся тот, что даёт одинаковое число полей в первых строках. */
function delimiterOf(text) {
  const lines = text.split(/\r\n|\n|\r/).filter(l => l.trim() !== '').slice(0, 6);
  const count = (line, d) => { let n = 0, q = false; for (const c of line) { if (c === '"') q = !q; else if (!q && c === d) n++; } return n; };
  let best = null, bestN = 0, bestStable = false;
  for (const d of [';', '\t', ',']) {
    const ns = lines.map(l => count(l, d)), n = ns[0] ?? 0;
    const stable = n > 0 && ns.every(x => x === n);
    if (n > 0 && ((stable && !bestStable) || (stable === bestStable && n > bestN))) { best = d; bestN = n; bestStable = stable; }
  }
  return best;
}

function splitRows(text, d) {
  const rows = [];
  let row = [], cell = '', q = false;
  const push = () => { row.push(cell); cell = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = []; if (rows.length > IMPORT.maxRows + 1) throw err('too-many-rows'); };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === d) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; push(); }
    else cell += c;
  }
  if (cell !== '' || row.length) push();
  return rows;
}

const GUESS = {
  name: /^(название|наименование|товар|позиция|блюдо|номенклатура|продукт|name|item)/,
  qty: /^(кол-?во|количество|шт|qty|quantity|count)/,
  date: /^(дата|date|время|день)/,
  sum: /^(сумма|выручка|итого|стоимость|sum|amount|total)/,
};
const FIELDS = ['name', 'qty', 'date', 'sum'];

/** Столбцы: сначала запомненные имена, затем по заголовкам. Возвращает индексы или null. */
function guessColumns(headers, saved) {
  const out = {}, used = new Set();
  for (const f of FIELDS) {
    let i = saved && saved[f] ? headers.indexOf(saved[f]) : -1;
    if (i < 0 || used.has(i)) i = headers.findIndex((h, k) => !used.has(k) && GUESS[f].test(h.toLowerCase()));
    out[f] = i < 0 ? null : i;
    if (i >= 0) used.add(i);
  }
  return out;
}

function parseDay(v) {
  const s = String(v ?? '');
  let y, m, d, a;
  if ((a = /(\d{4})-(\d{2})-(\d{2})/.exec(s))) [y, m, d] = [a[1], a[2], a[3]];
  else if ((a = /(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(s))) [d, m, y] = [a[1].padStart(2, '0'), a[2].padStart(2, '0'), a[3]];
  else return null;
  const iso = `${y}-${m}-${d}`;
  const t = new Date(iso + 'T00:00:00Z');
  return Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** Целое количество: «3», «3,0», «-1». Дробное или не число — ошибка строки. */
function parseQty(v) {
  const s = String(v ?? '').replace(/[\s ]/g, '').replace(',', '.');
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return { err: 'bad-qty' };
  const n = Number(s);
  if (Math.abs(n - Math.round(n)) > 1e-9) return { err: 'frac-qty' };
  return { n: Math.round(n) };
}

/** Деньги в копейках: «1 234,50», «99», «150 ₽». Пустая ячейка — 0, мусор — null. */
function parseMoney(v) {
  const s = String(v ?? '').replace(/[\s ]/g, '').replace(/(₽|руб\.?|р\.?)$/i, '').replace(',', '.');
  if (s === '') return 0;
  if (!/^[+-]?\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/**
 * Разбор файла. columns — индексы столбцов { name, qty, date, sum } (null — не используется) или null, тогда подбор.
 * Возвращает { delimiter, headers, columns, ready, rows, hasDate, hasSum, days: [{ day, rows }], byDay: Map(day → Map(ключ → группа)), errors }.
 * Ошибки: bad-file, too-big, too-many-rows, too-many-days, no-columns (если столбцы указаны неверно).
 */
export function parseSales(text, columns = null, saved = null) {
  if (typeof text !== 'string' || !text.trim()) throw err('bad-file');
  if (text.length > IMPORT.maxChars) throw err('too-big');
  const src = text.replace(/^﻿/, '');
  const d = delimiterOf(src);
  if (!d) throw err('bad-file');
  const rows = splitRows(src, d);
  if (rows.length < 2) throw err('bad-file');
  const headers = rows[0].map(normName);
  let cols;
  if (columns) {
    cols = {};
    for (const f of FIELDS) {
      const v = columns[f];
      if (v === null || v === undefined) cols[f] = null;
      else if (Number.isInteger(v) && v >= 0 && v < headers.length) cols[f] = v;
      else throw err('no-columns');
    }
    if (new Set(FIELDS.map(f => cols[f]).filter(x => x !== null)).size !== FIELDS.filter(f => cols[f] !== null).length) throw err('no-columns');
  } else cols = guessColumns(headers, saved);
  const base = { delimiter: d, headers, columns: cols, rows: rows.length - 1, hasDate: cols.date !== null, hasSum: cols.sum !== null };
  if (cols.name === null || cols.qty === null) return { ...base, ready: false, days: [], byDay: new Map(), errors: { count: 0, samples: [] } };

  const errors = { count: 0, samples: [] };
  const bad = (line, reason) => { errors.count++; if (errors.samples.length < 20) errors.samples.push({ line, reason }); };
  const byDay = new Map(), dayRows = new Map();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i], line = i + 1;
    const name = normName(r[cols.name]);
    if (!name) { bad(line, 'empty-name'); continue; }
    const q = parseQty(r[cols.qty]);
    if (q.err) { bad(line, q.err); continue; }
    let day = '';
    if (cols.date !== null) { day = parseDay(r[cols.date]); if (!day) { bad(line, 'bad-date'); continue; } }
    let kop = 0;
    if (cols.sum !== null) { const m = parseMoney(r[cols.sum]); if (m === null) { bad(line, 'bad-sum'); continue; } kop = m; }
    if (q.n === 0) continue;
    if (!byDay.has(day)) { byDay.set(day, new Map()); if (byDay.size > IMPORT.maxDays) throw err('too-many-days'); }
    dayRows.set(day, (dayRows.get(day) ?? 0) + 1);
    const g = byDay.get(day), k = nameKey(name), cur = g.get(k);
    if (cur) { cur.qty += q.n; cur.kop += kop; cur.rows++; } else g.set(k, { name, qty: q.n, kop, rows: 1 });
  }
  const days = cols.date === null ? [] : [...dayRows].map(([day, n]) => ({ day, rows: n })).sort((a, b) => (a.day < b.day ? -1 : 1));
  return { ...base, ready: true, days, byDay, errors };
}

// ── Названия в кассе и сопоставление ─────────────────────────────────

/** Размеры меню, пригодные для продажи (есть цена и техкарта), и поиск по названию «Позиция размер». */
function menuIndex(db) {
  const sizes = new Map(), byKey = new Map();
  for (const m of shiftMenu(db)) {
    for (const s of m.sizes) {
      if (!s.hasRecipe) continue;
      sizes.set(s.id, sizeLabel(m.name, s.volume));
      const keys = s.volume == null ? [m.name] : [`${m.name} ${s.volume}`, `${m.name} ${s.volume} мл`];
      for (const k of keys) if (!byKey.has(nameKey(k))) byKey.set(nameKey(k), s.id);
    }
  }
  return { sizes, byKey };
}

/** Автосопоставление: сначала «Названия в кассе», затем название меню. Возвращает { size, label, source } или null. */
function matcher(db) {
  const idx = menuIndex(db);
  const saved = new Map(db.prepare('SELECT name_key, size_id FROM pos_names').all().map(r => [r.name_key, Number(r.size_id)]));
  return {
    idx,
    match(key) {
      const a = saved.get(key);
      if (a !== undefined && idx.sizes.has(a)) return { size: a, label: idx.sizes.get(a), source: 'saved' };
      const b = idx.byKey.get(key);
      return b !== undefined ? { size: b, label: idx.sizes.get(b), source: 'menu' } : null;
    },
  };
}

const loadPrefs = (db) => { try { const v = JSON.parse(getSetting(db, 'import_columns', '{}')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };

export function listCashNames(db) {
  const { sizes } = menuIndex(db);
  return db.prepare('SELECT * FROM pos_names ORDER BY name_key').all().map(r => ({ id: Number(r.id), name: r.name, size: Number(r.size_id), label: sizes.get(Number(r.size_id)) ?? null, ok: sizes.has(Number(r.size_id)) }));
}

/** Добавить или изменить название кассы (одно название — один размер). Возвращает { id, name, before, after }. */
export function saveCashName(db, { name, size }, now) {
  const n = normName(name);
  if (!n || n.length > IMPORT.nameMax) throw err('bad-name');
  const { sizes } = menuIndex(db);
  if (!Number.isInteger(size) || !sizes.has(size)) throw err('bad-size');
  const k = nameKey(n), prev = db.prepare('SELECT * FROM pos_names WHERE name_key = ?').get(k);
  if (prev) db.prepare('UPDATE pos_names SET name = ?, size_id = ?, at = ? WHERE id = ?').run(n, size, now, prev.id);
  const id = prev ? Number(prev.id) : Number(db.prepare('INSERT INTO pos_names (name_key, name, size_id, at) VALUES (?, ?, ?, ?)').run(k, n, size, now).lastInsertRowid);
  return { id, name: n, before: prev ? (sizes.get(Number(prev.size_id)) ?? 'позиция недоступна') : null, after: sizes.get(size) };
}

export function deleteCashName(db, id) {
  const r = db.prepare('SELECT * FROM pos_names WHERE id = ?').get(id);
  if (!r) throw err('not-found');
  db.prepare('DELETE FROM pos_names WHERE id = ?').run(id);
  return { name: r.name };
}

// ── Предпросмотр и импорт ────────────────────────────────────────────

const hashOf = (text) => createHash('sha256').update(text).digest('hex');
const dupOf = (db, hash, day) => {
  const r = db.prepare('SELECT id, number FROM shifts WHERE file_hash = ? AND day = ? AND reversed = 0 ORDER BY id LIMIT 1').get(hash, day);
  return r ? { id: Number(r.id), number: Number(r.number) } : null;
};
const existingOf = (db, day) => Number(db.prepare('SELECT COUNT(*) AS n FROM shifts WHERE day = ? AND reversed = 0').get(day).n);

/**
 * Предпросмотр: разбор без записи. b: { text, columns?, day? } (day — для файла без столбца даты, по умолчанию вчера).
 * Возвращает { ready, delimiter, headers, columns, rows, hasDate, hasSum, days, names, errors, hash, today }.
 */
export function previewSales(db, b, now) {
  const p = parseSales(b.text, b.columns ?? null, loadPrefs(db));
  const t = today(db, now), hash = hashOf(b.text);
  const out = { ready: p.ready, delimiter: p.delimiter, headers: p.headers, columns: p.columns, rows: p.rows, hasDate: p.hasDate, hasSum: p.hasSum, errors: p.errors, hash, today: t, days: [], names: [] };
  if (!p.ready) return out;
  const yesterday = new Date((dayNum(t) - 1) * 86_400_000).toISOString().slice(0, 10);
  const list = p.hasDate ? p.days : [{ day: isDay(b.day) ? b.day : yesterday, rows: p.rows }];
  out.days = list.map(x => ({ ...x, future: dayNum(x.day) > dayNum(t), dup: dupOf(db, hash, x.day), existing: existingOf(db, x.day) }));
  const m = matcher(db), all = new Map();
  // у названия: общее число порций и по дням (ключ дня; без столбца даты один день — выбранный)
  for (const [day, g] of p.byDay) for (const [k, v] of g) {
    const c = all.get(k) ?? all.set(k, { key: k, name: v.name, qty: 0, rows: 0, byDay: {} }).get(k);
    c.qty += v.qty; c.rows += v.rows; c.byDay[p.hasDate ? day : list[0].day] = v.qty;
  }
  out.names = [...all.values()].sort((a, b2) => b2.qty - a.qty).map(v => { const x = m.match(v.key); return { ...v, size: x ? x.size : null, label: x ? x.label : null, source: x ? x.source : null }; });
  return out;
}

/**
 * Импорт. b: { text, columns, days: ['ГГГГ-ММ-ДД'], map: [{ key, size | null, remember }], file, comment, key, force }.
 * Все смены пишутся одной транзакцией. Возвращает { shifts: [...], portions, skipped, repeat? }.
 */
export function importSales(db, b, { ownerId = null, now }) {
  if (b.key !== undefined && b.key !== null && !(typeof b.key === 'string' && /^[A-Za-z0-9-]{8,53}$/.test(b.key))) throw err('bad-key');
  const p = parseSales(b.text, b.columns ?? null, loadPrefs(db));
  if (!p.ready) throw Object.assign(err('no-columns'), { headers: p.headers, columns: p.columns });
  const t = today(db, now), hash = hashOf(b.text);
  if (!Array.isArray(b.days) || !b.days.length) throw err('bad-day');
  const days = [...new Set(b.days)].sort();
  if (days.length > IMPORT.maxDays || !days.every(isDay)) throw err('bad-day');
  if (p.hasDate) { const have = new Set(p.days.map(x => x.day)); if (!days.every(d => have.has(d))) throw err('bad-day'); }
  else if (days.length !== 1) throw err('bad-day');
  if (!days.every(d => dayNum(d) <= dayNum(t))) throw err('future-date');
  const file = normName(b.file).slice(0, 80);
  const comment = (normName(b.comment) || (file ? `Импорт: ${file}` : 'Импорт из кассы')).slice(0, IMPORT.commentMax);

  const m = matcher(db), override = new Map();
  for (const e of Array.isArray(b.map) ? b.map : []) {
    if (!e || typeof e.key !== 'string') throw err('bad-line');
    if (e.size !== null && e.size !== undefined && !(Number.isInteger(e.size) && m.idx.sizes.has(e.size))) throw err('bad-size');
    override.set(e.key, e.size ?? null);
  }
  const sizeOf = (k) => (override.has(k) ? override.get(k) : (m.match(k)?.size ?? null));

  return transaction(db, () => {
    if (b.key) {
      const rows = db.prepare('SELECT * FROM shifts WHERE key LIKE ? ORDER BY day, id').all(b.key + '|%');
      if (rows.length) return { repeat: true, shifts: rows.map(r => shiftBrief(db, r)), portions: 0, skipped: [] };
    }
    if (!b.force) {
      const dups = days.map(d => ({ day: d, ...dupOf(db, hash, d) })).filter(x => x.number);
      if (dups.length) throw Object.assign(err('dup-file'), { dups });
    }
    const shifts = [], skipped = new Map();
    let portions = 0;
    for (const day of days) {
      const g = p.byDay.get(p.hasDate ? day : '') ?? new Map();
      const bySize = new Map();
      let kop = 0;
      for (const [k, v] of g) {
        const size = sizeOf(k);
        if (size === null) { const s = skipped.get(k) ?? { name: v.name, qty: 0, reason: 'unmapped' }; s.qty += v.qty; skipped.set(k, s); continue; }
        if (v.qty <= 0) { const s = skipped.get(k) ?? { name: v.name, qty: 0, reason: 'net-zero' }; s.qty += v.qty; skipped.set(k, s); continue; }
        bySize.set(size, (bySize.get(size) ?? 0) + v.qty);
        kop += v.kop;
      }
      if (!bySize.size) continue;
      const r = writeShift(db, {
        date: day, comment, revenue: p.hasSum && kop > 0 ? kop / 100 : null,
        lines: [...bySize].map(([size, qty]) => ({ size, qty })), key: b.key ? `${b.key}|${day}` : undefined, source: 'import', fileHash: hash,
      }, { ownerId, now });
      portions += r.portions;
      shifts.push(r);
    }
    if (!shifts.length) throw err('no-rows');
    for (const e of Array.isArray(b.map) ? b.map : []) {
      if (e.remember && Number.isInteger(e.size)) { const g0 = [...p.byDay.values()].map(x => x.get(e.key)).find(Boolean); if (g0) saveCashName(db, { name: g0.name, size: e.size }, now); }
    }
    const prefs = {};
    for (const f of FIELDS) if (p.columns[f] !== null) prefs[f] = p.headers[p.columns[f]];
    setSetting(db, 'import_columns', JSON.stringify(prefs));
    return { shifts, portions, skipped: [...skipped.values()] };
  });
}
