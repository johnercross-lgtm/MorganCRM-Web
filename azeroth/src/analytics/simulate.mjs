import { buyCost } from './book.mjs';
import { evaluateRecipe, sellOutcome } from './craft.mjs';

/**
 * Paper trading: a position is recorded at the cost the order books gave at that moment; nothing is bought.
 * Marking it to market later uses the current books. Simulated results never enter the real ledger or realized profit.
 */
export function openSimulation(opportunity, ctx) {
  const spec = opportunity.spec;
  let entryCost;
  let outputs;
  if (spec.type === 'recipe') {
    const recipe = ctx.recipes.find((r) => r.rkey === spec.rkey);
    const e = recipe && evaluateRecipe(recipe, spec.count, ctx, { allowCraft: spec.allowCraft });
    if (!e?.feasible) return { ok: false, reason: e?.reason ?? 'рецепт не найден' };
    entryCost = e.cashCost; outputs = [{ itemId: recipe.product, units: e.outputUnits }];
  } else if (spec.type === 'resale') {
    const book = ctx.books.get(spec.itemId);
    if (!book?.length) return { ok: false, reason: 'стакан не загружен' };
    const bought = buyCost(book, spec.qty);
    if (bought.shortfall) return { ok: false, reason: 'в стакане меньше единиц, чем в партии' };
    entryCost = bought.cost; outputs = [{ itemId: spec.itemId, units: spec.qty }];
  } else if (spec.type === 'vendor') {
    const vendor = ctx.items.get(spec.itemId)?.vendorBuy;
    if (!vendor) return { ok: false, reason: 'нет цены вендора' };
    entryCost = vendor * spec.qty; outputs = [{ itemId: spec.itemId, units: spec.qty }];
  } else return { ok: false, reason: 'неизвестный тип предложения' };
  return { ok: true, kind: opportunity.kind, title: opportunity.title, spec: { ...spec, outputs, expected: { profit: opportunity.profitCopper, capital: opportunity.capitalCopper } }, entryCost, entrySnapshotTs: ctx.snapshotTs };
}

/** Net proceeds today of the outputs of a simulated position (after the auction cut), or null when it cannot be priced. */
export function markSimulation(sim, ctx) {
  let net = 0;
  for (const out of sim.spec.outputs ?? []) {
    const sale = sellOutcome(out.itemId, out.units, ctx);
    if (!sale.ok) return { ok: false, reason: sale.reason };
    net += sale.net - sale.depositLoss;
  }
  return { ok: true, exitNet: net, pnl: net - sim.entryCost };
}
