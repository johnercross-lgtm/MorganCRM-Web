import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.mjs';
import { openDatabase } from '../src/db.mjs';

const NOW = 2_000_000_000_000;
function setup() {
  const store = openDatabase(':memory:');
  const collector = { status: () => ({}), refreshMarket: async () => ({ ok: true }), refreshRecipes: async () => ({}), refreshHistory: async () => ({}), prepareBooks: async () => {}, itemDetail: async () => null };
  let clock = NOW;
  const app = createApp({ store, collector, sources: {}, now: () => (clock += 5000) }); // every call is 5 s later, like a person typing
  const call = async (method, url, body) => (await app.handle(method, url, body)).json;
  return { store, call, app };
}

test('the app starts empty and says there is no data instead of inventing any', async () => {
  const { call } = setup();
  const overview = await call('GET', '/overview');
  assert.ok(overview);
  const market = await call('GET', '/market/items');
  assert.equal((market.items ?? []).length, 0);
  const opp = await call('GET', '/opportunities');
  assert.equal(opp.enabled, false);
});

test('character values are manual: nothing is pre-filled', async () => {
  const { call } = setup();
  const c = await call('GET', '/character');
  assert.equal(c.level ?? c.character?.level ?? null, null);
});

test('character input is validated and saved', async () => {
  const { call } = setup();
  await call('PUT', '/character', { level: 40, money: 123456, skills: { tailoring: 120, notaprofession: 5 } });
  const c = await call('GET', '/character');
  const flat = JSON.stringify(c);
  assert.match(flat, /123456/); assert.match(flat, /120/); assert.doesNotMatch(flat, /notaprofession/);
  await assert.rejects(() => call('PUT', '/character', { level: 999 }), /уровень/);
});

test('the ledger rejects garbage and unknown items, and accepts a valid expense', async () => {
  const { call } = setup();
  await assert.rejects(() => call('POST', '/ledger', { type: 'steal' }), /тип/);
  await assert.rejects(() => call('POST', '/ledger', { type: 'buy', itemId: 5, qty: 1, totalCopper: 10 }), /нет в данных/);
  await assert.rejects(() => call('POST', '/ledger', { type: 'expense', totalCopper: 1.5 }), /целое/);
  const r = await call('POST', '/ledger', { type: 'expense', totalCopper: '2с 50м' });
  assert.ok(r.id);
  const p = await call('GET', '/portfolio');
  assert.match(JSON.stringify(p), /250/);
});

test('changing the market id resets the verified flag; TTL cannot exceed 30 days', async () => {
  const { call } = setup();
  await call('PUT', '/settings', { houseVerified: true });
  await call('PUT', '/settings', { house: 121 });
  const s = (await call('GET', '/settings')).settings;
  assert.equal(s.house, 121); assert.equal(s.houseVerified, false);
  await assert.rejects(() => call('PUT', '/settings', { ttlDays: 90 }), /срок/);
  await assert.rejects(() => call('PUT', '/settings', { region: 'xx' }), /eu/);
});

test('session journal requires location and duration; revenue stays the user\'s own entry', async () => {
  const { call } = setup();
  await assert.rejects(() => call('POST', '/professions/fishing/sessions', { profession: 'fishing', durationMinutes: 30 }), /локацию/);
  const r = await call('POST', '/professions/skinning/sessions', { profession: 'skinning', location: 'Barrens', durationMinutes: 60, revenueActual: 500 });
  assert.ok(r.id);
  assert.match(JSON.stringify(await call('GET', '/professions/skinning/sessions')), /Barrens/);
});

test('unknown routes 404 and the AI tool layer lists read-only tools', async () => {
  const { call } = setup();
  await assert.rejects(() => call('GET', '/nope'), /Не найдено/);
  const t = await call('GET', '/ai/tools');
  assert.ok(t.tools.length >= 8);
  assert.equal((await call('POST', '/ai/call', { name: 'get_market_status' })) !== undefined, true);
});

test('a saved value is visible at once despite the context cache, and the capital point reflects it', async () => {
  const { call, store } = setup();
  await call('GET', '/portfolio');                                  // warms the cache with no data
  await call('PUT', '/character', { money: 50_000 });
  assert.equal((await call('GET', '/portfolio')).cash, 50_000);
  await call('POST', '/ledger', { type: 'expense', totalCopper: 1000 });
  assert.equal((await call('GET', '/portfolio')).cash, 49_000);
  assert.ok(store.capitalPoints().length >= 2, 'capital points are recorded from fresh data');
});
