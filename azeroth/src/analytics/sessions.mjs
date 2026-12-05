import { medianOf } from './prices.mjs';
import { floorDiv } from '../money.mjs';

/** Copper per hour from copper and seconds, rounded to the nearest copper (half up). */
export const perHour = (copper, seconds) => (seconds > 0 ? floorDiv(2 * copper * 3600 + seconds, 2 * seconds) : null);

/**
 * Gold per hour from the user's OWN measurements. Two numbers, never mixed:
 *  - actual: revenue the user entered after really selling (sessions that have it);
 *  - market: what the haul was worth at market prices when the session was saved (an estimate).
 * Few sessions say so: a rate from one or two outings is not a measurement of the place.
 */
export function sessionStats(sessions) {
  const rate = (list, key) => {
    const rows = list.filter((s) => s[key] !== null && s[key] !== undefined && s.durationSec > 0);
    if (!rows.length) return null;
    const copper = rows.reduce((t, s) => t + s[key], 0);
    const seconds = rows.reduce((t, s) => t + s.durationSec, 0);
    return { sessions: rows.length, hours: Math.round((seconds / 3600) * 100) / 100, copper, perHour: perHour(copper, seconds), medianPerHour: medianOf(rows.map((s) => perHour(s[key], s.durationSec))) };
  };
  const byLocation = new Map();
  for (const s of sessions) { if (!byLocation.has(s.location)) byLocation.set(s.location, []); byLocation.get(s.location).push(s); }
  const locations = [...byLocation.entries()].map(([location, list]) => ({ location, sessions: list.length, actual: rate(list, 'revenueActual'), market: rate(list, 'marketValue'), enough: list.length >= 3 }))
    .sort((a, b) => (b.actual?.perHour ?? b.market?.perHour ?? 0) - (a.actual?.perHour ?? a.market?.perHour ?? 0));
  return { sessions: sessions.length, actual: rate(sessions, 'revenueActual'), market: rate(sessions, 'marketValue'), locations };
}
