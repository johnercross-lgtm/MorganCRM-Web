import { buildContext } from './context.mjs';
import { findOpportunities } from './analytics/opportunities.mjs';
import { valuePosition } from './analytics/portfolio.mjs';
import { tkggKey } from './config.mjs';
import { connectLive } from './sources/tkgg.mjs';

const HOUR = 3600;
const MAX_BOOKS_PER_SNAPSHOT = 70;
const sleepDefault = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetches market data within the sources' stated limits and keeps the database tidy.
 *
 * Limits kept (see docs/SOURCE_TERMS.md):
 *  - tk.gg market: one request per snapshot (hourly). Normally triggered by its live WebSocket; without it a timer asks about
 *    a minute after the next snapshot is due, and if it is late retries no more often than every 20 minutes.
 *  - manual refresh: refused while the stored snapshot is younger than 55 minutes (nothing new can exist).
 *  - order books and item histories: one item at a time, >= 1 s apart (the http client enforces the gap), only for a short
 *    list (favourites, the engine's candidates, what the user opens), cached for the life of the snapshot.
 *  - recipes: weekly. Umbral's 90-day history: daily, once.
 *  - every market table is purged after the retention period.
 */
export function createCollector({ store, sources, now = () => Date.now(), log = () => {}, sleep = sleepDefault, WebSocketImpl }) {
  const state = { lastError: null, refreshing: false, books: { done: 0, total: 0, running: false }, live: { available: false }, lastPurge: null, nextCheck: null };
  let timer = null;
  let liveHandle = null;
  const nowSec = () => Math.floor(now() / 1000);
  const settings = () => store.settings();
  const attempt = (kind) => Number(store.meta(`last_${kind}_attempt`) ?? 0);
  const markAttempt = (kind) => store.setMeta(`last_${kind}_attempt`, nowSec());

  async function refreshMarket({ manual = false } = {}) {
    const s = settings();
    if (!s.sources.tkgg) return { ok: false, reason: 'источник tk.gg отключён в настройках' };
    if (state.refreshing) return { ok: false, reason: 'обновление уже идёт' };
    const latest = store.latestSnapshot(s.house);
    const age = latest ? nowSec() - latest.snapshot_ts : Infinity;
    if (manual && age < 55 * 60) return { ok: false, reason: `Снимок свежий (${Math.floor(age / 60)} мин): Blizzard публикует рынок раз в час, новых данных ещё нет.` };
    if (nowSec() - attempt('market') < (manual ? 10 * 60 : 20 * 60)) return { ok: false, reason: 'слишком частые обращения: подождите' };
    state.refreshing = true;
    markAttempt('market');
    try {
      const market = await sources.tkgg.market(tkggKey(s));
      if (!market.snapshotTs) throw new Error('в ответе нет времени снимка');
      const saved = store.saveSnapshot({ house: s.house, source: 'tkgg', snapshotTs: market.snapshotTs, fetchedAt: nowSec(), listings: market.house?.listings, units: market.house?.units, items: market.rows.length, rows: market.rows });
      if (!saved.created) return { ok: true, created: false, reason: 'нового снимка ещё нет' };
      store.upsertItems(market.rows, nowSec());
      state.lastError = null;
      store.setMeta('last_market_ok', nowSec());
      recordEquity();
      purgeIfDue();
      return { ok: true, created: true, snapshotTs: market.snapshotTs, rows: market.rows.length };
    } catch (error) {
      state.lastError = { at: nowSec(), message: error.message, source: 'tk.gg' };
      log(`[azeroth] обновление рынка: ${error.message}`);
      return { ok: false, reason: error.message };
    } finally { state.refreshing = false; }
  }

  async function refreshRecipes({ force = false } = {}) {
    if (!settings().sources.umbral) return { ok: false, reason: 'источник Umbral отключён' };
    const last = Number(store.meta('recipes_fetched_at') ?? 0);
    if (!force && last && nowSec() - last < 7 * 24 * HOUR) return { ok: true, skipped: true };
    try {
      const recipes = await sources.umbral.recipes();
      store.replaceRecipes(recipes);
      if (settings().sources.tkgg) { try { store.setVendorPrices(await sources.tkgg.vendorPrices()); } catch (error) { log(`[azeroth] цены вендоров: ${error.message}`); } }
      store.setMeta('recipes_fetched_at', nowSec());
      return { ok: true, count: recipes.length };
    } catch (error) { state.lastError = { at: nowSec(), message: error.message, source: 'Umbral' }; return { ok: false, reason: error.message }; }
  }

  async function refreshHistory({ force = false } = {}) {
    const s = settings();
    if (!s.sources.umbral) return { ok: false, reason: 'источник Umbral отключён' };
    const last = Number(store.meta('history_fetched_at') ?? 0);
    if (!force && last && nowSec() - last < 24 * HOUR) return { ok: true, skipped: true };
    try {
      const { rows } = await sources.umbral.houseHistory(s.region, s.house);
      // Only the retention window is kept: older days are not stored at all
      const cutoff = nowSec() - s.ttlDays * 86_400;
      store.saveDayImport(s.house, rows.filter((r) => r.day >= cutoff), nowSec());
      store.setMeta('history_fetched_at', nowSec());
      return { ok: true, rows: rows.length };
    } catch (error) { state.lastError = { at: nowSec(), message: error.message, source: 'Umbral' }; return { ok: false, reason: error.message }; }
  }

  /** Item detail (order book, hourly series, daily candles) for the CURRENT snapshot, from cache when possible. */
  async function itemDetail(itemId, { fetch = true } = {}) {
    const s = settings();
    const latest = store.latestSnapshot(s.house);
    const cached = store.itemCache(s.house, itemId);
    if (cached && latest && cached.snapshot_ts === latest.snapshot_ts) return { cached: true, data: JSON.parse(cached.json), fetchedAt: cached.fetched_at };
    if (!fetch || !s.sources.tkgg) return cached ? { cached: true, stale: true, data: JSON.parse(cached.json), fetchedAt: cached.fetched_at } : null;
    const data = await sources.tkgg.item(tkggKey(s), itemId);
    // history older than the retention period is dropped before it is stored
    const cutoff = nowSec() - s.ttlDays * 86_400;
    data.series = data.series.filter((p) => p.ts >= cutoff);
    data.daily = data.daily.filter((d) => d.day >= cutoff);
    store.saveItemCache(s.house, itemId, data.snapshotTs ?? latest?.snapshot_ts ?? 0, nowSec(), JSON.stringify(data));
    return { cached: false, data, fetchedAt: nowSec() };
  }

  /** Fetch missing order books for a short list, one at a time. Safe to call repeatedly: it never runs twice at once. */
  async function warmBooks(itemIds) {
    if (state.books.running || !settings().sources.tkgg) return;
    const s = settings();
    const latest = store.latestSnapshot(s.house);
    if (!latest) return;
    const have = new Set(store.cachedBookIds(s.house, latest.snapshot_ts));
    // A budget per snapshot keeps the load on the source small and predictable
    const spent = Number(store.meta(`books_spent_${latest.snapshot_ts}`) ?? 0);
    const budget = Math.max(0, MAX_BOOKS_PER_SNAPSHOT - spent);
    const todo = [...new Set(itemIds)].filter((id) => !have.has(id)).slice(0, budget);
    if (!todo.length) return;
    store.setMeta(`books_spent_${latest.snapshot_ts}`, spent + todo.length);
    state.books = { done: 0, total: todo.length, running: true };
    try {
      for (const id of todo) {
        if (store.latestSnapshot(s.house)?.snapshot_ts !== latest.snapshot_ts) break; // a newer snapshot arrived: these books would be old
        try { await itemDetail(id); } catch (error) { log(`[azeroth] стакан ${id}: ${error.message}`); if (error.status === 429) break; }
        state.books.done += 1;
      }
    } finally { state.books.running = false; }
  }

  /** The engine's own shortlist plus favourites, then their books. */
  async function prepareBooks() {
    // The shortlist can change once books arrive, so it is re-read a few times; the per-snapshot budget bounds the total
    for (let round = 0; round < 3; round += 1) {
      const ctx = buildContext(store, nowSec());
      if (!ctx.freshness.live) return;
      const result = findOpportunities(ctx, { capital: ctx.portfolio.cash ?? null });
      const wanted = [...store.favorites().slice(0, 10), ...result.needsBooks];
      const before = store.cachedBookIds(ctx.settings.house, ctx.snapshotTs).length;
      await warmBooks(wanted);
      if (store.cachedBookIds(ctx.settings.house, ctx.snapshotTs).length === before) return;
    }
  }

  function recordEquity() {
    const ctx = buildContext(store, nowSec());
    let inventoryMarket = 0;
    for (const p of ctx.portfolio.inventory) { const v = valuePosition(p, ctx.rows.get(p.itemId), ctx.settings); inventoryMarket += v.valueNet ?? 0; }
    const basis = ctx.portfolio.inventory.reduce((t, p) => t + p.basisKnown, 0);
    if (ctx.portfolio.inventory.length || ctx.portfolio.cash !== null) store.saveEquityPoint({ ts: ctx.snapshotTs ?? nowSec(), cash: ctx.portfolio.cash ?? 0, inventoryMarket, inventoryBasis: basis });
  }

  function purgeIfDue() {
    const last = Number(store.meta('last_purge') ?? 0);
    if (nowSec() - last < 6 * HOUR) return null;
    const result = store.purgeMarket(nowSec(), settings().ttlDays);
    store.setMeta('last_purge', nowSec());
    state.lastPurge = { at: nowSec(), ...result };
    return result;
  }

  async function tick() {
    const s = settings();
    const latest = store.latestSnapshot(s.house);
    const due = !latest || nowSec() >= latest.snapshot_ts + HOUR + 60;
    state.nextCheck = latest ? latest.snapshot_ts + HOUR + 60 : nowSec();
    if (due) {
      const result = await refreshMarket();
      if (result.created) { void prepareBooks().catch((e) => log(`[azeroth] ${e.message}`)); }
    }
    await refreshRecipes();
    await refreshHistory();
    purgeIfDue();
  }

  function start({ liveEnabled = true } = {}) {
    purgeIfDue();
    void tick().then(() => prepareBooks()).catch((e) => log(`[azeroth] старт: ${e.message}`));
    timer = setInterval(() => { void tick().catch((e) => log(`[azeroth] ${e.message}`)); }, 5 * 60_000);
    timer.unref?.();
    if (liveEnabled && settings().sources.tkgg) {
      const live = connectLive(tkggKey(settings()), () => { setTimeout(() => { void refreshMarket().then((r) => r.created && prepareBooks()).catch(() => {}); }, 20_000); }, { log, WebSocketImpl });
      liveHandle = live; state.live = { available: live.available };
    }
  }
  function stop() { clearInterval(timer); liveHandle?.close(); }

  return { start, stop, refreshMarket, refreshRecipes, refreshHistory, itemDetail, warmBooks, prepareBooks, purgeIfDue, recordEquity, status: () => ({ ...state }) };
}
