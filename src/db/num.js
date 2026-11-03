// Общие числовые помощники склада и напитков: количества — целые тысячные доли единицы, деньги — копейки.

export const QTY_MAX = 10_000_000_000;
export const nameKey = (s) => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
/** a × b ÷ d, округление до целого «половина вверх», для неотрицательных. */
export const mulDiv = (a, b, d) => Number((BigInt(a) * BigInt(b) * 2n + BigInt(d)) / (BigInt(d) * 2n));

/** Число с тремя знаками после запятой → целые тысячные; иначе бросает код ошибки. */
export function milli(x, { min = 0, max = QTY_MAX, code = 'bad-qty' } = {}) {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error(code);
  const m = Math.round(x * 1000);
  if (Math.abs(m - x * 1000) > 1e-3 || m < min || m > max) throw new Error(code);
  return m;
}
