import { UMBRAL } from '../config.mjs';

/** Umbral Market: recipes with skill levels, 90 days of daily history for a whole house, houses and per-item prices (cross-check). */
export function createUmbral(http, record) {
  const get = (path, endpoint, opts = {}) => http.getJson(`${UMBRAL}${path}`, { source: 'umbral', endpoint, record, ...opts });
  return {
    houses: (region) => get(`/houses?region=${region}`, 'houses'),

    /** Every profession recipe. `rkey` is stable: profession + spell. */
    async recipes() {
      const raw = await get('/recipes', 'recipes', { timeoutMs: 90_000 });
      if (!Array.isArray(raw.recipes)) throw new Error('Umbral: неожиданный формат ответа recipes');
      return raw.recipes.map((r) => ({ ...r, rkey: `${r.profession}:${r.spell ?? r.recipe}` }));
    },

    /** Daily history of every item of one house, one call. Returns rows ready for the day_import table. */
    async houseHistory(region, house) {
      const raw = await get(`/history?region=${region}&house=${house}`, 'history', { timeoutMs: 120_000 });
      if (!Array.isArray(raw.days) || !raw.items) throw new Error('Umbral: неожиданный формат ответа history');
      const f = Object.fromEntries((raw.fields ?? ['minp', 'mkt', 'med', 'qty']).map((name, index) => [name, index]));
      const rows = [];
      for (const [id, series] of Object.entries(raw.items)) {
        series.forEach((values, index) => {
          if (!values) return;
          rows.push({ itemId: Number(id), day: raw.days[index], minp: values[f.minp] ?? null, mkt: values[f.mkt] ?? null, med: values[f.med] ?? null, qty: values[f.qty] ?? null });
        });
      }
      return { days: raw.days, rows };
    },

    /** The item's price in every house of the region; used for the cross-check and for the manual in-game verification. */
    async item(id, region) {
      const raw = await get(`/item/${id}?region=${region}`, 'item');
      return { item: raw.item, prices: (raw.prices ?? []).filter((p) => !p.bkey), tsm: raw.tsm ?? null };
    },
  };
}
