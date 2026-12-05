import { ratioBps } from '../money.mjs';

/**
 * Freshness of the market snapshot. Live trading signals are only produced while the data is not stale.
 * `snapshotTs` and `nowSec` are Unix seconds.
 */
export function freshness(nowSec, snapshotTs, settings) {
  if (!snapshotTs) return { state: 'none', ageMinutes: null, live: false, message: 'Рыночных данных ещё нет.' };
  const ageMinutes = Math.max(0, Math.floor((nowSec - snapshotTs) / 60));
  if (ageMinutes > settings.staleAfterMinutes) {
    return { state: 'stale', ageMinutes, live: false, message: `Данные устарели (${ageMinutes} мин). Торговые сигналы отключены до нового снимка.` };
  }
  if (ageMinutes > settings.agingAfterMinutes) {
    return { state: 'aging', ageMinutes, live: true, message: `Снимок старше ${settings.agingAfterMinutes} мин: следующий должен выйти с минуты на минуту.` };
  }
  return { state: 'fresh', ageMinutes, live: true, message: 'Данные свежие.' };
}

/**
 * Two sources may only be compared when they describe the same Blizzard snapshot. Blizzard publishes once an hour;
 * a source's fetch time falls inside that hour when it is between the publish time and about 55 minutes after it.
 */
export function sameSnapshot(publishTs, otherTs) {
  if (!publishTs || !otherTs) return false;
  return otherTs >= publishTs - 120 && otherTs <= publishTs + 55 * 60;
}

/**
 * Is the cheapest price a real price? A lone cheap lot (far under the median) or an inflated one (far over it)
 * is flagged; the reference price then falls back to the median.
 */
export function priceFlags(row, settings) {
  const median = row.median > 0 ? row.median : null;
  const ask = row.ask > 0 ? row.ask : null;
  let outlier = null;
  if (ask && median) {
    if (ask * 10_000 < median * settings.lowOutlierBps) outlier = 'low';
    else if (ask * 10_000 > median * settings.highOutlierBps) outlier = 'high';
  }
  const reference = median ?? ask;
  return { outlier, reference, ask, median };
}

/**
 * Estimated liquidity of an item at OUR house. `vol24` is the inferred number of units sold in 24 hours (a floor,
 * never a confirmed count; the TSM regional figure is never used). The grade is only as good as that estimate.
 */
export function liquidity(row, settings) {
  const soldPerDay = row.vol24 ?? null;
  const listed = row.listed ?? 0;
  const reasons = [];
  if (soldPerDay === null) reasons.push('нет оценки продаж');
  else if (soldPerDay < settings.minSold24) reasons.push(`продаж за сутки (оценка) меньше ${settings.minSold24}`);
  if (listed < settings.minListed) reasons.push(`выставлено меньше ${settings.minListed} шт.`);
  const ok = soldPerDay !== null && soldPerDay >= settings.minSold24 && listed >= settings.minListed;
  let grade = 'none';
  if (soldPerDay !== null) grade = soldPerDay >= settings.highLiquiditySold24 ? 'high' : ok ? 'ok' : 'low';
  return { soldPerDay, listed, sellThroughBps: ratioBps(soldPerDay ?? 0, listed), grade, ok, reasons };
}

/** Median of integers, rounded half up for an even count. */
export function medianOf(values) {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.floor((sorted[mid - 1] + sorted[mid] + 1) / 2);
}
