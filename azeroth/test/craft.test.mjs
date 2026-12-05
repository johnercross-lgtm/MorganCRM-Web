import test from 'node:test';
import assert from 'node:assert/strict';
import { acquire, bestCount, eligibility, evaluateRecipe } from '../src/analytics/craft.mjs';
import { findOpportunities } from '../src/analytics/opportunities.mjs';
import { makeCtx, levels } from './helpers.mjs';

// Synthetic numbers: cloth 10c x many, bolt sells for 200c with a deep book.
const recipe = { rkey: 'tailoring:1', name: 'Bolt', profession: 'tailoring', skill: 1, product: 2, qty: 1, reagents: [[1, 5]], taughtBy: [] };
const base = () => makeCtx({
  rows: [{ itemId: 1, ask: 10, median: 10, vol24: 500, listed: 400 }, { itemId: 2, ask: 200, median: 200, vol24: 300, listed: 120 }],
  books: { 1: levels([10, 100], [12, 100], [20, 500]), 2: levels([200, 40], [210, 80], [230, 100]) },
  items: [{ id: 1, name: 'Cloth', vendorBuy: null, vendorSell: 2 }, { id: 2, name: 'Bolt', vendorBuy: null, vendorSell: 20 }],
  recipes: [recipe],
});

test('eligibility never assumes data it does not have', () => {
  assert.equal(eligibility(recipe, { skills: {}, knownRecipes: new Set() }).state, 'unknown_character');
  assert.equal(eligibility({ ...recipe, skill: 100 }, { skills: { tailoring: 50 }, knownRecipes: new Set() }).usable, false);
  assert.equal(eligibility(recipe, { skills: { tailoring: 50 }, knownRecipes: new Set(['tailoring:1']) }).state, 'known');
  assert.equal(eligibility({ ...recipe, taughtBy: [9] }, { skills: { tailoring: 50 }, knownRecipes: new Set() }).state, 'needs_recipe_item');
});

test('reagents are priced from the order book, walking levels', () => {
  const a = acquire(1, 150, base());
  assert.equal(a.status, 'ok');
  assert.equal(a.cashCost, 100 * 10 + 50 * 12);
});

test('inventory reagents cost no cash but are valued at what they would sell for', () => {
  const ctx = makeCtx({ ...{ rows: base().rows ? [...base().rows.values()] : [] }, books: { 1: levels([10, 100]) }, items: [{ id: 1, name: 'Cloth' }], inventory: { 1: 5 } });
  const a = acquire(1, 5, ctx);
  assert.equal(a.cashCost, 0); assert.ok(a.economicCost > 0);
});

test('recipe profit = net sale (fee off) − economic cost − deposit loss, integer copper', () => {
  const e = evaluateRecipe(recipe, 10, base());
  assert.equal(e.feasible, true);
  assert.equal(e.cashCost, 50 * 10);                 // 10 crafts x 5 cloth, all at 10
  assert.equal(e.sale.price, 200); assert.equal(e.sale.gross, 2000); assert.equal(e.sale.fee, 100);
  assert.equal(e.profit, e.sale.net - e.economicCost - e.sale.depositLoss);
  assert.ok(Number.isInteger(e.profit) && Number.isInteger(e.roiBps));
  assert.ok(e.risks.some((r) => /оценка/.test(r)), 'volume is declared an estimate');
});

test('without an order book the recipe is not priced: it asks for the book instead of guessing', () => {
  const ctx = base(); ctx.books.delete(2);
  const e = evaluateRecipe(recipe, 1, ctx);
  assert.equal(e.feasible, false); assert.equal(e.needsBook, 2);
});

test('batch size respects the 10 % of estimated daily volume cap and the capital', () => {
  const free = bestCount(recipe, base());
  assert.ok(free.count >= 1 && free.count <= 30, `count ${free.count}`);   // 10 % of 300
  const poor = bestCount(recipe, base(), { capital: 60 });
  assert.equal(poor.count, 1);
  assert.equal(bestCount(recipe, base(), { capital: 5 }).count, 0);
});

test('the engine yields nothing and says why when data is stale', () => {
  const r = findOpportunities(makeCtx({ ageMinutes: 400, rows: [{ itemId: 2, ask: 1, median: 1, vol24: 1 }] }));
  assert.equal(r.enabled, false); assert.deepEqual(r.items, []); assert.ok(r.reason);
});

test('a profitable recipe becomes an opportunity with capital, ROI, depth, risks and an explanation', () => {
  const r = findOpportunities(base());
  const o = r.items.find((x) => x.kind === 'recipe');
  assert.ok(o, JSON.stringify(r.skipped));
  for (const k of ['capitalCopper', 'profitCopper', 'roiBps', 'depth', 'risks', 'explanation', 'steps']) assert.ok(o[k] !== undefined, k);
  assert.ok(o.profitCopper > 0);
});

test('a recipe the character cannot make (skill too low) is not offered', () => {
  const ctx = makeCtx({ ...{ rows: [...base().rows.values()] }, books: { 1: levels([10, 100]), 2: levels([200, 100]) }, items: [...base().items.values()], recipes: [{ ...recipe, skill: 300 }], character: { skills: { tailoring: 10 } } });
  assert.equal(findOpportunities(ctx).items.filter((o) => o.kind === 'recipe').length, 0);
});

test('an illiquid product is never offered even if the margin looks huge', () => {
  const ctx = base(); ctx.rows.get(2).vol24 = 2; ctx.rows.get(2).median = 5000; ctx.rows.get(2).ask = 5000;
  assert.equal(findOpportunities(ctx).items.filter((o) => o.itemId === 2).length, 0);
});

test('an unusually high return carries an explicit warning on the offer', () => {
  const ctx = base(); ctx.rows.get(2).median = 5000; ctx.rows.get(2).ask = 5000; ctx.books.set(2, levels([5000, 200]).map((l) => l));
  const o = findOpportunities(ctx).items.find((x) => x.kind === 'recipe');
  assert.ok(o && o.roiBps > 50_000, JSON.stringify(o?.roiBps));
  assert.match(o.risks[0], /Необычно высокая/);
});
