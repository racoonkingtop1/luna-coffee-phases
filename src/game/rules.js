// Правила игры «Фазы Луны» (SPEC 2–3, решения владельца 2026-11-02).
// Чистые функции: без базы, сети и часов. Состояние приходит аргументом, итог возвращается значением.

import { DEFAULT_CLOCK, gameDay } from './day.js';

export const DEFAULT_CONFIG = {
  stampsPerCard: 8,
  stampGapMs: 30 * 60_000,
  // Фаза: порог визитов и звёзды за фазу (SPEC 3). Владелец меняет числа.
  phases: [
    { name: 'новолуние', visits: 1, stars: 1 },
    { name: 'молодая', visits: 4, stars: 2 },
    { name: 'серп', visits: 7, stars: 3 },
    { name: 'первая четверть', visits: 10, stars: 4 },
    { name: 'растущая', visits: 13, stars: 5 },
    { name: 'прибывающая', visits: 16, stars: 6 },
    { name: 'почти полная', visits: 19, stars: 7 },
    { name: 'полнолуние', visits: 22, stars: 8 },
  ],
  starsPerVisitAfterFullMoon: 1,
  clock: DEFAULT_CLOCK,
};

/** Номер фазы (0 — ещё нет фазы, 1–8) по числу визитов сезона. */
export function phaseForVisits(visits, cfg = DEFAULT_CONFIG) {
  let n = 0;
  for (const p of cfg.phases) if (visits >= p.visits) n += 1;
  return n;
}

/** Звёзды за один новый визит с номером `visitNo` (1, 2, …): [{source, amount}]. */
export function starsForVisit(visitNo, cfg = DEFAULT_CONFIG) {
  const out = [];
  const phase = cfg.phases.find(p => p.visits === visitNo);
  if (phase && phase.stars > 0) out.push({ source: 'phase', amount: phase.stars, phase: cfg.phases.indexOf(phase) + 1 });
  const full = cfg.phases[cfg.phases.length - 1];
  if (visitNo > full.visits && cfg.starsPerVisitAfterFullMoon > 0) {
    out.push({ source: 'visit-after-full-moon', amount: cfg.starsPerVisitAfterFullMoon });
  }
  return out;
}

/**
 * Подтверждение штампа бариста (SPEC 2, «Подтверждение»).
 *
 * player: { blocked, lastStampAt (мс | null), seasonVisitDays (массив «ГГГГ-ММ-ДД»), seasonVisits }
 * seasonState: 'running' — сезон идёт; 'between' — интервал между сезонами или сезон закончился после касания;
 *              'paused' — ручная пауза; 'none' — до первого сезона.
 *
 * Возвращает { ok: false, reason, waitMs? } или
 *   { ok: true, stamp: 1, visit: bool, stars: [...], phase, fullMoon, cardReady }.
 * `stampsAfter` — сколько штампов станет у игрока: нужен для cardReady.
 */
export function confirmStamp({ player, seasonState, now, stampsBefore = 0, cfg = DEFAULT_CONFIG }) {
  if (player.blocked) return { ok: false, reason: 'blocked' };
  if (seasonState === 'paused') return { ok: false, reason: 'season-paused' };
  if (seasonState === 'none') return { ok: false, reason: 'no-season' };

  if (player.lastStampAt != null) {
    const wait = player.lastStampAt + cfg.stampGapMs - now;
    if (wait > 0) return { ok: false, reason: 'too-soon', waitMs: wait };
  }

  const stampsAfter = stampsBefore + 1;
  const result = {
    ok: true,
    stamp: 1,
    visit: false,
    stars: [],
    phase: null,
    fullMoon: false,
    cardReady: stampsAfter >= cfg.stampsPerCard,
  };

  // Между сезонами штамп ставится, но визит, фаза и звёзды не начисляются.
  if (seasonState !== 'running') return result;

  const today = gameDay(now, cfg.clock);
  if (player.seasonVisitDays.includes(today)) return result;

  const visitNo = player.seasonVisits + 1;
  const before = phaseForVisits(player.seasonVisits, cfg);
  const after = phaseForVisits(visitNo, cfg);
  result.visit = true;
  result.stars = starsForVisit(visitNo, cfg);
  result.phase = after > before ? after : null;
  result.fullMoon = after === cfg.phases.length && before < after;
  return result;
}
