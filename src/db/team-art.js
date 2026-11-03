// Рисунок созвездия (SPEC 14.8в, правка 5б): список фигур на поле 96×96, линии одного цвета без фона.
// Пределы те же, что в design/teamart.js: клиент проверяет себя, сервер не верит клиенту.

import { getSetting, setSetting } from './params.js';
import { TEAMS } from './teams.js';

export const ART = { min: 6, max: 90, shapes: 40, points: 600, line: 120, rmin: 1, rmax: 42, bytes: 6000, wmin: 0.2, wmax: 12 };

const isPt = (p) => Array.isArray(p) && p.length === 2 && p.every(v => Number.isInteger(v) && v >= ART.min && v <= ART.max);
const okWidth = (w) => w === undefined || (typeof w === 'number' && Number.isFinite(w) && w >= ART.wmin && w <= ART.wmax && Math.round(w * 100) / 100 === w);
const KEYS = { p: ['t', 'p', 'w'], l: ['t', 'p', 'w'], c: ['t', 'x', 'y', 'r', 'w'] };

/** true, если art — допустимый рисунок (непустой список фигур). */
export function validArt(art) {
  if (!Array.isArray(art) || art.length < 1 || art.length > ART.shapes) return false;
  let points = 0;
  for (const s of art) {
    if (s === null || typeof s !== 'object' || Array.isArray(s) || !KEYS[s.t]) return false;
    if (Object.keys(s).some(k => !KEYS[s.t].includes(k)) || !okWidth(s.w)) return false;
    if (s.t === 'c') {
      if (![s.x, s.y, s.r].every(Number.isInteger) || s.r < ART.rmin || s.r > ART.rmax) return false;
      if (s.x - s.r < ART.min || s.x + s.r > ART.max || s.y - s.r < ART.min || s.y + s.r > ART.max) return false;
      continue;
    }
    if (!Array.isArray(s.p) || !s.p.every(isPt)) return false;
    if (s.t === 'l' ? s.p.length !== 2 : s.p.length < 2 || s.p.length > ART.line) return false;
    points += s.p.length;
  }
  return points <= ART.points && JSON.stringify(art).length <= ART.bytes;
}

/** Рисунки четырёх созвездий: список фигур или null. */
export function teamArts(db) {
  let v;
  try { v = JSON.parse(getSetting(db, 'team_art', '[]')); } catch { v = []; }
  if (!Array.isArray(v)) v = [];
  return TEAMS.map((_, i) => (validArt(v[i]) ? v[i] : null));
}

/**
 * Сохраняет или убирает рисунок созвездия. art: список фигур, а null или [] убирает рисунок.
 * Бросает 'bad-team' | 'bad-art'. Возвращает { before, after } ('none' | 'art'), либо null, если ничего не изменилось.
 */
export function saveTeamArt(db, team, art) {
  const i = TEAMS.findIndex(t => t.id === team);
  if (i < 0) throw new Error('bad-team');
  const next = art === null || (Array.isArray(art) && art.length === 0) ? null : art;
  if (next !== null && !validArt(next)) throw new Error('bad-art');
  const all = teamArts(db);
  const same = JSON.stringify(all[i]) === JSON.stringify(next);
  if (same) return null;
  const before = all[i] ? 'art' : 'none';
  all[i] = next;
  setSetting(db, 'team_art', JSON.stringify(all));
  return { before, after: next ? 'art' : 'none' };
}
