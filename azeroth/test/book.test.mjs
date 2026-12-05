import test from 'node:test';
import assert from 'node:assert/strict';
import { afterBuying, buyCost, cheapShareValue, normalizeBook, sellPlan, unitsAtOrBelow } from '../src/analytics/book.mjs';
import { levels } from './helpers.mjs';

const book = normalizeBook(levels([30, 100], [10, 50], [20, 50], [20, 10], [0, 5], [15, -3]));

test('the book is sorted, merged and cleaned', () => {
  assert.deepEqual(book, levels([10, 50], [20, 60], [30, 100]));
});

test('a batch is bought level by level, not at the lowest price', () => {
  const r = buyCost(book, 80);
  assert.equal(r.cost, 50 * 10 + 30 * 20);
  assert.equal(r.units, 80); assert.equal(r.shortfall, 0); assert.equal(r.worstPrice, 20);
  assert.equal(r.avgPrice, 14);                        // 1100 / 80 = 13.75 -> 14 (half up)
  assert.ok(r.cost > 80 * 10, 'dearer than qty x lowest price');
  assert.equal(buyCost(book, 500).shortfall, 500 - 210);
});

test('what is left after buying is what a new listing competes with', () => {
  assert.deepEqual(afterBuying(book, 60), levels([20, 50], [30, 100]));
  assert.deepEqual(afterBuying(book, 5), levels([10, 45], [20, 60], [30, 100]));
  assert.equal(unitsAtOrBelow(book, 20), 110);
});

test('market value is the unit-weighted average of the cheapest share', () => {
  assert.equal(cheapShareValue(book, 1500), 10);       // 15 % of 210 = 31 units, all at 10
  assert.equal(cheapShareValue([], 1500), null);
});

test('the listing price is limited by the sales capacity and by the cap', () => {
  const b = levels([10, 50], [20, 60], [30, 100]);
  // capacity 130, qty 10: queue of 50+60=110 fits (110+10 <= 130), 210 does not -> list at 20
  assert.equal(sellPlan(b, { soldPerDay: 130, qty: 10, horizonDays: 1 }).price, 20);
  // a cap (the median) is never exceeded
  assert.equal(sellPlan(b, { soldPerDay: 1000, qty: 10, cap: 25 }).price, 20);
  // not enough daily volume for the batch: no plan
  assert.equal(sellPlan(b, { soldPerDay: 5, qty: 10 }), null);
  // nothing fits the queue: join just under the cheapest
  assert.equal(sellPlan(b, { soldPerDay: 30, qty: 25 }).price, 9);
});
