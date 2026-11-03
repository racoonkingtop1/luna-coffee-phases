// Настройки игры в базе: метка, лимит наград K, час смены игрового дня и часовой пояс (SPEC 14.4, 14.5, 14.8).
// Час и пояс хранятся историей: новая настройка вступает в силу с ближайшей границы игрового дня.

import { DEFAULT_CLOCK, gameDayNumber, gameDayStart } from '../game/day.js';

export const DEFAULT_K = 15;
export const MAX_K = 200;
export const MAX_SHIFT_HOUR = 6;

export function getSetting(db, key, fallback = null) {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return r ? r.value : fallback;
}
export function setSetting(db, key, value) {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, String(value));
}
export const tagEnabled = (db) => getSetting(db, 'tag_enabled', '1') === '1';

export const kLimit = (db) => Number(getSetting(db, 'k_per_day', String(DEFAULT_K)));

/** История часов: [{ from, offsetMin, shiftHour }], по возрастанию `from`; первая запись действует с начала времён. */
function clockHistory(db) {
  try {
    const list = JSON.parse(getSetting(db, 'clock', 'null'));
    if (Array.isArray(list) && list.length) return list;
  } catch { /* повреждённая запись — берём умолчание */ }
  return [{ from: 0, ...DEFAULT_CLOCK }];
}

/** Часы кофейни, действующие в момент `ts`: { offsetMin, shiftHour }. */
export function clockAt(db, ts) {
  let cur = clockHistory(db)[0];
  for (const c of clockHistory(db)) if (c.from <= ts) cur = c;
  return { offsetMin: cur.offsetMin, shiftHour: cur.shiftHour };
}

/**
 * Новые час и пояс: действуют с ближайшей границы игрового дня по прежним часам.
 * Если новые значения равны действующим, ожидающая смена отменяется. Возвращает { changed, from }.
 */
export function setClock(db, { offsetMin, shiftHour, now }) {
  const cur = clockAt(db, now);
  const eff = clockHistory(db).filter(c => c.from <= now).pop() ?? { from: 0, ...cur };
  if (offsetMin === cur.offsetMin && shiftHour === cur.shiftHour) {
    setSetting(db, 'clock', JSON.stringify([eff]));
    return { changed: false, from: null };
  }
  const from = gameDayStart(gameDayNumber(now, cur) + 1, cur);
  setSetting(db, 'clock', JSON.stringify([eff, { from, offsetMin, shiftHour }]));
  return { changed: true, from };
}

/** Параметры для кабинета: действующие часы и ожидающая смена, если есть. */
export function getParams(db, now) {
  const cur = clockAt(db, now);
  const next = clockHistory(db).find(c => c.from > now) ?? null;
  return {
    k: kLimit(db),
    tagEnabled: tagEnabled(db),
    offsetMin: cur.offsetMin,
    shiftHour: cur.shiftHour,
    pending: next && { from: next.from, offsetMin: next.offsetMin, shiftHour: next.shiftHour },
  };
}
