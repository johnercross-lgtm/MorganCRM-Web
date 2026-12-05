import { DEFAULT_SETTINGS } from '../src/config.mjs';
import { eligibility } from '../src/analytics/craft.mjs';
import { freshness } from '../src/analytics/prices.mjs';
import { normalizeBook } from '../src/analytics/book.mjs';

/** A hand-built analytics context (synthetic numbers for tests only; nothing here is market data). */
export function makeCtx({ rows = [], books = {}, items = [], recipes = [], inventory = {}, character = {}, settings = {}, nowSec = 1_800_000_000, ageMinutes = 10, history = {} } = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const rowMap = new Map(rows.map((r) => [r.itemId, { listings: 5, depth5: 100, sure24: 0, ...r }]));
  const itemMap = new Map(items.map((i) => [i.id, i]));
  const producers = new Map();
  for (const r of recipes) if (r.product) { if (!producers.has(r.product)) producers.set(r.product, []); producers.get(r.product).push(r); }
  const ch = { level: null, skills: {}, knownRecipes: new Set(), ...character };
  const ctx = {
    settings: s, nowSec, snapshotTs: nowSec - ageMinutes * 60, freshness: freshness(nowSec, nowSec - ageMinutes * 60, s),
    rows: rowMap, items: itemMap, books: new Map(Object.entries(books).map(([id, levels]) => [Number(id), normalizeBook(levels)])),
    recipes, producers, character: ch, inventory: new Map(Object.entries(inventory).map(([k, v]) => [Number(k), v])),
    history: new Map(Object.entries(history).map(([k, v]) => [Number(k), v])),
  };
  ctx.canUse = (r) => eligibility(r, ch).usable;
  return ctx;
}
export const levels = (...pairs) => pairs.map(([price, units]) => ({ price, units }));
