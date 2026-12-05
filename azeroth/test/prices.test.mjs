import test from 'node:test';
import assert from 'node:assert/strict';
import { freshness, liquidity, medianOf, priceFlags, sameSnapshot } from '../src/analytics/prices.mjs';
import { DEFAULT_SETTINGS as S } from '../src/config.mjs';

test('stale data switches live signals off, aging data warns', () => {
  const now = 1_800_000_000;
  assert.equal(freshness(now, now - 600, S).state, 'fresh');
  assert.equal(freshness(now, now - 100 * 60, S).state, 'aging');
  const stale = freshness(now, now - 200 * 60, S);
  assert.equal(stale.state, 'stale'); assert.equal(stale.live, false);
  assert.equal(freshness(now, null, S).state, 'none');
});

test('two sources are comparable only when they describe the same Blizzard snapshot', () => {
  const publish = 1_000_000;
  assert.equal(sameSnapshot(publish, publish + 20), true);
  assert.equal(sameSnapshot(publish, publish + 40 * 60), true);
  assert.equal(sameSnapshot(publish, publish - 135), false);      // a source that fetched just before the publish lags
  assert.equal(sameSnapshot(publish, publish + 70 * 60), false);
  assert.equal(sameSnapshot(publish, null), false);
});

test('a lone cheap lot and an inflated ask are flagged, the reference stays the median', () => {
  assert.equal(priceFlags({ ask: 10, median: 100 }, S).outlier, 'low');
  assert.equal(priceFlags({ ask: 300, median: 100 }, S).outlier, 'high');
  const normal = priceFlags({ ask: 95, median: 100 }, S);
  assert.equal(normal.outlier, null); assert.equal(normal.reference, 100);
  assert.equal(priceFlags({ ask: 50, median: null }, S).reference, 50);
});

test('liquidity uses the estimated sales of OUR house and says why an item is illiquid', () => {
  assert.equal(liquidity({ vol24: 500, listed: 100 }, S).grade, 'high');
  assert.equal(liquidity({ vol24: 50, listed: 100 }, S).ok, true);
  const thin = liquidity({ vol24: 3, listed: 100 }, S);
  assert.equal(thin.ok, false); assert.match(thin.reasons.join(' '), /меньше 20/);
  assert.equal(liquidity({ vol24: null, listed: 100 }, S).grade, 'none');
  assert.equal(liquidity({ vol24: 100, listed: 2 }, S).ok, false);
});

test('median of integers', () => {
  assert.equal(medianOf([3, 1, 2]), 2); assert.equal(medianOf([1, 2, 3, 4]), 3); assert.equal(medianOf([]), null);
});
