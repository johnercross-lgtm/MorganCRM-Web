import { auctionFee, floorDiv, netOfFee } from '../money.mjs';
import { liquidity, priceFlags } from './prices.mjs';

/**
 * The user's own ledger replayed into inventory lots (FIFO) and realized results.
 *
 * Rules (all in whole copper):
 *  - Realized profit only comes from SOLD units: net proceeds (after the auction cut) minus the basis of exactly those units.
 *    Unsold goods never count as realized profit; they are "potential" and valued separately at market prices.
 *  - A lot has a known basis (bought, crafted from known lots, looted = 0 as free) or an unknown one (a manual inventory
 *    correction with no cost). Units with an unknown basis are NOT counted in realized profit: it would be invented.
 *  - Expenses, lost deposits and extra fees reduce realized profit.
 *  - Cash = money entered by hand (base) + cash flows of entries after that moment.
 */
export function replay(entries, recipesByKey = new Map(), { feeBps = 500, moneyBase = null, moneyBaseTs = null } = {}) {
  const lots = new Map();
  const warnings = [];
  const byItem = new Map();
  let sellProfit = 0;
  let unknownBasisProceeds = 0;
  let expenses = 0;
  let depositLost = 0;
  let extraFees = 0;
  let cashFlow = 0;
  let proceeds = 0;
  const perEntry = [];

  const lotsOf = (id) => { if (!lots.has(id)) lots.set(id, []); return lots.get(id); };
  const stat = (id) => { if (!byItem.has(id)) byItem.set(id, { itemId: id, bought: 0, boughtCost: 0, sold: 0, proceeds: 0, basisSold: 0, profit: 0, looted: 0 }); return byItem.get(id); };

  /** Remove `qty` units FIFO. Returns what was consumed: basis of known units, units with unknown basis, units missing from the inventory. */
  function consume(id, qty) {
    const list = lotsOf(id);
    let need = qty;
    let basisKnown = 0;
    let knownUnits = 0;
    let unknownUnits = 0;
    while (need > 0 && list.length) {
      const lot = list[0];
      const take = Math.min(lot.qty, need);
      const basis = take === lot.qty ? lot.basis : floorDiv(lot.basis * take, lot.qty);
      if (lot.known) { basisKnown += basis; knownUnits += take; } else unknownUnits += take;
      lot.qty -= take; lot.basis -= basis; need -= take;
      if (lot.qty === 0) list.shift();
    }
    return { basisKnown, knownUnits, unknownUnits, missing: need };
  }

  for (const e of entries) {
    const qty = e.qty ?? 0;
    const total = e.total_copper ?? e.totalCopper ?? 0;
    const feeGiven = e.fee_copper ?? e.feeCopper ?? null;
    const itemId = e.item_id ?? e.itemId ?? null;
    const known = (e.basis_known ?? (e.basisKnown === false ? 0 : 1)) !== 0;
    const note = { id: e.id, type: e.type };
    switch (e.type) {
      case 'buy':
        lotsOf(itemId).push({ qty, basis: total, known: true });
        cashFlow -= total; stat(itemId).bought += qty; stat(itemId).boughtCost += total;
        break;
      case 'loot':
        lotsOf(itemId).push({ qty, basis: 0, known: true });
        stat(itemId).looted += qty;
        break;
      case 'adjust':
        if (qty > 0) lotsOf(itemId).push({ qty, basis: known ? total : 0, known });
        else if (qty < 0) { const c = consume(itemId, -qty); if (c.missing) warnings.push(`Корректировка #${e.id}: в журнале нет ${c.missing} шт. (предмет ${itemId})`); }
        break;
      case 'sell': {
        const fee = feeGiven ?? auctionFee(total, feeBps);
        const net = total - fee;
        const c = consume(itemId, qty);
        if (c.missing) warnings.push(`Продажа #${e.id}: в журнале не хватает ${c.missing} шт. (предмет ${itemId}); они учтены как единицы без базисной стоимости`);
        const unknownUnits = c.unknownUnits + c.missing;
        const knownPart = qty > 0 ? floorDiv(net * c.knownUnits, qty) : 0;
        const profit = knownPart - c.basisKnown;
        sellProfit += profit; unknownBasisProceeds += net - knownPart; proceeds += net; cashFlow += net;
        const st = stat(itemId); st.sold += qty; st.proceeds += net; st.basisSold += c.basisKnown; st.profit += profit;
        Object.assign(note, { net, fee, feeDefaulted: feeGiven === null, profit, unknownUnits });
        break;
      }
      case 'craft': {
        const recipe = recipesByKey.get(e.rkey);
        if (!recipe) { warnings.push(`Производство #${e.id}: рецепт ${e.rkey} не найден`); break; }
        let basis = e.total_copper ?? 0; let allKnown = true;
        for (const [reagent, need] of recipe.reagents) {
          const c = consume(reagent, need * qty);
          basis += c.basisKnown;
          if (c.unknownUnits || c.missing) { allKnown = false; if (c.missing) warnings.push(`Производство #${e.id}: не хватает ${c.missing} шт. реагента ${reagent}`); }
        }
        if (recipe.product) lotsOf(recipe.product).push({ qty: recipe.qty * qty, basis, known: allKnown });
        break;
      }
      case 'expense': expenses += total; cashFlow -= total; break;
      case 'deposit_lost': depositLost += total; cashFlow -= total; break;
      case 'fee': extraFees += total; cashFlow -= total; break;
      default: warnings.push(`Запись #${e.id}: неизвестный тип ${e.type}`);
    }
    perEntry.push(note);
  }

  const inventory = [];
  for (const [id, list] of lots) {
    const qty = list.reduce((s, l) => s + l.qty, 0);
    if (!qty) continue;
    inventory.push({ itemId: id, qty, basisKnown: list.filter((l) => l.known).reduce((s, l) => s + l.basis, 0), knownQty: list.filter((l) => l.known).reduce((s, l) => s + l.qty, 0), unknownQty: list.filter((l) => !l.known).reduce((s, l) => s + l.qty, 0) });
  }
  const realizedNet = sellProfit - expenses - depositLost - extraFees;
  const cash = moneyBase === null ? null : moneyBase + entries.filter((x) => (x.ts ?? 0) > (moneyBaseTs ?? 0)).reduce((s, x) => {
    const t = x.total_copper ?? x.totalCopper ?? 0;
    if (x.type === 'buy' || x.type === 'expense' || x.type === 'deposit_lost' || x.type === 'fee') return s - t;
    if (x.type === 'sell') return s + t - (x.fee_copper ?? x.feeCopper ?? auctionFee(t, feeBps));
    return s;
  }, 0);
  return { inventory, realized: { sellProfit, expenses, depositLost, extraFees, net: realizedNet, proceeds, unknownBasisProceeds }, cashFlow, cash, byItem: [...byItem.values()], warnings, entries: perEntry };
}

/**
 * Inventory at market prices: the price we could realistically get, after the auction cut. An illiquid item is valued at the
 * lower of its cheapest and median price, and a lone cheap lot is never trusted. Missing data gives `null`, not a guess.
 */
export function valuePosition(position, row, settings) {
  if (!row) return { unitNet: null, valueNet: null, status: 'нет рыночных данных' };
  const flags = priceFlags(row, settings);
  const liq = liquidity(row, settings);
  let unit = flags.reference;
  let status = 'по медиане';
  if (!liq.ok && flags.ask && flags.median) { unit = Math.min(flags.ask, flags.median); status = 'неликвид: по меньшей из цен'; }
  if (!unit) return { unitNet: null, valueNet: null, status: 'нет цены' };
  const unitNet = netOfFee(unit, settings.ahFeeBps);
  return { unitNet, valueNet: unitNet * position.qty, status };
}
