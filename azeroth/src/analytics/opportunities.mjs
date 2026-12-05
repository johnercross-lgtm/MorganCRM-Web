import { afterBuying, buyCost, unitsAtOrBelow } from './book.mjs';
import { bestCount, eligibility, evaluateRecipe, itemName, sellOutcome } from './craft.mjs';
import { liquidity, priceFlags } from './prices.mjs';
import { floorDiv, formatCopper, ratioBps } from '../money.mjs';

const PROFESSIONS_WITH_RECIPES = ['tailoring', 'cooking'];
const pct = (bps) => (bps === null || bps === undefined ? '—' : `${(bps / 100).toFixed(1).replace('.', ',')}%`);
const units = (n) => (n ?? 0).toLocaleString('ru-RU');
const needBook = (set, ctx, itemId) => { if (itemId && !ctx.books.get(itemId)?.length) set.add(itemId); };

function recipeOpportunity(recipe, ctx, capital, { allowCraft }) {
  const elig = eligibility(recipe, ctx.character);
  const best = bestCount(recipe, ctx, { capital, allowCraft });
  if (!best.count) return { skipped: best };
  const e = best.evaluation;
  const crafted = e.acquisitions.flatMap((a) => a.parts.filter((p) => p.source === 'craft'));
  const product = itemName(ctx, recipe.product);
  const steps = [];
  for (const a of e.acquisitions) {
    for (const p of a.parts) {
      if (p.source === 'inventory') steps.push(`Взять из инвентаря ${units(p.units)} × ${itemName(ctx, a.itemId)}`);
      else if (p.source === 'book') steps.push(`Купить ${units(p.units)} × ${itemName(ctx, a.itemId)} по стакану за ${formatCopper(p.cost)} (в среднем ${formatCopper(p.avg)} за шт.)`);
      else if (p.source === 'vendor') steps.push(`Купить у вендора ${units(p.units)} × ${itemName(ctx, a.itemId)} за ${formatCopper(p.cost)}`);
      else if (p.source === 'craft') steps.push(`Изготовить ${units(p.crafts)} × «${p.recipe}» из сырья за ${formatCopper(p.cost)}`);
    }
  }
  steps.push(`Изготовить ${units(e.count)} × «${recipe.name}» (${units(e.outputUnits)} шт.)`);
  steps.push(`Выставить ${units(e.outputUnits)} × ${product} по ${formatCopper(e.sale.price)}`);
  const explanation = `По «${recipe.name}» на ${units(e.count)} изготовлений нужно ${formatCopper(e.capital)} наличными. После продажи по ${formatCopper(e.sale.price)} за штуку и комиссии аукциона ${pct(ctx.settings.ahFeeBps)} чистая выручка ${formatCopper(e.sale.net)}, ожидаемая потеря залога ${formatCopper(e.sale.depositLoss)}, прибыль ${formatCopper(e.profit)} (${pct(e.roiBps)}). Объём продаж (оценка, нижняя граница): ${units(e.sale.liq.soldPerDay)} шт. за сутки; партия не больше ${pct(ctx.settings.maxVolumeShareBps)} от него.`;
  return {
    opportunity: {
      id: `${crafted.length ? 'chain' : 'recipe'}:${recipe.rkey}`, kind: crafted.length ? 'chain' : 'recipe', profession: recipe.profession, title: recipe.name, itemId: recipe.product,
      eligibility: elig, capitalCopper: e.capital, profitCopper: e.profit, roiBps: e.roiBps, grossCopper: e.sale.gross, feeCopper: e.sale.fee, depositLossCopper: e.sale.depositLoss,
      depth: { unitsWithin5pct: ctx.rows.get(recipe.product)?.depth5 ?? null, unitsAhead: e.sale.aheadUnits }, soldPerDay: e.sale.liq.soldPerDay,
      count: e.count, outputUnits: e.outputUnits, risks: [...new Set(e.risks)], steps, explanation, precision: e.precision,
      spec: { type: 'recipe', rkey: recipe.rkey, count: e.count, allowCraft }, chain: crafted.length ? crafted.map((c) => c.recipe) : null,
    },
  };
}

/** Buy cheap units now, sell at a typical price: used for both "below history" and "below the current median". */
function resaleOpportunity(itemId, kind, referencePrice, referenceLabel, ctx, capital) {
  const row = ctx.rows.get(itemId);
  const book = ctx.books.get(itemId);
  if (!row || !book?.length) return null;
  const s = ctx.settings;
  const limit = floorDiv(referencePrice * (10_000 - (kind === 'undervalued' ? s.undervaluedBps : s.resaleBps)), 10_000);
  const cheapUnits = unitsAtOrBelow(book, limit);
  if (cheapUnits < s.minCheapUnits) return { skipped: `мало выгодных единиц в стакане (${cheapUnits})` };
  const liq = liquidity(row, s);
  const volumeUnits = liq.soldPerDay === null ? 0 : floorDiv(liq.soldPerDay * s.horizonDays * s.maxVolumeShareBps, 10_000);
  let qty = Math.min(cheapUnits, volumeUnits);
  if (qty < 1) return { skipped: 'доля от оценочного дневного объёма меньше одной единицы' };
  let bought = buyCost(book, qty);
  if (capital !== null && bought.cost > capital) {
    let lo = 0; let hi = qty;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (buyCost(book, mid).cost <= capital) lo = mid; else hi = mid - 1; }
    qty = lo;
    if (qty < 1) return { skipped: 'не хватает капитала' };
    bought = buyCost(book, qty);
  }
  const mine = { ...ctx, books: new Map([...ctx.books, [itemId, afterBuying(book, qty)]]) };
  const sale = sellOutcome(itemId, qty, mine);
  if (!sale.ok) return { skipped: sale.reason };
  const profit = sale.net - bought.cost - sale.depositLoss;
  const flags = priceFlags(row, s);
  const risks = ['объём продаж лишь оценка по снимкам, а не подтверждённые сделки', 'цена может вернуться не сразу: возможна длительная продажа'];
  if (flags.outlier === 'low') risks.push('минимальная цена похожа на единичный лот');
  if (kind === 'undervalued') risks.push('история короткая: рынок открылся недавно, «норма» может быть неустойчивой');
  if (bought.avgPrice > row.ask) risks.push(`партия дороже минимальной цены на ${pct(ratioBps(bought.avgPrice - row.ask, row.ask))} (глубина стакана)`);
  const name = itemName(ctx, itemId);
  const explanation = `Цена ${name} (${formatCopper(row.ask)}) ниже ${referenceLabel} (${formatCopper(referencePrice)}). В стакане ${units(cheapUnits)} шт. дешевле ${formatCopper(limit)}; партия ${units(qty)} шт. обойдётся в ${formatCopper(bought.cost)} (в среднем ${formatCopper(bought.avgPrice)}). Продажа по ${formatCopper(sale.price)}: чистая выручка ${formatCopper(sale.net)} после комиссии ${pct(s.ahFeeBps)}, прибыль ${formatCopper(profit)} (${pct(ratioBps(profit, bought.cost))}).`;
  return {
    opportunity: {
      id: `${kind}:${itemId}`, kind, title: name, itemId, eligibility: null, capitalCopper: bought.cost, profitCopper: profit, roiBps: ratioBps(profit, bought.cost),
      grossCopper: sale.gross, feeCopper: sale.fee, depositLossCopper: sale.depositLoss, depth: { unitsWithin5pct: row.depth5 ?? null, cheapUnits, levelsUsed: bought.levelsUsed },
      soldPerDay: liq.soldPerDay, count: qty, outputUnits: qty, risks,
      steps: [`Купить ${units(qty)} × ${name} по стакану за ${formatCopper(bought.cost)}`, `Выставить ${units(qty)} × ${name} по ${formatCopper(sale.price)}`],
      explanation, precision: 'book', spec: { type: 'resale', itemId, qty, referencePrice },
    },
  };
}

function vendorOpportunity(itemId, ctx, capital) {
  const row = ctx.rows.get(itemId);
  const vendor = ctx.items.get(itemId)?.vendorBuy;
  const book = ctx.books.get(itemId);
  if (!row || !vendor || !book?.length) return null;
  const liq = liquidity(row, ctx.settings);
  let qty = liq.soldPerDay === null ? 0 : floorDiv(liq.soldPerDay * ctx.settings.horizonDays * ctx.settings.maxVolumeShareBps, 10_000);
  if (capital !== null) qty = Math.min(qty, floorDiv(capital, vendor));
  if (qty < 1) return null;
  const sale = sellOutcome(itemId, qty, ctx);
  if (!sale.ok) return null;
  const cost = vendor * qty;
  const profit = sale.net - cost - sale.depositLoss;
  const name = itemName(ctx, itemId);
  return {
    opportunity: {
      id: `vendor:${itemId}`, kind: 'vendor_flip', title: name, itemId, eligibility: null, capitalCopper: cost, profitCopper: profit, roiBps: ratioBps(profit, cost),
      grossCopper: sale.gross, feeCopper: sale.fee, depositLossCopper: sale.depositLoss, depth: { unitsWithin5pct: row.depth5 ?? null }, soldPerDay: liq.soldPerDay,
      count: qty, outputUnits: qty, risks: ['запас у вендора может быть ограничен', 'объём продаж лишь оценка по снимкам, а не подтверждённые сделки'],
      steps: [`Купить у вендора ${units(qty)} × ${name} по ${formatCopper(vendor)}`, `Выставить на аукцион по ${formatCopper(sale.price)}`],
      explanation: `Вендор продаёт ${name} по ${formatCopper(vendor)}, а на аукционе реалистичная цена ${formatCopper(sale.price)}. Партия ${units(qty)} шт.: затраты ${formatCopper(cost)}, чистая выручка ${formatCopper(sale.net)}, прибыль ${formatCopper(profit)} (${pct(ratioBps(profit, cost))}).`,
      precision: 'book', spec: { type: 'vendor', itemId, qty },
    },
  };
}

/**
 * The deterministic engine. Two phases so that it never loops over thousands of order books: a cheap screen over the whole market,
 * then a full calculation, from the order book, for a short list. Items that need a book before they can be priced are returned in
 * `needsBooks` so the collector can fetch them, one at a time, within the source's limits. With stale data it produces nothing.
 */
const UNUSUAL_ROI_BPS = 50_000; // 500 %

const memo = new WeakMap();

export function findOpportunities(ctx, { capital = null } = {}) {
  let byCapital = memo.get(ctx);
  if (!byCapital) { byCapital = new Map(); memo.set(ctx, byCapital); }
  if (!byCapital.has(capital)) byCapital.set(capital, computeOpportunities(ctx, { capital }));
  return byCapital.get(capital);
}

function computeOpportunities(ctx, { capital = null } = {}) {
  const s = ctx.settings;
  if (!ctx.freshness.live) return { enabled: false, reason: ctx.freshness.message, items: [], needsBooks: [], skipped: [], counts: {} };

  const needsBooks = new Set();
  const found = [];
  const skipped = [];

  // 1. recipes (and chains) of the crafting professions
  const screened = [];
  for (const recipe of ctx.recipes.filter((r) => PROFESSIONS_WITH_RECIPES.includes(r.profession) && r.product)) {
    if (!eligibility(recipe, ctx.character).usable) continue;
    const row = ctx.rows.get(recipe.product);
    if (!row || !liquidity(row, s).ok) continue;
    const screen = evaluateRecipe(recipe, 1, ctx, { mode: 'screen', allowCraft: true });
    if (screen.feasible && screen.profit > 0) screened.push({ recipe, score: screen.profit * Math.min(liquidity(row, s).soldPerDay, 50) });
  }
  screened.sort((a, b) => b.score - a.score);
  for (const { recipe } of screened.slice(0, Math.max(6, Math.floor(s.maxCandidates / 4)))) {
    let blocked = false;
    for (const [reagent] of recipe.reagents) {
      if (!ctx.books.get(reagent)?.length && !ctx.inventory.get(reagent)) { needBook(needsBooks, ctx, reagent); blocked = true; }
    }
    needBook(needsBooks, ctx, recipe.product);
    if (blocked || !ctx.books.get(recipe.product)?.length) continue;
    const plain = recipeOpportunity(recipe, ctx, capital, { allowCraft: false });
    const chain = recipeOpportunity(recipe, ctx, capital, { allowCraft: true });
    const pick = chain.opportunity && (!plain.opportunity || chain.opportunity.profitCopper > plain.opportunity.profitCopper * 1.05) ? chain : plain;
    if (pick.opportunity && pick.opportunity.profitCopper > 0) found.push(pick.opportunity);
    else skipped.push({ id: `recipe:${recipe.rkey}`, title: recipe.name, reason: (plain.skipped ?? chain.skipped)?.reason ?? 'нет прибыли по стакану' });
  }

  // 2. undervalued items and plain resale
  const candidates = [];
  for (const [itemId, row] of ctx.rows) {
    const liq = liquidity(row, s);
    if (!liq.ok || !row.ask) continue;
    const flags = priceFlags(row, s);
    const hist = ctx.history.get(itemId);
    const historyMedian = hist && hist.days >= s.minHistoryDays ? hist.medianOfMed : null;
    if (historyMedian && row.ask * 10_000 <= historyMedian * (10_000 - s.undervaluedBps)) {
      candidates.push({ itemId, kind: 'undervalued', ref: historyMedian, label: `исторической медианы за ${hist.days} дн.`, score: (historyMedian - row.ask) * Math.min(liq.soldPerDay, 100) });
    } else if (flags.median && row.ask * 10_000 <= flags.median * (10_000 - s.resaleBps)) {
      candidates.push({ itemId, kind: 'resale', ref: flags.median, label: 'текущей медианы', score: (flags.median - row.ask) * Math.min(liq.soldPerDay, 100) });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  for (const c of candidates.slice(0, Math.max(8, Math.floor(s.maxCandidates / 3)))) {
    if (!ctx.books.get(c.itemId)?.length) { needBook(needsBooks, ctx, c.itemId); continue; }
    const result = resaleOpportunity(c.itemId, c.kind, c.ref, c.label, ctx, capital);
    if (result?.opportunity && result.opportunity.profitCopper > 0) found.push(result.opportunity);
    else if (result?.skipped) skipped.push({ id: `${c.kind}:${c.itemId}`, title: itemName(ctx, c.itemId), reason: result.skipped });
  }

  // 3. vendor -> auction house
  const vendorCandidates = [];
  for (const [itemId, row] of ctx.rows) {
    const vendor = ctx.items.get(itemId)?.vendorBuy;
    if (!vendor || !row.median || !liquidity(row, s).ok) continue;
    if (row.median > vendor * 1.15) vendorCandidates.push({ itemId, score: (row.median - vendor) * Math.min(row.vol24 ?? 0, 100) });
  }
  vendorCandidates.sort((a, b) => b.score - a.score);
  for (const c of vendorCandidates.slice(0, Math.max(4, Math.floor(s.maxCandidates / 6)))) {
    if (!ctx.books.get(c.itemId)?.length) { needBook(needsBooks, ctx, c.itemId); continue; }
    const r = vendorOpportunity(c.itemId, ctx, capital);
    if (r?.opportunity && r.opportunity.profitCopper > 0) found.push(r.opportunity);
  }

  // An unusually high return is more often a data quirk (a missing reagent, a one-off price) than a free lunch: say so on the offer itself.
  for (const o of found) {
    if (o.roiBps !== null && o.roiBps > UNUSUAL_ROI_BPS) o.risks.unshift(`Необычно высокая рентабельность (${Math.round(o.roiBps / 100)}%): сверьте цены и состав рецепта в игре, прежде чем доверять расчёту`);
  }
  found.sort((a, b) => b.profitCopper - a.profitCopper);
  const counts = found.reduce((acc, o) => ({ ...acc, [o.kind]: (acc[o.kind] ?? 0) + 1 }), {});
  return { enabled: true, reason: null, items: found.slice(0, 100), needsBooks: [...needsBooks].slice(0, s.maxCandidates * 2), skipped: skipped.slice(0, 50), counts };
}
