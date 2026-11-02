// Игровой день: по часовому поясу кофейни, смена в заданный час (SPEC 2, «Игровой день»).
// Пояс задан смещением в минутах (Asia/Yekaterinburg = +300, без летнего времени).

export const DEFAULT_CLOCK = { offsetMin: 300, shiftHour: 4 };

const DAY_MS = 86_400_000;

/** Номер игрового дня (целое число суток от эпохи) для момента `ts` (мс UTC). */
export function gameDayNumber(ts, clock = DEFAULT_CLOCK) {
  const local = ts + clock.offsetMin * 60_000 - clock.shiftHour * 3_600_000;
  return Math.floor(local / DAY_MS);
}

/** Момент (мс UTC), с которого начинается игровой день с номером `n`. */
export function gameDayStart(n, clock = DEFAULT_CLOCK) {
  return n * DAY_MS - clock.offsetMin * 60_000 + clock.shiftHour * 3_600_000;
}

/** Игровой день как строка «ГГГГ-ММ-ДД». */
export function gameDay(ts, clock = DEFAULT_CLOCK) {
  return new Date(gameDayNumber(ts, clock) * DAY_MS).toISOString().slice(0, 10);
}

/** Игровой день недели по ISO: 1 — понедельник … 7 — воскресенье. */
export function gameWeekday(ts, clock = DEFAULT_CLOCK) {
  const n = gameDayNumber(ts, clock);
  return ((n + 3) % 7) + 1; // 1970-01-01 был четвергом (4)
}

/** Местный час (0–23) момента `ts` по часовому поясу кофейни, для условия «до 12:00». */
export function localHour(ts, clock = DEFAULT_CLOCK) {
  const local = ts + clock.offsetMin * 60_000;
  return Math.floor(((local % DAY_MS) + DAY_MS) % DAY_MS / 3_600_000);
}
