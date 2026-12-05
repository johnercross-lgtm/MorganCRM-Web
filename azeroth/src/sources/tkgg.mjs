import { TKGG } from '../config.mjs';

/** auctionhouse.tk.gg: the main source. Hourly snapshots of every auction, inferred flows, order book, daily candles. */
export function createTkgg(http, record) {
  const get = (path, endpoint, opts = {}) => http.getJson(`${TKGG}${path}`, { source: 'tkgg', endpoint, record, ...opts });
  return {
    async markets() { return get('/api/markets', 'markets'); },

    /** Vendor prices of the reagents vendors really sell (thread, vials, flux...), from the weekly recipes file. */
    async vendorPrices() {
      const raw = await get('/api/recipes', 'recipes', { timeoutMs: 90_000 });
      if (!raw.vendor || typeof raw.vendor !== 'object') throw new Error('tk.gg: в recipes нет списка вендорских цен');
      return raw.vendor;
    },

    /** The whole house in one call. Rows are normalised; `soldH` is the units sold in the latest hour (an estimate). */
    async market(key) {
      const raw = await get(`/api/m/${key}`, 'market', { timeoutMs: 90_000 });
      if (!Array.isArray(raw.items) || !Array.isArray(raw.f)) throw new Error('tk.gg: неожиданный формат ответа market');
      const at = Object.fromEntries(raw.f.map((name, index) => [name, index]));
      const num = (value) => (Number.isFinite(value) ? Math.round(value) : null);
      const rows = raw.items.map((item) => {
        const o = item.o ?? [];
        const sold = Array.isArray(item.v) ? item.v[item.v.length - 1] : null;
        return {
          id: item.id, name: item.name, quality: item.q, cls: item.cls, sub: item.sub, ilvl: item.lvl, sell: item.sell, buy: item.buy, icon: item.icon,
          nc: Boolean(item.nc), ask: num(o[at.ask]), ask2: num(o[at.ask2]), median: num(o[at.median]), listed: num(o[at.listed]), listings: num(o[at.listings]),
          depth5: num(o[at.depth5]), soldH: num(sold), vol24: num(o[at.vol24]), sure24: num(o[at.sure24]), added24: num(o[at.added24]),
          cancelled24: num(o[at.cancelled24]), expired24: num(o[at.expired24]),
        };
      });
      return { snapshotTs: raw.t ? Math.floor(raw.t / 1000) : null, house: raw.house, hours: raw.hours, rows };
    },

    /** One item: hourly series (up to 30 days), order book, inferred trades, daily candles. Fetched on demand, one at a time. */
    async item(key, id, hours = 720) {
      const raw = await get(`/api/m/${key}/item/${id}?hours=${hours}`, 'item', { timeoutMs: 45_000 });
      if (!raw.series || !Array.isArray(raw.book)) throw new Error('tk.gg: неожиданный формат ответа item');
      const s = raw.series;
      const series = s.t.map((t, i) => ({ ts: Math.floor(t / 1000), ask: s.ask[i], ask2: s.ask2[i], listed: s.listed[i], listings: s.listings[i], depth5: s.depth5[i], median: s.median[i], sold: s.sold[i], sure: s.sure[i], added: s.added[i], cancelled: s.cancelled[i], expired: s.expired[i] }));
      const daily = (raw.daily?.rows ?? []).map(([d, open, high, low, close, vol, value, listed, hours, sure]) => ({ day: Math.floor(d / 1000), open, high, low, close, vol, value, listed, hours, sure }));
      return {
        snapshotTs: raw.bookT ? Math.floor(raw.bookT / 1000) : (raw.house?.snapshot ? Math.floor(raw.house.snapshot / 1000) : null),
        item: raw.item, series, daily, method: raw.method ?? null,
        book: raw.book.map(([price, units, auctions]) => ({ price, units, auctions })), bookMore: raw.bookMore ?? 0,
        trades: (raw.trades ?? []).map(([t, price, units, sure]) => ({ ts: Math.floor(t / 1000), price, units, sure })),
      };
    },
  };
}

/** Live "new snapshot" notifications. Falls back silently to the caller's own hourly timer when WebSocket is not there. */
export function connectLive(key, onSnapshot, { log = () => {}, WebSocketImpl = globalThis.WebSocket } = {}) {
  if (!WebSocketImpl) return { close() {}, available: false };
  let socket;
  let closed = false;
  let timer;
  let backoff = 15_000;
  const open = () => {
    if (closed) return;
    try { socket = new WebSocketImpl('wss://auctionhouse.tk.gg/api/live'); } catch { return; }
    socket.onopen = () => { backoff = 15_000; try { socket.send(JSON.stringify({ type: 'sub', key })); } catch { /* closing */ } };
    socket.onmessage = (event) => {
      if (event.data === 'pong') return;
      try { const message = JSON.parse(event.data); if (message.type === 'snapshot' && message.key === key) onSnapshot(Math.floor(message.t / 1000)); } catch { /* not ours */ }
    };
    socket.onclose = () => { if (!closed) { timer = setTimeout(open, backoff); backoff = Math.min(backoff * 2, 600_000); } };
    socket.onerror = () => { log('[azeroth] tk.gg live: ошибка соединения'); };
  };
  open();
  const ping = setInterval(() => { try { if (socket?.readyState === 1) socket.send('ping'); } catch { /* ignore */ } }, 30_000);
  return { available: true, close() { closed = true; clearTimeout(timer); clearInterval(ping); try { socket?.close(); } catch { /* ignore */ } } };
}
