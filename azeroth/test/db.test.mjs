import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db.mjs';

const DAY = 86400;
const snap = (ts, itemId = 1) => ({ house: 'eu-2-120', source: 'tkgg', snapshotTs: ts, fetchedAt: ts + 5, listings: 1, units: 1, items: 1, rows: [{ id: itemId, ask: 10, median: 12, listed: 5 }] });

test('market data older than the 30-day TTL is purged, the personal journal and static data stay', () => {
  const store = openDatabase(':memory:');
  const now = 2_000_000_000;
  store.saveSnapshot(snap(now - 40 * DAY));
  store.saveSnapshot(snap(now - 5 * DAY));
  store.saveDayImport('eu-2-120', [{ itemId: 1, day: now - 45 * DAY, minp: 1, mkt: 1, med: 1, qty: 1 }, { itemId: 1, day: now - 3 * DAY, minp: 1, mkt: 1, med: 1, qty: 1 }], now - DAY);
  store.addLedger({ ts: now - 200 * DAY, type: 'buy', itemId: 1, qty: 1, totalCopper: 5 }, now - 200 * DAY);
  store.upsertItems([{ id: 1, name: 'Cloth', quality: 1 }], now);
  const removed = store.purgeMarket(now, 30);
  assert.equal(removed.snapshots, 1); assert.equal(removed.rows, 1); assert.equal(removed.days, 1);
  assert.equal(store.latestSnapshot('eu-2-120').snapshot_ts, now - 5 * DAY);
  assert.equal(store.ledger().length, 1, 'the user\'s own journal is never purged');
  assert.equal(store.item(1).name_en, 'Cloth', 'static game data is never purged');
  assert.equal(store.dayImports('eu-2-120', 0).length, 1);
});

test('the same snapshot is stored once', () => {
  const store = openDatabase(':memory:');
  assert.equal(store.saveSnapshot(snap(1000)).created, true);
  assert.equal(store.saveSnapshot(snap(1000)).created, false);
});

test('settings persist and merge', () => {
  const store = openDatabase(':memory:');
  store.saveSettings({ house: 121 });
  assert.equal(store.settings().house, 121);
  assert.ok(store.settings().ahFeeBps, 'defaults remain');
});
