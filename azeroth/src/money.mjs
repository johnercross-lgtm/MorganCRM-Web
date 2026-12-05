/**
 * Money, in whole copper. 1 silver = 100 copper, 1 gold = 10 000 copper.
 *
 * Every calculation of the module goes through these helpers so the rounding rule is explicit:
 *   - a fee charged to us (auction cut, deposit) is rounded UP        (never understate a cost);
 *   - a ratio in basis points (1 bp = 0.01 %) is rounded half away from zero;
 *   - a price built from an average is rounded half up.
 * No floating point money is ever stored or compared.
 */
export const SILVER = 100;
export const GOLD = 10_000;

export function assertCopper(value, label = 'сумма') {
  if (!Number.isSafeInteger(value)) throw new TypeError(`${label}: нужны целые медные монеты, получено ${value}`);
  return value;
}

/** floor(a / b) for integers, b > 0, exact for any safe integer. */
export function floorDiv(a, b) {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || b <= 0) throw new TypeError('floorDiv: целые числа и b > 0');
  let q = Math.floor(a / b);
  while (q * b > a) q -= 1;
  while ((q + 1) * b <= a) q += 1;
  return q;
}

export function ceilDiv(a, b) {
  const q = floorDiv(a, b);
  return q * b === a ? q : q + 1;
}

/** a / b rounded half up (towards +infinity at .5). */
export function roundHalfUp(a, b) {
  return floorDiv(2 * a + b, 2 * b);
}

/** a / b rounded half away from zero, for signed ratios. */
export function roundHalfAway(a, b) {
  return a < 0 ? -roundHalfUp(-a, b) : roundHalfUp(a, b);
}

/** Auction house cut on a sale of `gross` copper at `bps` basis points, rounded UP. */
export function auctionFee(gross, bps) {
  assertCopper(gross, 'продажа');
  return ceilDiv(Math.max(0, gross) * bps, 10_000);
}

export const netOfFee = (gross, bps) => gross - auctionFee(gross, bps);

/** A ratio num/den in basis points, or null when den is not positive. */
export function ratioBps(num, den) {
  return den > 0 ? roundHalfAway(num * 10_000, den) : null;
}

/** Share of a copper amount: floor(amount * bps / 10 000) with an explicit direction. */
export function shareOf(amount, bps, mode = 'ceil') {
  return mode === 'ceil' ? ceilDiv(amount * bps, 10_000) : floorDiv(amount * bps, 10_000);
}

export function formatCopper(copper) {
  if (copper === null || copper === undefined || Number.isNaN(copper)) return '—';
  const sign = copper < 0 ? '−' : '';
  const abs = Math.abs(copper);
  const g = Math.floor(abs / GOLD);
  const s = Math.floor((abs % GOLD) / SILVER);
  const c = abs % SILVER;
  const parts = [];
  if (g) parts.push(`${g.toLocaleString('ru-RU')}з`);
  if (s || g) parts.push(`${s}с`);
  parts.push(`${c}м`);
  return sign + parts.join(' ');
}

/** "12з 34с 56м", "12g 34s 56c", "1234" (copper) or "12.5g" -> copper, or null when it is not money. */
export function parseCopper(text) {
  const raw = String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Number(raw);
  let total = 0;
  let matched = false;
  for (const m of raw.matchAll(/(\d+(?:[.,]\d+)?)\s*(з|g|с|s|м|c)/g)) {
    matched = true;
    const amount = Number(m[1].replace(',', '.'));
    const unit = m[2];
    if (unit === 'з' || unit === 'g') total += Math.round(amount * GOLD);
    else if (unit === 'с' || unit === 's') total += Math.round(amount * SILVER);
    else total += Math.round(amount);
  }
  if (!matched || raw.replace(/(\d+(?:[.,]\d+)?)\s*(з|g|с|s|м|c)/g, '').trim() !== '') return null;
  return total;
}
