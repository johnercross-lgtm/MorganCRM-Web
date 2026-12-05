import { auctionFee, ceilDiv, floorDiv, netOfFee, ratioBps, shareOf } from '../money.mjs';
import { buyCost, sellPlan } from './book.mjs';
import { liquidity, priceFlags } from './prices.mjs';

export const itemName = (ctx, id) => ctx.items.get(id)?.name ?? `#${id}`;

/** Can the character make this recipe? Nothing is assumed: a missing skill or an empty recipe list says so. */
export function eligibility(recipe, character) {
  if (character.knownRecipes?.has(recipe.rkey)) return { state: 'known', usable: true, note: 'рецепт отмечен как известный' };
  const skill = character.skills?.[recipe.profession] ?? null;
  const noCharacterData = skill === null && !(character.knownRecipes?.size > 0);
  if (noCharacterData) return { state: 'unknown_character', usable: true, note: 'навык и рецепты не указаны: расчёт справочный' };
  if (skill !== null && recipe.skill !== null && recipe.skill > skill) return { state: 'skill_too_low', usable: false, note: `нужен навык ${recipe.skill}, у вас ${skill}` };
  if ((recipe.taughtBy ?? []).length === 0) return { state: 'trainer_possible', usable: skill !== null, note: skill !== null ? 'обычно учит тренер: отметьте рецепт как известный' : 'навык не указан' };
  return { state: 'needs_recipe_item', usable: false, note: 'нужен предмет-рецепт (не отмечен как известный)' };
}

function inventoryUnitValue(ctx, itemId, bps) {
  const row = ctx.rows.get(itemId);
  const ref = row ? priceFlags(row, ctx.settings).reference : null;
  return ref ? netOfFee(ref, bps) : 0;
}

/**
 * Cost of getting `qty` units of an item: first from the inventory (no cash, but valued at what it would sell for),
 * then the cheaper of a vendor and the auction house, the latter walking the ORDER BOOK level by level.
 * With `allowCraft` an intermediate can be made instead (tailoring: cloth -> bolt), two levels deep at most.
 * Without a loaded book the result is `needs_book` (or, in `screen` mode, a single-unit-price estimate marked as such).
 */
export function acquire(itemId, qty, ctx, { allowCraft = false, depth = 0, mode = 'book', stack = new Set() } = {}) {
  const bps = ctx.settings.ahFeeBps;
  const parts = [];
  let remaining = qty;
  let cashCost = 0;
  let economicCost = 0;

  const have = Math.min(ctx.inventory.get(itemId) ?? 0, remaining);
  if (have > 0) {
    parts.push({ source: 'inventory', units: have, cost: 0 });
    economicCost += have * inventoryUnitValue(ctx, itemId, bps);
    remaining -= have;
  }
  if (remaining === 0) return { itemId, qty, status: 'ok', fromInventory: have, cashCost, economicCost, parts, approx: false };

  const options = [];
  const vendorPrice = ctx.items.get(itemId)?.vendorBuy ?? null;
  if (vendorPrice) options.push({ source: 'vendor', cost: vendorPrice * remaining, units: remaining, avg: vendorPrice });
  const book = ctx.books.get(itemId);
  let approx = false;
  let needsBook = false;
  if (book?.length) {
    const bought = buyCost(book, remaining);
    if (bought.shortfall === 0) options.push({ source: 'book', cost: bought.cost, units: remaining, avg: bought.avgPrice, levels: bought.levelsUsed });
  } else if (mode === 'screen') {
    const ask = ctx.rows.get(itemId)?.ask;
    if (ask) { options.push({ source: 'ask_estimate', cost: ask * remaining, units: remaining, avg: ask }); approx = true; }
  } else if (ctx.rows.get(itemId)?.ask) {
    needsBook = true;
  }
  if (allowCraft && depth < 2) {
    for (const recipe of ctx.producers.get(itemId) ?? []) {
      if (stack.has(recipe.rkey) || !ctx.canUse(recipe)) continue;
      const crafts = ceilDiv(remaining, recipe.qty);
      let total = 0;
      let ok = true;
      const inputs = [];
      for (const [reagent, need] of recipe.reagents) {
        const sub = acquire(reagent, need * crafts, ctx, { allowCraft: true, depth: depth + 1, mode, stack: new Set([...stack, recipe.rkey]) });
        if (sub.status !== 'ok' && sub.status !== 'approx') { ok = false; break; }
        total += sub.cashCost;
        inputs.push(sub);
      }
      if (ok) options.push({ source: 'craft', cost: total, units: crafts * recipe.qty, avg: ceilDiv(total, crafts * recipe.qty), recipe: recipe.name, rkey: recipe.rkey, crafts, inputs });
    }
  }
  if (!options.length) return { itemId, qty, status: needsBook ? 'needs_book' : (book?.length ? 'shortfall' : 'unavailable'), fromInventory: have, cashCost, economicCost, parts, approx };
  const best = options.reduce((a, b) => (b.cost < a.cost ? b : a));
  parts.push(best);
  cashCost += best.cost;
  economicCost += best.cost;
  return { itemId, qty, status: approx ? 'approx' : 'ok', fromInventory: have, cashCost, economicCost, parts, approx };
}

/** What `units` of a product would fetch: a book-based listing price, the fee and the expected deposit loss. */
export function sellOutcome(productId, units, ctx, { mode = 'book' } = {}) {
  const row = ctx.rows.get(productId);
  if (!row) return { ok: false, reason: 'нет рыночных данных по продукту' };
  const flags = priceFlags(row, ctx.settings);
  const liq = liquidity(row, ctx.settings);
  const book = ctx.books.get(productId);
  const cap = flags.median ?? flags.ask;
  if (!cap) return { ok: false, reason: 'нет цены продукта' };
  const maxUnits = liq.soldPerDay === null ? 0 : floorDiv(liq.soldPerDay * ctx.settings.horizonDays * ctx.settings.maxVolumeShareBps, 10_000);
  let price;
  let ahead = 0;
  let precision = 'book';
  if (book?.length) {
    const plan = sellPlan(book, { soldPerDay: liq.soldPerDay, qty: units, horizonDays: ctx.settings.horizonDays, cap });
    if (!plan) return { ok: false, reason: 'партия слишком велика для оценочного объёма продаж', maxUnits, liq, flags };
    price = plan.price; ahead = plan.aheadUnits;
  } else if (mode === 'screen') {
    price = Math.min(flags.ask ?? cap, cap); precision = 'screen';
  } else {
    return { ok: false, reason: 'стакан продукта не загружен', needsBook: true, liq, flags };
  }
  const gross = price * units;
  const fee = auctionFee(gross, ctx.settings.ahFeeBps);
  const vendorSell = ctx.items.get(productId)?.vendorSell ?? 0;
  const depositPerUnit = shareOf(vendorSell, ctx.settings.depositBps, 'ceil');
  const capacity = liq.soldPerDay === null ? 0 : floorDiv(liq.soldPerDay * ctx.settings.horizonDays, 1);
  const saleBps = precision === 'book' && ahead + units > 0 ? Math.min(10_000, floorDiv(capacity * 10_000, ahead + units)) : 5_000;
  const depositLoss = depositPerUnit * units - shareOf(depositPerUnit * units, saleBps, 'floor');
  return { ok: true, price, units, gross, fee, net: gross - fee, depositLoss, aheadUnits: ahead, maxUnits, liq, flags, precision, saleBps };
}

function reagentRisks(acquisitions, ctx) {
  const risks = [];
  for (const a of acquisitions) {
    const book = a.parts.find((p) => p.source === 'book');
    const ask = ctx.rows.get(a.itemId)?.ask;
    if (book && ask && book.avg > ask) {
      const impact = ratioBps(book.avg - ask, ask);
      if (impact >= 1000) risks.push(`${itemName(ctx, a.itemId)}: покупка партии дороже минимальной цены на ${(impact / 100).toFixed(1)}% (глубина стакана)`);
    }
    if (a.parts.some((p) => p.source === 'vendor')) risks.push(`${itemName(ctx, a.itemId)}: цена у вендора, запас может быть ограничен`);
    if (a.parts.some((p) => p.source === 'craft')) risks.push(`${itemName(ctx, a.itemId)}: промежуточный продукт изготавливается самостоятельно (нужен рецепт и навык)`);
    if (ctx.rows.get(a.itemId) && priceFlags(ctx.rows.get(a.itemId), ctx.settings).outlier === 'low') risks.push(`${itemName(ctx, a.itemId)}: минимальная цена похожа на единичный лот`);
  }
  return risks;
}

/**
 * Cost, revenue, profit and return of `count` crafts of one recipe, from the order books. All in whole copper.
 * profit = net sale (after the auction cut) − economic cost of the reagents − expected deposit loss.
 * Capital is the cash that has to be paid; reagents already in the inventory need no cash but are valued at what they would sell for.
 */
export function evaluateRecipe(recipe, count, ctx, { allowCraft = false, mode = 'book' } = {}) {
  const acquisitions = [];
  for (const [reagent, need] of recipe.reagents) {
    const a = acquire(reagent, need * count, ctx, { allowCraft, mode });
    if (a.status !== 'ok' && a.status !== 'approx') return { feasible: false, reason: a.status === 'needs_book' ? 'стакан реагента не загружен' : 'реагента не хватает на аукционе', needsBook: a.status === 'needs_book' ? reagent : null, itemId: reagent };
    acquisitions.push(a);
  }
  if (!recipe.product) return { feasible: false, reason: 'рецепт не создаёт предмета' };
  const outputUnits = count * recipe.qty;
  const sale = sellOutcome(recipe.product, outputUnits, ctx, { mode });
  if (!sale.ok) return { feasible: false, reason: sale.reason, needsBook: sale.needsBook ? recipe.product : null, itemId: recipe.product, maxUnits: sale.maxUnits };
  const cashCost = acquisitions.reduce((s, a) => s + a.cashCost, 0);
  const economicCost = acquisitions.reduce((s, a) => s + a.economicCost, 0);
  const profit = sale.net - economicCost - sale.depositLoss;
  const risks = reagentRisks(acquisitions, ctx);
  if (sale.liq.grade === 'low') risks.push('низкая оценочная ликвидность продукта');
  if (sale.flags.outlier) risks.push(`минимальная цена продукта ${sale.flags.outlier === 'low' ? 'похожа на единичный лот' : 'завышена'}: цена продажи берётся не выше медианы`);
  risks.push('объём продаж лишь оценка по снимкам, а не подтверждённые сделки');
  return {
    feasible: true, count, outputUnits, acquisitions, cashCost, economicCost, sale, profit, roiBps: ratioBps(profit, economicCost),
    capital: cashCost, precision: sale.precision === 'screen' || acquisitions.some((a) => a.approx) ? 'screen' : 'book', risks,
  };
}

/** Largest number of crafts that is feasible, fits the volume cap and the capital. Monotone, so a binary search works. */
export function bestCount(recipe, ctx, { capital = null, allowCraft = false, mode = 'book' } = {}) {
  const liq = ctx.rows.get(recipe.product) ? liquidity(ctx.rows.get(recipe.product), ctx.settings) : null;
  if (!liq || liq.soldPerDay === null) return { count: 0, reason: 'нет оценки продаж продукта' };
  const volumeUnits = floorDiv(liq.soldPerDay * ctx.settings.horizonDays * ctx.settings.maxVolumeShareBps, 10_000);
  const maxCount = Math.min(floorDiv(volumeUnits, recipe.qty), 500);
  if (maxCount < 1) return { count: 0, reason: 'доля от оценочного дневного объёма меньше одной партии' };
  const fits = (n) => {
    const e = evaluateRecipe(recipe, n, ctx, { allowCraft, mode });
    return e.feasible && (capital === null || e.capital <= capital) ? e : null;
  };
  if (!fits(1)) {
    const one = evaluateRecipe(recipe, 1, ctx, { allowCraft, mode });
    return { count: 0, reason: one.feasible ? 'не хватает капитала даже на одну партию' : one.reason, needsBook: one.needsBook ?? null };
  }
  let low = 1;
  let high = maxCount;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid; else high = mid - 1;
  }
  return { count: low, evaluation: fits(low) };
}
