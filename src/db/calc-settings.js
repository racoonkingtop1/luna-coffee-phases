// «Настройки» (SPEC 14.8г-д, часть 6д1): четыре параметра расчёта и подписи категорий склада.
// Параметры лежат в settings и читаются прежними местами (shareSettings, purchaseParams); здесь только общая запись с проверкой.

import { getSetting, setSetting } from './params.js';
import { shareSettings } from './recipes.js';
import { purchaseParams, PURCHASE } from './purchase.js';
import { transaction } from './tx.js';

const err = (code) => new Error(code);

/** Встроенные категории склада: ключ не меняется, подпись можно переименовать. */
export const CATEGORY_KEYS = ['liquid', 'food', 'household', 'other'];
export const CATEGORY_DEFAULT = { liquid: 'Жидкости', food: 'Еда', household: 'Бытовое', other: 'Прочее' };
export const CATEGORY_NAME_MAX = 30;

export const calcSettings = (db) => {
  const s = shareSettings(db), p = purchaseParams(db);
  return { target: s.target, crit: s.crit, cover: p.cover, delivery: p.delivery };
};

const inRange = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/** Сохраняет четыре параметра разом. Возвращает { before, after }; при ошибке ничего не пишет. */
export function setCalcSettings(db, b) {
  if (!inRange(b?.target, 1, 100) || !inRange(b?.crit, 1, 100) || !inRange(b?.cover, 1, PURCHASE.coverMax) || !inRange(b?.delivery, 0, PURCHASE.deliveryMax)) throw err('bad-value');
  if (b.crit <= b.target) throw err('bad-share');
  const before = calcSettings(db);
  return transaction(db, () => {
    setSetting(db, 'target_share', b.target);
    setSetting(db, 'crit_share', b.crit);
    setSetting(db, 'cover_days', b.cover);
    setSetting(db, 'delivery_days', b.delivery);
    return { before, after: { target: b.target, crit: b.crit, cover: b.cover, delivery: b.delivery } };
  });
}

/** Подписи категорий: сохранённые, иначе встроенные. Испорченная запись не ломает экраны. */
export function categoryNames(db) {
  let saved = {};
  try { const v = JSON.parse(getSetting(db, 'cat_names', '{}')); if (v && typeof v === 'object' && !Array.isArray(v)) saved = v; } catch { /* берём встроенные */ }
  const out = {};
  for (const k of CATEGORY_KEYS) out[k] = typeof saved[k] === 'string' && saved[k].trim() ? saved[k] : CATEGORY_DEFAULT[k];
  return out;
}

/** Список для экрана «Справочники»: ключ, подпись и число позиций (архивные не считаются). */
export function categoryList(db) {
  const names = categoryNames(db);
  const counts = new Map(db.prepare('SELECT category, COUNT(*) n FROM stock_items WHERE archived = 0 GROUP BY category').all().map(r => [r.category, Number(r.n)]));
  return CATEGORY_KEYS.map(key => ({ key, name: names[key], count: counts.get(key) ?? 0 }));
}

/** Переименование: `names` — { ключ: подпись } для любых из четырёх категорий. Названия 1–30 знаков, разные без учёта регистра. */
export function renameCategories(db, names) {
  if (!names || typeof names !== 'object' || Array.isArray(names)) throw err('bad-name');
  const before = categoryNames(db), next = { ...before };
  for (const [k, v] of Object.entries(names)) {
    if (!CATEGORY_KEYS.includes(k)) throw err('bad-category');
    const name = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
    if (!name || [...name].length > CATEGORY_NAME_MAX) throw err('bad-name');
    next[k] = name;
  }
  const keys = Object.values(next).map(x => x.toLowerCase());
  if (new Set(keys).size !== keys.length) throw err('bad-name');
  const changed = CATEGORY_KEYS.filter(k => before[k] !== next[k]).map(k => ({ key: k, from: before[k], to: next[k] }));
  if (changed.length) setSetting(db, 'cat_names', JSON.stringify(next));
  return { names: next, changed };
}
