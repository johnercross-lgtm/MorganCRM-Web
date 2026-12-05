import test from 'node:test';
import assert from 'node:assert/strict';
import { auctionFee, ceilDiv, floorDiv, formatCopper, netOfFee, parseCopper, ratioBps, roundHalfAway, roundHalfUp, shareOf } from '../src/money.mjs';

test('integer division helpers are exact', () => {
  assert.equal(floorDiv(7, 2), 3); assert.equal(ceilDiv(7, 2), 4); assert.equal(ceilDiv(8, 2), 4);
  assert.equal(roundHalfUp(5, 2), 3); assert.equal(roundHalfUp(4, 3), 1);
  assert.equal(roundHalfAway(-5, 2), -3); assert.equal(roundHalfAway(5, 2), 3);
  assert.throws(() => floorDiv(1.5, 2)); assert.throws(() => floorDiv(1, 0));
});

test('the auction cut is rounded UP so a cost is never understated', () => {
  assert.equal(auctionFee(100, 500), 5);
  assert.equal(auctionFee(101, 500), 6);            // 5.05 -> 6
  assert.equal(auctionFee(1, 500), 1);              // never free
  assert.equal(netOfFee(2840, 500), 2840 - 142);
  assert.equal(shareOf(7, 6000, 'ceil'), 5); assert.equal(shareOf(7, 6000, 'floor'), 4);
});

test('ratios are basis points rounded half away from zero; no denominator gives null', () => {
  assert.equal(ratioBps(1, 3), 3333);
  assert.equal(ratioBps(-1, 3), -3333);
  assert.equal(ratioBps(5, 0), null);
});

test('money is formatted and parsed in copper, silver and gold', () => {
  assert.equal(formatCopper(1234567), '123з 45с 67м');
  assert.equal(formatCopper(-250), '−2с 50м');
  assert.equal(formatCopper(null), '—');
  assert.equal(parseCopper('12з 34с 56м'), 123456);
  assert.equal(parseCopper('2g 5s'), 20500);
  assert.equal(parseCopper('150'), 150);
  assert.equal(parseCopper('abc'), null);
  assert.equal(parseCopper(''), null);
});
