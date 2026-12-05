import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openDatabase } from './db.mjs';
import { createHttp } from './http.mjs';
import { createTkgg } from './sources/tkgg.mjs';
import { createUmbral } from './sources/umbral.mjs';
import { createForeverAh } from './sources/foreverah.mjs';
import { createCollector } from './collector.mjs';
import { buildContext, invalidateContext } from './context.mjs';
import { dataDirectory, DEFAULT_SETTINGS, PROFESSIONS } from './config.mjs';
import { compareSources } from './analytics/crosscheck.mjs';
import { valuePosition } from './analytics/portfolio.mjs';
import { openSimulation } from './analytics/simulate.mjs';
import { findOpportunities } from './analytics/opportunities.mjs';
import { characterView, itemView, marketList, opportunitiesView, overviewView, portfolioView, recipesView, sessionsView, statusView } from './views.mjs';
import { callTool, TOOL_DEFINITIONS } from './tools.mjs';
import { parseCopper } from './money.mjs';

const ICON_HOSTS = new Set(['render.worldofwarcraft.com', 'wow.zamimg.com']);
const LEDGER_TYPES = ['buy', 'sell', 'loot', 'craft', 'expense', 'fee', 'deposit_lost', 'adjust'];

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const int = (value, label, { min = 0, max = Number.MAX_SAFE_INTEGER, optional = false } = {}) => {
  if ((value === undefined || value === null || value === '') && optional) return null;
  const n = typeof value === 'string' ? parseCopper(value) ?? Number(value) : value;
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new HttpError(400, `${label}: нужно целое число от ${min}`);
  return n;
};

/** Everything the service does, as a function of its collaborators, so the tests can run it without a network or a port. */
export function createApp({ store, collector, sources, now = () => Date.now(), dataDir = null, fetchImpl = fetch }) {
  const nowSec = () => Math.floor(now() / 1000);

  function validateLedger(body) {
    const type = body.type;
    if (!LEDGER_TYPES.includes(type)) throw new HttpError(400, 'Неизвестный тип операции.');
    const entry = { type, ts: body.ts ? int(body.ts, 'время') : nowSec(), note: body.note ? String(body.note).slice(0, 300) : null };
    if (['buy', 'sell', 'loot', 'adjust'].includes(type)) {
      entry.itemId = int(body.itemId, 'предмет', { min: 1 });
      if (!store.item(entry.itemId) && !buildContext(store, nowSec()).rows.has(entry.itemId)) throw new HttpError(400, 'Такого предмета нет в данных рынка.');
      entry.qty = type === 'adjust' ? int(body.qty, 'количество', { min: -1_000_000 }) : int(body.qty, 'количество', { min: 1 });
      if (type === 'adjust' && entry.qty === 0) throw new HttpError(400, 'Количество не может быть нулём.');
    }
    if (type === 'buy' || type === 'sell') entry.totalCopper = int(body.totalCopper, type === 'buy' ? 'потрачено' : 'выручка до комиссии', { min: 0 });
    if (type === 'sell') entry.feeCopper = int(body.feeCopper, 'комиссия', { min: 0, optional: true });
    if (type === 'adjust' && entry.qty > 0) { entry.basisKnown = body.basisKnown === true; entry.totalCopper = entry.basisKnown ? int(body.totalCopper, 'стоимость', { min: 0 }) : 0; }
    if (type === 'craft') {
      entry.rkey = String(body.rkey ?? '');
      if (!store.recipeKeys().has(entry.rkey)) throw new HttpError(400, 'Рецепт не найден.');
      entry.qty = int(body.qty, 'число изготовлений', { min: 1 });
      entry.totalCopper = int(body.totalCopper, 'дополнительные затраты', { min: 0, optional: true }) ?? 0;
    }
    if (['expense', 'fee', 'deposit_lost'].includes(type)) entry.totalCopper = int(body.totalCopper, 'сумма', { min: 0 });
    if (body.sessionId) entry.sessionId = int(body.sessionId, 'сессия', { min: 1 });
    return entry;
  }

  function snapshotCapital(reason) {
    invalidateContext(store); // the write that triggered this must be visible
    const ctx = buildContext(store, nowSec());
    const basis = ctx.portfolio.inventory.reduce((t, p) => t + p.basisKnown, 0);
    if (ctx.portfolio.cash !== null) store.addCapitalPoint(nowSec(), ctx.portfolio.cash, basis, reason);
  }

  async function verify(body) {
    const entries = (body.entries ?? []).slice(0, 15).map((e) => ({ itemId: int(e.itemId, 'предмет', { min: 1 }), observedMin: int(e.observedMin, 'цена', { min: 1 }), observedQty: int(e.observedQty, 'количество', { min: 1, optional: true }) }));
    if (entries.length < 3) throw new HttpError(400, 'Для сверки нужно хотя бы 3 предмета.');
    const s = store.settings();
    const scores = new Map();
    for (const e of entries) {
      const data = await sources.umbral.item(e.itemId, s.region);
      for (const p of data.prices) {
        if (!scores.has(p.house)) scores.set(p.house, { house: p.house, label: `${p.label}, ${p.faction}`, hits: 0, compared: 0, detail: [] });
        const sc = scores.get(p.house);
        sc.compared += 1;
        const diff = Math.abs(p.minp - e.observedMin);
        const close = diff <= Math.max(2, Math.floor(e.observedMin / 10));
        if (close) sc.hits += 1;
        sc.detail.push({ itemId: e.itemId, observed: e.observedMin, api: p.minp, close });
      }
    }
    const ranking = [...scores.values()].map((x) => ({ ...x, shareBps: x.compared ? Math.round((x.hits * 10_000) / x.compared) : 0 })).sort((a, b) => b.shareBps - a.shareBps).slice(0, 8);
    const best = ranking[0];
    const result = { ranking, best: best?.house ?? null, current: s.house, confirmsCurrent: best?.house === s.house && best.shareBps >= 7000, items: entries.length, note: 'Совпадение считается, если минимальная цена в игре и в данных отличается не более чем на 10%. Сравнивайте сразу после обновления рынка и берите дешёвые массовые товары.' };
    store.addVerification(entries, result, nowSec());
    return result;
  }

  async function icon(itemId) {
    const item = store.item(itemId);
    if (!item?.icon_url) throw new HttpError(404, 'Иконки нет.');
    const target = new URL(item.icon_url);
    if (target.protocol !== 'https:' || !ICON_HOSTS.has(target.host)) throw new HttpError(404, 'Иконка с неподдерживаемого адреса.');
    const file = dataDir ? join(dataDir, 'icons', `${itemId}.jpg`) : null;
    if (file && existsSync(file)) return readFileSync(file);
    const response = await fetchImpl(target, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok || !(response.headers.get('content-type') ?? '').startsWith('image/')) throw new HttpError(404, 'Иконка недоступна.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 200_000) throw new HttpError(404, 'Слишком большая иконка.');
    if (file) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, bytes); }
    return bytes;
  }

  /** Route table. Each handler gets (params, query, body) and returns JSON. */
  const routes = [
    ['GET', /^\/status$/, () => statusView(store, collector, nowSec())],
    ['GET', /^\/overview$/, () => overviewView(store, collector, nowSec())],
    ['GET', /^\/settings$/, () => ({ settings: store.settings(), defaults: DEFAULT_SETTINGS, verifications: store.verifications() })],
    ['PUT', /^\/settings$/, async (_, __, body) => {
      const patch = {};
      if (body.house !== undefined) patch.house = int(body.house, 'номер аукциона', { min: 1, max: 999 });
      if (body.region !== undefined) { if (!['eu', 'us'].includes(body.region)) throw new HttpError(400, 'Регион: eu или us.'); patch.region = body.region; }
      if (body.houseVerified !== undefined) patch.houseVerified = Boolean(body.houseVerified);
      for (const key of ['staleAfterMinutes', 'agingAfterMinutes', 'minSold24', 'minListed', 'maxVolumeShareBps', 'ahFeeBps', 'depositBps', 'undervaluedBps', 'resaleBps', 'minCheapUnits', 'historyDays', 'minHistoryDays', 'maxCandidates', 'highLiquiditySold24']) {
        if (body[key] !== undefined) patch[key] = int(body[key], key, { min: 0, max: 100_000 });
      }
      if (body.ttlDays !== undefined) patch.ttlDays = int(body.ttlDays, 'срок хранения', { min: 1, max: 30 });
      if (body.sources && typeof body.sources === 'object') patch.sources = { ...store.settings().sources, ...Object.fromEntries(Object.entries(body.sources).map(([k, v]) => [k, Boolean(v)])) };
      const before = store.settings();
      const after = store.saveSettings(patch);
      if ((patch.house && patch.house !== before.house) || (patch.region && patch.region !== before.region)) { store.saveSettings({ houseVerified: false }); void collector.refreshMarket({ manual: true }).catch(() => {}); }
      return { settings: after };
    }],
    ['POST', /^\/refresh$/, async () => ({ market: await collector.refreshMarket({ manual: true }), recipes: await collector.refreshRecipes(), history: await collector.refreshHistory() })],
    ['POST', /^\/prepare$/, async () => { void collector.prepareBooks().catch(() => {}); return { started: true }; }],
    ['POST', /^\/verify$/, (_, __, body) => verify(body)],

    ['GET', /^\/market\/items$/, (_, query) => marketList(store, nowSec(), query)],
    ['GET', /^\/market\/items\/(\d+)$/, async ([id], query) => {
      const detail = await collector.itemDetail(Number(id), { fetch: query.fetch !== '0' }).catch((error) => { if (error.status === 404) return null; throw new HttpError(502, `Источник не ответил: ${error.message}`); });
      return itemView(store, collector, nowSec(), Number(id), detail);
    }],
    ['GET', /^\/market\/items\/(\d+)\/crosscheck$/, async ([id]) => {
      const s = store.settings();
      const ctx = buildContext(store, nowSec());
      const row = ctx.rows.get(Number(id));
      if (!row) throw new HttpError(404, 'Предмета нет в снимке.');
      const primary = { snapshotTs: ctx.snapshotTs, ask: row.ask, listed: row.listed };
      // both sources are slow (seconds each), so they are asked at the same time
      const [umbral, forever] = await Promise.all([
        s.sources.umbral ? sources.umbral.item(Number(id), s.region).catch(() => null).then((data) => {
          const price = data?.prices.find((p) => p.house === s.house);
          return compareSources(primary, price ? { fetchedTs: price.scanned, min: price.minp, quantity: price.qty } : null, 'Umbral Market');
        }) : null,
        s.sources.foreverAh ? sources.foreverAh.houseKey(s.region, s.house).catch(() => null).then(async (key) => {
          const price = key ? await sources.foreverAh.marketRow(key, Number(id)).catch(() => null) : null;
          return compareSources(primary, price ? { fetchedTs: price.asOf, min: price.min, quantity: price.quantity } : null, 'Forever AH');
        }) : null,
      ]);
      const out = [umbral, forever].filter(Boolean);
      return { itemId: Number(id), snapshotTs: ctx.snapshotTs, comparisons: out, note: 'Сравниваются только источники с тем же снимком Blizzard. Региональный объём TSM не используется.' };
    }],
    ['POST', /^\/market\/favorites\/(\d+)$/, ([id]) => ({ favorite: store.toggleFavorite(Number(id), nowSec()) })],

    ['GET', /^\/professions$/, () => ({ professions: PROFESSIONS })],
    ['GET', /^\/professions\/(tailoring|cooking)\/recipes$/, ([profession]) => recipesView(store, nowSec(), profession)],
    ['GET', /^\/professions\/(skinning|fishing|tailoring|cooking)\/sessions$/, ([profession]) => sessionsView(store, nowSec(), profession)],
    ['POST', /^\/professions\/(skinning|fishing)\/sessions$/, (_, __, body) => {
      const profession = body.profession;
      if (!['skinning', 'fishing'].includes(profession)) throw new HttpError(400, 'Журнал ведётся для снятия шкур и рыбалки.');
      const location = String(body.location ?? '').trim().slice(0, 80);
      if (!location) throw new HttpError(400, 'Укажите локацию.');
      const durationSec = int(body.durationMinutes, 'длительность (мин)', { min: 1, max: 24 * 60 }) * 60;
      const items = (body.items ?? []).map((i) => ({ itemId: int(i.itemId, 'предмет', { min: 1 }), qty: int(i.qty, 'количество', { min: 1 }) }));
      const ctx = buildContext(store, nowSec());
      let marketValue = 0;
      const priced = items.map((i) => {
        const v = valuePosition({ qty: i.qty }, ctx.rows.get(i.itemId), ctx.settings);
        if (v.valueNet === null) marketValue = null; else if (marketValue !== null) marketValue += v.valueNet;
        return { ...i, unitValue: v.unitNet };
      });
      const id = store.addSession({ profession, location, startedAt: body.startedAt ? int(body.startedAt, 'начало') : nowSec() - durationSec, durationSec, note: body.note ? String(body.note).slice(0, 300) : null, marketValue: items.length ? marketValue : null, valuationSnapshotTs: ctx.snapshotTs, revenueActual: int(body.revenueActual, 'фактическая выручка', { min: 0, optional: true }) }, priced, nowSec());
      if (body.addToLedger) for (const i of items) store.addLedger({ ts: nowSec(), type: 'loot', itemId: i.itemId, qty: i.qty, sessionId: id, note: `Сессия: ${location}` }, nowSec());
      return { id, marketValue, unpriced: priced.filter((p) => p.unitValue === null).map((p) => p.itemId) };
    }],
    ['DELETE', /^\/sessions\/(\d+)$/, ([id]) => ({ deleted: store.deleteSession(Number(id)) })],

    ['GET', /^\/character$/, () => characterView(store, nowSec())],
    ['PUT', /^\/character$/, (_, __, body) => {
      const patch = {};
      if (body.level !== undefined) patch.level = body.level === null ? null : int(body.level, 'уровень', { min: 1, max: 80 });
      if (body.money !== undefined) patch.money = body.money === null ? null : int(body.money, 'деньги', { min: 0 });
      if (body.skills) patch.skills = Object.fromEntries(Object.entries(body.skills).filter(([k]) => PROFESSIONS.some((p) => p.id === k)).map(([k, v]) => [k, v === null ? null : int(v, `навык ${k}`, { min: 1, max: 375 })]));
      store.saveCharacter(patch, nowSec());
      if (patch.money !== undefined) snapshotCapital('ввод денег вручную');
      return characterView(store, nowSec());
    }],
    ['PUT', /^\/character\/recipes$/, (_, __, body) => {
      const valid = store.recipeKeys();
      for (const rkey of body.add ?? []) if (valid.has(rkey)) store.setKnownRecipe(rkey, true);
      for (const rkey of body.remove ?? []) store.setKnownRecipe(rkey, false);
      return characterView(store, nowSec());
    }],

    ['GET', /^\/portfolio$/, () => portfolioView(store, nowSec())],
    ['POST', /^\/ledger$/, (_, __, body) => { const entry = validateLedger(body); const id = store.addLedger(entry, nowSec()); snapshotCapital(`запись журнала: ${entry.type}`); return { id }; }],
    ['DELETE', /^\/ledger\/(\d+)$/, ([id]) => { const n = store.deleteLedger(Number(id)); snapshotCapital('удаление записи журнала'); return { deleted: n }; }],
    ['POST', /^\/inventory\/set$/, (_, __, body) => {
      // The inventory is derived from the ledger; setting a quantity records an adjustment, with the cost only when the user knows it
      const itemId = int(body.itemId, 'предмет', { min: 1 });
      const target = int(body.qty, 'количество', { min: 0 });
      const ctx = buildContext(store, nowSec());
      const delta = target - (ctx.inventory.get(itemId) ?? 0);
      if (delta === 0) return { changed: false };
      const entry = validateLedger({ type: 'adjust', itemId, qty: delta, basisKnown: body.totalCopper !== undefined && body.totalCopper !== null && delta > 0, totalCopper: body.totalCopper, note: 'Ручная корректировка инвентаря' });
      store.addLedger(entry, nowSec());
      return { changed: true, delta };
    }],

    ['GET', /^\/opportunities$/, (_, query) => opportunitiesView(store, nowSec(), query)],
    ['POST', /^\/simulations$/, (_, __, body) => {
      const ctx = buildContext(store, nowSec());
      const capital = ctx.portfolio.cash ?? null;
      const result = findOpportunities(ctx, { capital });
      const found = result.items.find((o) => o.id === body.opportunityId);
      if (!found) throw new HttpError(404, 'Предложение уже недоступно: обновите список.');
      const sim = openSimulation(found, ctx);
      if (!sim.ok) throw new HttpError(409, sim.reason);
      return { id: store.addSim(sim, nowSec()) };
    }],
    ['POST', /^\/simulations\/(\d+)\/close$/, ([id]) => {
      const sim = store.sims().find((s) => s.id === Number(id));
      if (!sim) throw new HttpError(404, 'Симуляции нет.');
      const mark = portfolioView(store, nowSec()).simulations.find((s) => s.id === sim.id)?.mark;
      if (!mark?.ok) throw new HttpError(409, mark?.reason ?? 'Нельзя оценить позицию сейчас.');
      store.closeSim(sim.id, mark.exitNet, nowSec());
      return { exitNet: mark.exitNet, pnl: mark.pnl };
    }],
    ['DELETE', /^\/simulations\/(\d+)$/, ([id]) => ({ deleted: store.deleteSim(Number(id)) })],

    ['GET', /^\/ai\/tools$/, () => ({ tools: TOOL_DEFINITIONS, note: 'Инструменты будущего ИИ-аналитика: обычные функции без языковой модели. Вкладка работает без ИИ-ключа.' })],
    ['POST', /^\/ai\/call$/, (_, __, body) => callTool(String(body.name), body.args ?? {}, { store, collector, nowSec: nowSec() })],
  ];

  async function handle(method, url, body) {
    const u = new URL(url, 'http://local');
    const query = Object.fromEntries(u.searchParams);
    const iconMatch = u.pathname.match(/^\/icon\/(\d+)$/);
    if (method === 'GET' && iconMatch) return { binary: await icon(Number(iconMatch[1])), type: 'image/jpeg' };
    for (const [m, pattern, handler] of routes) {
      if (m !== method) continue;
      const match = u.pathname.match(pattern);
      if (match) {
        const out = { json: await handler(match.slice(1), query, body ?? {}) };
        if (method !== 'GET') invalidateContext(store);
        return out;
      }
    }
    throw new HttpError(404, 'Не найдено.');
  }
  return { handle };
}

// ---------------------------------------------------------------------------------------------------------------------
export function startServer(env = process.env) {
  const PORT = Number(env.MORGANCRM_AZEROTH_PORT ?? 8083);
  const TOKEN = env.MORGANCRM_AZEROTH_TOKEN ?? '';
  if (!TOKEN || TOKEN.length < 24) { console.error('[Azeroth] MORGANCRM_AZEROTH_TOKEN is missing or too short; refusing to start.'); process.exit(2); }
  const dir = dataDirectory(env);
  const store = openDatabase(join(dir, 'azeroth.sqlite'));
  const httpClient = createHttp({ log: (m) => console.log(m) });
  const record = (entry) => { try { store.logRun(entry); } catch { /* logging must never break a fetch */ } };
  const sources = { tkgg: createTkgg(httpClient, record), umbral: createUmbral(httpClient, record), foreverAh: createForeverAh(httpClient, record) };
  const collector = createCollector({ store, sources, log: (m) => console.log(m) });
  const app = createApp({ store, collector, sources, dataDir: dir });

  const authorized = (request) => {
    const given = Buffer.from(String(request.headers['x-morgancrm-token'] ?? ''));
    const expected = Buffer.from(TOKEN);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
  const hostAllowed = (request) => { const host = String(request.headers.host ?? '').toLowerCase(); return host === `127.0.0.1:${PORT}` || host === `localhost:${PORT}`; };

  const server = http.createServer(async (request, response) => {
    try {
      if (!hostAllowed(request) || !authorized(request)) { response.writeHead(403, { 'content-type': 'application/json' }); return response.end('{"error":"Нет доступа."}'); }
      let body;
      if (request.method !== 'GET' && request.method !== 'DELETE') {
        const chunks = []; let size = 0;
        for await (const chunk of request) { size += chunk.length; if (size > 1_000_000) throw new HttpError(413, 'Слишком большой запрос.'); chunks.push(chunk); }
        try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { throw new HttpError(400, 'Некорректный JSON.'); }
      }
      const result = await app.handle(request.method, request.url, body);
      if (result.binary) { response.writeHead(200, { 'content-type': result.type, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' }); return response.end(result.binary); }
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return response.end(JSON.stringify(result.json));
    } catch (error) {
      const status = error.status ?? 500;
      if (status >= 500) console.error('[Azeroth]', error);
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      return response.end(JSON.stringify({ error: status >= 500 ? 'Ошибка сервиса Azeroth Capital.' : error.message }));
    }
  });
  server.listen(PORT, '127.0.0.1', () => { console.log(`[Azeroth] service on 127.0.0.1:${PORT}, data in ${dir}`); collector.start(); });
  const shutdown = () => { collector.stop(); server.close(); try { store.close(); } catch { /* closing */ } process.exit(0); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return { server, store, collector };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) startServer();
