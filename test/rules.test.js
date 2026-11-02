import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameDay, gameWeekday, localHour } from '../src/game/day.js';
import { DEFAULT_CONFIG as CFG, phaseForVisits, starsForVisit, confirmStamp } from '../src/game/rules.js';

const MIN = 60_000;
// Локальное время кофейни (UTC+5) -> мс UTC
const at = (iso) => Date.parse(iso + '+05:00');

test('игровой день меняется в 04:00 по времени кофейни', () => {
  assert.equal(gameDay(at('2026-11-10T03:59:00')), '2026-11-09');
  assert.equal(gameDay(at('2026-11-10T04:00:00')), '2026-11-10');
  assert.equal(gameDay(at('2026-11-10T02:00:00')), '2026-11-09'); // визит в 02:00 — ещё прежний день
});

test('день недели и местный час', () => {
  assert.equal(gameWeekday(at('2026-11-02T12:00:00')), 1); // понедельник
  assert.equal(gameWeekday(at('2026-11-08T12:00:00')), 7); // воскресенье
  assert.equal(localHour(at('2026-11-02T11:59:00')), 11);
});

test('фазы по визитам: пороги 1, 4, 7, 10, 13, 16, 19, 22', () => {
  const cases = [[0, 0], [1, 1], [3, 1], [4, 2], [9, 3], [10, 4], [21, 7], [22, 8], [40, 8]];
  for (const [visits, phase] of cases) assert.equal(phaseForVisits(visits), phase, `визитов ${visits}`);
});

test('звёзды за фазы дают 36, после полнолуния по 1 за визит', () => {
  let total = 0;
  for (let v = 1; v <= 22; v++) total += starsForVisit(v).reduce((s, x) => s + x.amount, 0);
  assert.equal(total, 36);
  for (let v = 23; v <= 29; v++) total += starsForVisit(v).reduce((s, x) => s + x.amount, 0);
  assert.equal(total, 43); // 36 + 7 визитов 23–29; с заданиями (9) было бы 52
  assert.deepEqual(starsForVisit(2), []);
  assert.deepEqual(starsForVisit(22), [{ source: 'phase', amount: 8, phase: 8 }]);
});

const fresh = () => ({ blocked: false, lastStampAt: null, seasonVisitDays: [], seasonVisits: 0 });

test('первый штамп дня: штамп, визит, фаза 1 и 1 звезда', () => {
  const r = confirmStamp({ player: fresh(), seasonState: 'running', now: at('2026-11-10T10:00:00'), stampsBefore: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.visit, true);
  assert.equal(r.phase, 1);
  assert.deepEqual(r.stars, [{ source: 'phase', amount: 1, phase: 1 }]);
  assert.equal(r.cardReady, false);
});

test('второй штамп того же дня даёт только штамп', () => {
  const player = { ...fresh(), lastStampAt: at('2026-11-10T10:00:00'), seasonVisitDays: ['2026-11-10'], seasonVisits: 1 };
  const r = confirmStamp({ player, seasonState: 'running', now: at('2026-11-10T10:30:00'), stampsBefore: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.visit, false);
  assert.deepEqual(r.stars, []);
});

test('перерыв между штампами 30 минут считается от подтверждения', () => {
  const player = { ...fresh(), lastStampAt: at('2026-11-10T10:00:00'), seasonVisitDays: ['2026-11-10'], seasonVisits: 1 };
  const early = confirmStamp({ player, seasonState: 'running', now: at('2026-11-10T10:29:00') });
  assert.deepEqual([early.ok, early.reason, early.waitMs], [false, 'too-soon', 1 * MIN]);
  const ok = confirmStamp({ player, seasonState: 'running', now: at('2026-11-10T10:30:00') });
  assert.equal(ok.ok, true);
});

test('между сезонами: штамп ставится, визита и звёзд нет', () => {
  const r = confirmStamp({ player: fresh(), seasonState: 'between', now: at('2026-12-21T10:00:00'), stampsBefore: 3 });
  assert.equal(r.ok, true);
  assert.equal(r.visit, false);
  assert.deepEqual(r.stars, []);
});

test('пауза, «до первого сезона» и блок: штамп не ставится', () => {
  const now = at('2026-11-10T10:00:00');
  assert.equal(confirmStamp({ player: fresh(), seasonState: 'paused', now }).reason, 'season-paused');
  assert.equal(confirmStamp({ player: fresh(), seasonState: 'none', now }).reason, 'no-season');
  assert.equal(confirmStamp({ player: { ...fresh(), blocked: true }, seasonState: 'running', now }).reason, 'blocked');
});

test('восьмой штамп готовит награду; 22-й визит даёт полнолуние', () => {
  const r = confirmStamp({ player: fresh(), seasonState: 'running', now: at('2026-11-10T10:00:00'), stampsBefore: 7 });
  assert.equal(r.cardReady, true);

  const player = { ...fresh(), seasonVisitDays: ['2026-11-09'], seasonVisits: 21 };
  const full = confirmStamp({ player, seasonState: 'running', now: at('2026-11-10T10:00:00') });
  assert.equal(full.fullMoon, true);
  assert.equal(full.phase, 8);
  assert.equal(full.stars[0].amount, 8);

  const later = confirmStamp({ player: { ...player, seasonVisits: 22 }, seasonState: 'running', now: at('2026-11-10T10:00:00') });
  assert.equal(later.fullMoon, false);
  assert.deepEqual(later.stars, [{ source: 'visit-after-full-moon', amount: 1 }]);
});

test('штампов на карте по умолчанию 8', () => {
  assert.equal(CFG.stampsPerCard, 8);
});
