import { buildContext } from './context.mjs';
import { cheapShareValue, normalizeBook, totalUnits } from './analytics/book.mjs';
import { eligibility, evaluateRecipe } from './analytics/craft.mjs';
import { findOpportunities } from './analytics/opportunities.mjs';
import { liquidity, medianOf, priceFlags } from './analytics/prices.mjs';
import { valuePosition } from './analytics/portfolio.mjs';
import { sessionStats } from './analytics/sessions.mjs';
import { markSimulation } from './analytics/simulate.mjs';
import { PROFESSIONS, CHARACTER } from './config.mjs';
import { ratioBps } from './money.mjs';

const iconPath = (item) => (item?.icon ? `/icon/${item.id}` : null);

function marketRow(ctx, itemId, favorites) {
  const row = ctx.rows.get(itemId);
  const item = ctx.items.get(itemId);
  if (!row) return null;
  const flags = priceFlags(row, ctx.settings);
  const liq = liquidity(row, ctx.settings);
  const hist = ctx.history.get(itemId);
  return {
    itemId, name: item?.name ?? `#${itemId}`, nameRu: null, icon: iconPath(item), quality: item?.quality ?? null, cls: item?.cls ?? null, sub: item?.sub ?? null,
    ask: row.ask, median: row.median, listed: row.listed, listings: row.listings, depth5: row.depth5,
    soldEstimate: row.vol24, sureEstimate: row.sure24, sellThroughBps: liq.sellThroughBps, grade: liq.grade, liquid: liq.ok, outlier: flags.outlier,
    historyDays: hist?.days ?? 0, vsHistoryBps: hist?.medianOfMed && row.median ? ratioBps(row.median - hist.medianOfMed, hist.medianOfMed) : null,
    vendorBuy: item?.vendorBuy ?? null, vendorSell: item?.vendorSell ?? null, favorite: favorites.has(itemId), owned: ctx.inventory.get(itemId) ?? 0, nc: Boolean(row.nc),
  };
}

export function statusView(store, collector, nowSec) {
  const ctx = buildContext(store, nowSec);
  const s = ctx.settings;
  const c = collector.status();
  const last = ctx.snapshot;
  const books = store.latestSnapshot(s.house) ? store.cachedBookIds(s.house, last.snapshot_ts).length : 0;
  return {
    house: s.house, region: s.region, houseVerified: s.houseVerified, market: `${s.region.toUpperCase()}, дом ${s.house}`, expectedMarket: CHARACTER.market,
    freshness: ctx.freshness, snapshotTs: ctx.snapshotTs, items: ctx.rows.size, listings: last?.listings ?? null, units: last?.units ?? null,
    recipes: ctx.recipes.length, booksCached: books, booksWarming: c.books, lastError: c.lastError, refreshing: c.refreshing, live: c.live,
    nextCheck: c.nextCheck, ttlDays: s.ttlDays, lastPurge: c.lastPurge, runs: store.recentRuns(12),
    sources: s.sources, now: nowSec,
  };
}

export function marketList(store, nowSec, query) {
  const ctx = buildContext(store, nowSec);
  const favorites = new Set(store.favorites());
  const q = (query.q ?? '').trim().toLowerCase();
  let list = [...ctx.rows.keys()].map((id) => marketRow(ctx, id, favorites)).filter(Boolean);
  if (q) list = list.filter((r) => r.name.toLowerCase().includes(q) || String(r.itemId) === q);
  if (query.cls) list = list.filter((r) => r.cls === query.cls);
  if (query.sub) list = list.filter((r) => r.sub === query.sub);
  if (query.favorites === '1') list = list.filter((r) => r.favorite);
  if (query.owned === '1') list = list.filter((r) => r.owned > 0);
  if (query.liquid === '1') list = list.filter((r) => r.liquid);
  if (query.quality) list = list.filter((r) => r.quality === query.quality);
  const min = Number(query.minPrice);
  const max = Number(query.maxPrice);
  if (Number.isFinite(min) && query.minPrice !== undefined && query.minPrice !== '') list = list.filter((r) => (r.median ?? r.ask ?? 0) >= min);
  if (Number.isFinite(max) && query.maxPrice !== undefined && query.maxPrice !== '') list = list.filter((r) => (r.median ?? r.ask ?? 0) <= max);
  const sorts = { name: (a, b) => a.name.localeCompare(b.name), ask: (a, b) => (a.ask ?? 0) - (b.ask ?? 0), median: (a, b) => (a.median ?? 0) - (b.median ?? 0), listed: (a, b) => (a.listed ?? 0) - (b.listed ?? 0), sold: (a, b) => (a.soldEstimate ?? -1) - (b.soldEstimate ?? -1), history: (a, b) => (a.vsHistoryBps ?? 0) - (b.vsHistoryBps ?? 0), value: (a, b) => ((a.median ?? 0) * (a.soldEstimate ?? 0)) - ((b.median ?? 0) * (b.soldEstimate ?? 0)) };
  const sortKey = sorts[query.sort] ? query.sort : 'value';
  list.sort(sorts[sortKey]);
  if ((query.dir ?? 'desc') === 'desc' && sortKey !== 'name') list.reverse();
  else if (query.dir === 'desc' && sortKey === 'name') list.reverse();
  const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
  const offset = Math.max(0, Number(query.offset) || 0);
  const classes = [...new Set([...ctx.items.values()].map((i) => i.cls).filter(Boolean))].sort();
  return { total: list.length, items: list.slice(offset, offset + limit), limit, offset, classes, freshness: ctx.freshness, snapshotTs: ctx.snapshotTs };
}

export function itemView(store, collector, nowSec, itemId, detail) {
  const ctx = buildContext(store, nowSec);
  const favorites = new Set(store.favorites());
  const row = marketRow(ctx, itemId, favorites);
  const staticItem = store.item(itemId);
  const book = detail?.data?.book ? normalizeBook(detail.data.book) : null;
  const flags = ctx.rows.get(itemId) ? priceFlags(ctx.rows.get(itemId), ctx.settings) : null;
  let cumulative = null;
  if (book) { let sum = 0; cumulative = book.map((l) => ({ price: l.price, units: l.units, cumulative: (sum += l.units) })); }
  const ownHourly = store.hourly(ctx.settings.house, itemId, nowSec - ctx.settings.ttlDays * 86_400);
  const usedIn = ctx.recipes.filter((r) => r.reagents.some(([id]) => id === itemId)).slice(0, 30).map((r) => ({ rkey: r.rkey, name: r.name, profession: r.profession }));
  const madeBy = (ctx.producers.get(itemId) ?? []).slice(0, 10).map((r) => ({ rkey: r.rkey, name: r.name, profession: r.profession, skill: r.skill }));
  return {
    item: staticItem ? { itemId, name: staticItem.name_en, nameRu: staticItem.name_ru, icon: staticItem.icon_url ? `/icon/${itemId}` : null, quality: staticItem.quality, cls: staticItem.cls, sub: staticItem.sub, ilvl: staticItem.ilvl, vendorBuy: staticItem.vendor_buy, vendorSell: staticItem.vendor_sell } : null,
    row, flags, freshness: ctx.freshness, snapshotTs: ctx.snapshotTs,
    book: cumulative, bookLoaded: Boolean(book), bookTotalUnits: book ? totalUnits(book) : null, bookMore: detail?.data?.bookMore ?? 0, marketValue15: book ? cheapShareValue(book) : null,
    series: detail?.data?.series ?? [], daily: detail?.data?.daily ?? [], trades: detail?.data?.trades ?? [], method: detail?.data?.method ?? null, detailFetchedAt: detail?.fetchedAt ?? null, detailStale: Boolean(detail?.stale),
    ownHours: ownHourly.length, usedIn, madeBy,
    note: 'Объём продаж — оценка по разности часовых снимков (нижняя граница), не подтверждённые сделки. Исчезновение лота не считается продажей.',
  };
}

export function recipesView(store, nowSec, profession) {
  const ctx = buildContext(store, nowSec);
  const rows = [];
  for (const recipe of ctx.recipes.filter((r) => r.profession === profession)) {
    const elig = eligibility(recipe, ctx.character);
    const productItem = recipe.product ? ctx.items.get(recipe.product) ?? store.item(recipe.product) : null;
    const base = {
      rkey: recipe.rkey, name: recipe.name, product: recipe.product, productName: productItem?.name ?? productItem?.name_en ?? null, productIcon: productItem && (productItem.icon || productItem.icon_url) ? `/icon/${recipe.product}` : null,
      qty: recipe.qty, skill: recipe.skill, yellow: recipe.yellow, grey: recipe.grey, taughtBy: recipe.taughtBy, eligibility: elig, known: ctx.character.knownRecipes.has(recipe.rkey),
      reagents: recipe.reagents.map(([id, qty]) => ({ itemId: id, qty, name: ctx.items.get(id)?.name ?? store.item(id)?.name_en ?? `#${id}` })),
    };
    const evaluation = recipe.product && ctx.freshness.state !== 'none' ? evaluateRecipe(recipe, 1, ctx, { mode: 'screen', allowCraft: false }) : null;
    if (evaluation?.feasible) {
      rows.push({ ...base, feasible: true, cost: evaluation.cashCost, salePrice: evaluation.sale.price, net: evaluation.sale.net, profit: evaluation.profit, roiBps: evaluation.roiBps, soldEstimate: evaluation.sale.liq.soldPerDay, grade: evaluation.sale.liq.grade, precision: evaluation.precision, depositLoss: evaluation.sale.depositLoss });
    } else rows.push({ ...base, feasible: false, reason: evaluation?.reason ?? (recipe.product ? 'нет рыночных данных' : 'рецепт не создаёт предмета') });
  }
  rows.sort((a, b) => (b.feasible - a.feasible) || ((b.profit ?? -Infinity) - (a.profit ?? -Infinity)));
  return { profession, recipes: rows, freshness: ctx.freshness, snapshotTs: ctx.snapshotTs, rules: { feeBps: ctx.settings.ahFeeBps, depositBps: ctx.settings.depositBps }, character: { skill: ctx.character.skills[profession] ?? null, known: ctx.character.knownRecipes.size }, note: 'Расчёт по одной единице. precision=screen: стакан не загружен, цена реагентов и продажи по минимальной цене; точный расчёт партии по стакану в разделе «Возможности».' };
}

export function opportunitiesView(store, nowSec, query = {}) {
  const ctx = buildContext(store, nowSec);
  const capital = ctx.portfolio.cash ?? null;
  const result = findOpportunities(ctx, { capital: query.ignoreCapital === '1' ? null : capital });
  const kinds = query.kind ? String(query.kind).split(',') : null;
  const items = kinds ? result.items.filter((o) => kinds.includes(o.kind)) : result.items;
  return { ...result, items, capital, capitalKnown: capital !== null, characterReady: ctx.character.knownRecipes.size > 0 || Object.keys(ctx.character.skills).length > 0, freshness: ctx.freshness, snapshotTs: ctx.snapshotTs, rules: { feeBps: ctx.settings.ahFeeBps, depositBps: ctx.settings.depositBps, maxVolumeShareBps: ctx.settings.maxVolumeShareBps, minSold24: ctx.settings.minSold24 }, disclaimer: 'Это расчёт по оценкам, а не гарантия прибыли. Объём продаж выведен из снимков, а не подтверждён сделками.' };
}

export function portfolioView(store, nowSec) {
  const ctx = buildContext(store, nowSec);
  const p = ctx.portfolio;
  let inventoryValue = 0;
  let valued = 0;
  let potential = 0;
  const positions = p.inventory.map((pos) => {
    const item = ctx.items.get(pos.itemId) ?? { name: store.item(pos.itemId)?.name_en };
    const v = valuePosition(pos, ctx.rows.get(pos.itemId), ctx.settings);
    if (v.valueNet !== null) { inventoryValue += v.valueNet; valued += 1; }
    const knownValue = v.unitNet !== null ? v.unitNet * pos.knownQty : null;
    const pot = knownValue !== null && pos.knownQty ? knownValue - pos.basisKnown : null;
    if (pot !== null) potential += pot;
    return { ...pos, name: item?.name ?? `#${pos.itemId}`, icon: ctx.items.get(pos.itemId)?.icon || store.item(pos.itemId)?.icon_url ? `/icon/${pos.itemId}` : null, unitNet: v.unitNet, valueNet: v.valueNet, valuation: v.status, potentialProfit: pot };
  });
  const sims = store.sims().map((sim) => ({ ...sim, mark: sim.status === 'open' ? markSimulation(sim, ctx) : null }));
  return {
    cash: p.cash, moneyBase: ctx.character.moneyBase, moneyBaseTs: ctx.character.moneyBaseTs, inventoryValue, inventoryValued: valued, inventoryItems: positions.length,
    potentialProfit: potential, realized: p.realized, positions, byItem: p.byItem, warnings: p.warnings,
    entries: store.ledger().map((e) => ({ id: e.id, ts: e.ts, type: e.type, itemId: e.item_id, qty: e.qty, totalCopper: e.total_copper, feeCopper: e.fee_copper, rkey: e.rkey, sessionId: e.session_id, basisKnown: e.basis_known === 1, note: e.note, ...(p.entries.find((x) => x.id === e.id) ?? {}) })).reverse(),
    simulations: sims, freshness: ctx.freshness,
    note: 'Реализованная прибыль считается только по проданным единицам. Непроданный инвентарь — потенциал по рыночной оценке и в реализованную прибыль не входит. Результаты симуляции учитываются отдельно.',
  };
}

export function overviewView(store, collector, nowSec) {
  const ctx = buildContext(store, nowSec);
  const portfolio = portfolioView(store, nowSec);
  const op = findOpportunities(ctx, { capital: ctx.portfolio.cash ?? null });
  const equityNow = portfolio.cash !== null ? portfolio.cash + portfolio.inventoryValue : null;
  const capitalPoints = store.capitalPoints();
  const equityPoints = store.equityPoints(nowSec - ctx.settings.ttlDays * 86_400);
  return {
    status: statusView(store, collector, nowSec),
    capital: { cash: portfolio.cash, inventoryValue: portfolio.inventoryValue, equity: equityNow, realizedNet: portfolio.realized.net, potentialProfit: portfolio.potentialProfit, inventoryItems: portfolio.inventoryItems },
    dynamics: { cash: capitalPoints, equity: equityPoints.map((e) => ({ ts: e.ts, equity: (e.cash ?? 0) + (e.inventory_market ?? 0), cash: e.cash, inventory: e.inventory_market })) },
    opportunities: { enabled: op.enabled, reason: op.reason, top: op.items.slice(0, 5), total: op.items.length, needsBooks: op.needsBooks.length },
    simulations: portfolio.simulations.filter((s) => s.status === 'open').length,
    character: characterView(store, nowSec, ctx),
  };
}

export function characterView(store, nowSec, ctx = buildContext(store, nowSec)) {
  const c = store.character();
  return {
    ...CHARACTER, level: c.level, skills: c.skills, money: ctx.portfolio.cash, moneyBase: c.moneyBase, moneyBaseTs: c.moneyBaseTs, knownRecipes: c.knownRecipes, updatedAt: c.updatedAt,
    professions: PROFESSIONS, inventory: ctx.portfolio.inventory.map((p) => ({ ...p, name: ctx.items.get(p.itemId)?.name ?? store.item(p.itemId)?.name_en ?? `#${p.itemId}` })),
  };
}

export function sessionsView(store, nowSec, profession) {
  const ctx = buildContext(store, nowSec);
  const sessions = store.sessions(profession).map((s) => ({ ...s, items: s.items.map((i) => ({ ...i, name: ctx.items.get(i.itemId)?.name ?? store.item(i.itemId)?.name_en ?? `#${i.itemId}`, icon: store.item(i.itemId)?.icon_url ? `/icon/${i.itemId}` : null })) }));
  return { profession, sessions, stats: sessionStats(sessions), note: 'Золото в час считается только по вашим замерам. «Фактически» — выручка, которую вы ввели после продажи; «по рынку» — оценка добычи по ценам на момент записи.' };
}

export { medianOf };
