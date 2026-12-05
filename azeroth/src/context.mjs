import { eligibility } from './analytics/craft.mjs';
import { normalizeBook } from './analytics/book.mjs';
import { freshness, medianOf } from './analytics/prices.mjs';
import { replay } from './analytics/portfolio.mjs';

const DAY = 86_400;

const CACHE_MS = 15_000;
const cache = new WeakMap();

/** Drop the cached context: called after every write the user makes, so a saved value is visible at once. */
export function invalidateContext(store) { cache.delete(store); }

/**
 * Building the context walks the whole market, so it is reused for a few seconds between requests. The collector's own
 * writes (a new snapshot, a loaded order book) show up after the cache expires; the user's writes invalidate it explicitly.
 */
export function buildContext(store, nowSec) {
  const hit = cache.get(store);
  const stamp = Date.now();
  if (hit && stamp - hit.at < CACHE_MS && Math.abs(nowSec - hit.nowSec) < 30) return hit.ctx;
  const ctx = buildContextFresh(store, nowSec);
  cache.set(store, { at: stamp, nowSec, ctx });
  return ctx;
}

/** One consistent view of everything the analytics need, built from the database at a given moment. */
export function buildContextFresh(store, nowSec) {
  const settings = store.settings();
  const snapshot = store.latestSnapshot(settings.house);
  const fresh = freshness(nowSec, snapshot?.snapshot_ts ?? null, settings);

  const rows = new Map();
  const items = new Map();
  if (snapshot) {
    for (const r of store.snapshotRows(snapshot.id)) {
      rows.set(r.item_id, { itemId: r.item_id, ask: r.ask, ask2: r.ask2, median: r.median, listed: r.listed, listings: r.listings, depth5: r.depth5, soldH: r.sold_h, vol24: r.vol24, sure24: r.sure24, added24: r.added24, cancelled24: r.cancelled24, expired24: r.expired24, nc: r.nc });
      items.set(r.item_id, { id: r.item_id, name: r.name, quality: r.quality, cls: r.cls, sub: r.sub, ilvl: r.ilvl, vendorBuy: r.vendor_buy, vendorSell: r.vendor_sell, icon: r.icon_url });
    }
  }

  // Order books are only valid for the snapshot they were taken at
  const books = new Map();
  if (snapshot) {
    for (const id of store.cachedBookIds(settings.house, snapshot.snapshot_ts)) {
      const cached = store.itemCache(settings.house, id);
      try { books.set(id, normalizeBook(JSON.parse(cached.json).book)); } catch { /* a broken cache entry is simply not a book */ }
    }
  }

  const recipes = store.recipes();
  const producers = new Map();
  for (const r of recipes) if (r.product) { if (!producers.has(r.product)) producers.set(r.product, []); producers.get(r.product).push(r); }

  const c = store.character();
  const character = { level: c.level, skills: c.skills, knownRecipes: new Set(c.knownRecipes), moneyBase: c.moneyBase, moneyBaseTs: c.moneyBaseTs };
  const recipesByKey = new Map(recipes.map((r) => [r.rkey, r]));
  const portfolio = replay(store.ledger(), recipesByKey, { feeBps: settings.ahFeeBps, moneyBase: c.moneyBase, moneyBaseTs: c.moneyBaseTs });
  const inventory = new Map(portfolio.inventory.map((p) => [p.itemId, p.qty]));

  // Historical daily medians: our own hourly rows win over imported daily history for the same day
  const today = Math.floor(nowSec / DAY) * DAY;
  const since = today - settings.historyDays * DAY;
  const perItem = new Map();
  const put = (itemId, day, med) => { if (med && day < today) { if (!perItem.has(itemId)) perItem.set(itemId, new Map()); perItem.get(itemId).set(day, med); } };
  for (const d of store.dayImports(settings.house, since)) put(d.itemId, d.day, d.med ?? d.mkt);
  for (const d of store.dailyAll(settings.house, since)) put(d.itemId, d.day, d.med);
  const history = new Map();
  for (const [itemId, days] of perItem) history.set(itemId, { days: days.size, medianOfMed: medianOf([...days.values()]) });

  const ctx = { settings, nowSec, snapshotTs: snapshot?.snapshot_ts ?? null, snapshot, freshness: fresh, rows, items, books, recipes, producers, character, inventory, history, portfolio, recipesByKey, canUse: null };
  ctx.canUse = (recipe) => eligibility(recipe, character).usable;
  return ctx;
}
