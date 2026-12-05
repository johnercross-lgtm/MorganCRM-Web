import { FOREVER_AH } from '../config.mjs';

/** forever-ah.com: an extra source for cross-checks only. Slow (seconds per call) and polls on its own minute, so it can lag an hour. */
export function createForeverAh(http, record) {
  const get = (path, endpoint, opts = {}) => http.getJson(`${FOREVER_AH}${path}`, { source: 'foreverAh', endpoint, record, timeoutMs: 45_000, ...opts });
  return {
    houses: () => get('/v1/houses', 'houses'),
    /** Our house id -> forever-ah's own `house_key`. */
    async houseKey(region, houseId) {
      const houses = await get('/v1/houses', 'houses');
      return houses.find((h) => h.region === region && h.house_id === houseId)?.house_key ?? null;
    },
    async marketRow(houseKey, itemId) {
      const raw = await get(`/v1/houses/${houseKey}/market?ids=${itemId}`, 'market');
      const row = raw.rows?.[0];
      if (!row) return null;
      return { asOf: Math.floor(Date.parse(raw.as_of) / 1000), min: row.current?.min_unit ?? null, median: row.current?.median_unit ?? null, quantity: row.current?.quantity ?? null, listings: row.current?.listings ?? null, marketValue: row.stats?.market_value ?? null, soldPerDay: row.stats?.sold_per_day ?? null };
    },
  };
}
