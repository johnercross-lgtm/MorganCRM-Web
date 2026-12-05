import { floorDiv, roundHalfUp } from '../money.mjs';

/** Order book levels: [{price, units}] cheapest first. Bad rows are dropped, equal prices merged. */
export function normalizeBook(levels) {
  const merged = new Map();
  for (const level of levels ?? []) {
    const price = Number(level.price ?? level[0]);
    const units = Number(level.units ?? level[1]);
    if (!Number.isSafeInteger(price) || !Number.isSafeInteger(units) || price <= 0 || units <= 0) continue;
    merged.set(price, (merged.get(price) ?? 0) + units);
  }
  return [...merged.entries()].sort((a, b) => a[0] - b[0]).map(([price, units]) => ({ price, units }));
}

export function totalUnits(levels) {
  return levels.reduce((sum, level) => sum + level.units, 0);
}

/**
 * What it really costs to buy `qty` units now: the cheapest units first, level by level, not qty × the lowest price.
 * `shortfall` is what the book cannot supply at any price.
 */
export function buyCost(levels, qty) {
  let remaining = qty;
  let cost = 0;
  let units = 0;
  let worst = null;
  const used = [];
  for (const level of levels) {
    if (remaining <= 0) break;
    const take = Math.min(level.units, remaining);
    cost += take * level.price;
    units += take;
    remaining -= take;
    worst = level.price;
    used.push({ price: level.price, units: take });
  }
  return { units, cost, avgPrice: units ? roundHalfUp(cost, units) : null, worstPrice: worst, shortfall: remaining, levelsUsed: used.length, used };
}

/** The book after `qty` cheapest units were bought (what is left for our own listing to compete with). */
export function afterBuying(levels, qty) {
  let remaining = qty;
  const left = [];
  for (const level of levels) {
    if (remaining >= level.units) { remaining -= level.units; continue; }
    left.push({ price: level.price, units: level.units - remaining });
    remaining = 0;
  }
  return left;
}

/** Units listed at or below `price`. */
export function unitsAtOrBelow(levels, price) {
  return levels.reduce((sum, level) => (level.price <= price ? sum + level.units : sum), 0);
}

/** Unit-weighted average of the cheapest `shareBps` of the units (the usual "market value"), half up. */
export function cheapShareValue(levels, shareBps = 1500) {
  const total = totalUnits(levels);
  if (!total) return null;
  const want = Math.max(1, floorDiv(total * shareBps, 10_000));
  const { cost, units } = buyCost(levels, want);
  return units ? roundHalfUp(cost, units) : null;
}

/**
 * Where we can list `qty` units so they should sell within `horizonDays`.
 *
 * Buyers take the cheapest units first, so our units sell once everything listed at or below our price has gone.
 * With `soldPerDay` (an ESTIMATE, a floor) the day's capacity is soldPerDay × horizon; the highest level price whose
 * queue (units at or below it, plus ours) still fits the capacity is the price. It is never above `cap` (the median):
 * new listings keep arriving, so a static book must not justify prices above the typical one.
 * Returns null when even the best price cannot clear `qty` within the horizon (the batch is too big).
 */
export function sellPlan(levels, { soldPerDay, qty, horizonDays = 1, cap = null }) {
  if (!qty || qty <= 0) return null;
  const capacity = Math.floor((soldPerDay ?? 0) * horizonDays);
  if (capacity < qty) return null;
  let best = null;
  let ahead = 0;
  for (const level of levels) {
    ahead += level.units;
    if (ahead + qty <= capacity && (cap === null || level.price <= cap)) best = { price: level.price, ahead };
    else if (ahead + qty > capacity) break;
  }
  const lowest = levels[0]?.price ?? null;
  if (!best) {
    // Nothing fits the queue: join just below the cheapest offer, if one exists
    if (lowest === null) return cap ? { price: cap, ahead: 0, daysToSell: horizonDays } : null;
    best = { price: Math.max(1, lowest - 1), ahead: 0 };
  }
  const price = cap !== null ? Math.min(best.price, cap) : best.price;
  return { price, aheadUnits: best.ahead, capacityUnits: capacity, daysToSellBps: soldPerDay ? Math.ceil(((best.ahead + qty) * 10_000) / soldPerDay) : null };
}
