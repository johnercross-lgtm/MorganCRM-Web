import test from 'node:test';
import assert from 'node:assert/strict';
import { replay, valuePosition } from '../src/analytics/portfolio.mjs';
import { perHour, sessionStats } from '../src/analytics/sessions.mjs';
import { openSimulation, markSimulation } from '../src/analytics/simulate.mjs';
import { DEFAULT_SETTINGS as S } from '../src/config.mjs';
import { makeCtx, levels } from './helpers.mjs';

const e = (id, type, o = {}) => ({ id, type, ts: 100 + id, ...o });

test('realized profit counts only SOLD units, by FIFO basis, after the auction cut', () => {
  const r = replay([
    e(1, 'buy', { item_id: 7, qty: 10, total_copper: 1000 }),
    e(2, 'buy', { item_id: 7, qty: 10, total_copper: 2000 }),
    e(3, 'sell', { item_id: 7, qty: 5, total_copper: 1000 }),   // fee 50 -> net 950; basis 5 x 100 = 500
  ]);
  assert.equal(r.realized.sellProfit, 450);
  const inv = r.inventory.find((x) => x.itemId === 7);
  assert.equal(inv.qty, 15); assert.equal(inv.basisKnown, 500 + 2000);
  assert.equal(r.realized.net, 450, 'unsold goods are not realized profit');
});

test('expenses, lost deposits and extra fees reduce realized profit', () => {
  const r = replay([e(1, 'buy', { item_id: 1, qty: 1, total_copper: 100 }), e(2, 'sell', { item_id: 1, qty: 1, total_copper: 300 }),
    e(3, 'expense', { total_copper: 10 }), e(4, 'deposit_lost', { total_copper: 5 }), e(5, 'fee', { total_copper: 2 })]);
  assert.equal(r.realized.net, (285 - 100) - 10 - 5 - 2);
});

test('looted goods have a known zero basis; manual adjustments without cost are excluded from profit', () => {
  const r = replay([e(1, 'loot', { item_id: 3, qty: 4 }), e(2, 'sell', { item_id: 3, qty: 4, total_copper: 400 }),
    e(3, 'adjust', { item_id: 4, qty: 2, basis_known: 0, total_copper: 0 }), e(4, 'sell', { item_id: 4, qty: 2, total_copper: 200 })]);
  assert.equal(r.realized.sellProfit, 380);          // only the looted sale: 400 − 20 fee
  assert.equal(r.realized.unknownBasisProceeds, 190);
});

test('selling more than the journal holds is a warning, not invented profit', () => {
  const r = replay([e(1, 'sell', { item_id: 9, qty: 3, total_copper: 300 })]);
  assert.ok(r.warnings.length); assert.equal(r.realized.sellProfit, 0);
});

test('crafting moves reagent basis into the product', () => {
  const recipes = new Map([['tailoring:1', { reagents: [[1, 2]], product: 5, qty: 1 }]]);
  const r = replay([e(1, 'buy', { item_id: 1, qty: 4, total_copper: 400 }), e(2, 'craft', { rkey: 'tailoring:1', qty: 2, total_copper: 20 })], recipes);
  const p = r.inventory.find((x) => x.itemId === 5);
  assert.equal(p.qty, 2); assert.equal(p.basisKnown, 400 + 20);
});

test('cash is the manual base plus later flows; no base means no invented balance', () => {
  assert.equal(replay([e(1, 'buy', { item_id: 1, qty: 1, total_copper: 100 })]).cash, null);
  const r = replay([e(1, 'buy', { item_id: 1, qty: 1, total_copper: 100 }), e(50, 'sell', { item_id: 1, qty: 1, total_copper: 200 })], new Map(), { moneyBase: 1000, moneyBaseTs: 120 });
  assert.equal(r.cash, 1000 + 190);                  // the buy happened before the base
});

test('inventory is valued net of fee, an illiquid item at the lower of ask and median, no data gives null', () => {
  const ok = valuePosition({ qty: 10 }, { ask: 90, median: 100, vol24: 200, listed: 50 }, S);
  assert.equal(ok.unitNet, 95); assert.equal(ok.valueNet, 950);
  const thin = valuePosition({ qty: 1 }, { ask: 90, median: 100, vol24: 1, listed: 50 }, S);
  assert.equal(thin.unitNet, 85);                    // 90 less 5 %, rounded up fee 5 -> 85
  assert.equal(valuePosition({ qty: 1 }, null, S).valueNet, null);
});

test('gold per hour comes from the user\'s own sessions and says when there are too few', () => {
  assert.equal(perHour(1000, 3600), 1000); assert.equal(perHour(1, 0), null);
  const st = sessionStats([{ location: 'A', durationSec: 3600, revenueActual: 500, marketValue: 700 }, { location: 'A', durationSec: 3600, revenueActual: null, marketValue: 300 }]);
  assert.equal(st.actual.perHour, 500); assert.equal(st.market.perHour, 500);
  assert.equal(st.locations[0].enough, false);
  assert.equal(sessionStats([]).actual, null);
});

test('paper trading records the book cost and marks to market without touching any ledger', () => {
  const ctx = makeCtx({ rows: [{ itemId: 5, ask: 100, median: 100, vol24: 300, listed: 60 }], books: { 5: levels([100, 10], [110, 10]) }, items: [{ id: 5, name: 'X', vendorSell: 0 }] });
  const sim = openSimulation({ kind: 'resale', title: 'X', profitCopper: 1, capitalCopper: 1, spec: { type: 'resale', itemId: 5, qty: 15 } }, ctx);
  assert.equal(sim.ok, true); assert.equal(sim.entryCost, 10 * 100 + 5 * 110);
  const m = markSimulation({ ...sim, entryCost: sim.entryCost }, ctx);
  assert.equal(m.ok, true); assert.equal(m.pnl, m.exitNet - sim.entryCost);
  assert.equal(openSimulation({ spec: { type: 'resale', itemId: 5, qty: 999 } }, ctx).ok, false);
});
