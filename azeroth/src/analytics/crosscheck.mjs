import { ratioBps } from '../money.mjs';
import { sameSnapshot } from './prices.mjs';

/**
 * Compare our main source with another for one item. Only sources that describe the SAME Blizzard snapshot are compared;
 * a source that lags is reported as lagging, never as "different prices".
 */
export function compareSources(primary, other, label) {
  if (!other) return { source: label, status: 'unavailable', note: 'источник не ответил' };
  if (!sameSnapshot(primary.snapshotTs, other.fetchedTs)) {
    const lag = other.fetchedTs ? Math.round((primary.snapshotTs - other.fetchedTs) / 60) : null;
    return { source: label, status: 'different_snapshot', note: lag !== null && lag > 0 ? `источник отстаёт на ${lag} мин: сравнение невозможно` : 'снимок источника не совпадает по времени' };
  }
  const askDiff = other.min && primary.ask ? ratioBps(other.min - primary.ask, primary.ask) : null;
  const qtyDiff = other.quantity && primary.listed ? ratioBps(other.quantity - primary.listed, primary.listed) : null;
  const mismatch = (askDiff !== null && Math.abs(askDiff) > 1000) || (qtyDiff !== null && Math.abs(qtyDiff) > 1000);
  return { source: label, status: mismatch ? 'mismatch' : 'match', askDiffBps: askDiff, qtyDiffBps: qtyDiff, other: { min: other.min, quantity: other.quantity }, note: mismatch ? 'расхождение больше 10%: доверие к цифре снижено' : 'совпадает в пределах 10%' };
}
