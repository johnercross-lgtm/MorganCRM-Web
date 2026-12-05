import { gunzipSync } from 'node:zlib';
import { USER_AGENT } from './config.mjs';

/**
 * One polite HTTP client for every source: a self-identifying User-Agent, gzip, a timeout, a minimum
 * gap between requests to the same host (the sources ask for about one request a second at most), and a
 * record of every call so the UI can show what was fetched and when. It only ever sends GET.
 */
export function createHttp({ now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), fetchImpl = fetch, log = () => {} } = {}) {
  const lastCall = new Map();
  const gaps = new Map([['auctionhouse.tk.gg', 1100], ['umbralmarket.com', 1100], ['forever-ah.com', 1500]]);
  // A single chain so that concurrent callers on one host still keep the gap.
  const chains = new Map();

  async function schedule(host) {
    const previous = chains.get(host) ?? Promise.resolve();
    let release;
    const mine = new Promise((resolve) => { release = resolve; });
    chains.set(host, previous.then(() => mine));
    await previous;
    const wait = (lastCall.get(host) ?? 0) + (gaps.get(host) ?? 1000) - now();
    if (wait > 0) await sleep(wait);
    return () => { lastCall.set(host, now()); release(); };
  }

  async function getJson(url, { source, endpoint, timeoutMs = 60_000, record } = {}) {
    const host = new URL(url).host;
    const done = await schedule(host);
    const started = now();
    let status = null;
    try {
      const response = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT, 'accept': 'application/json', 'accept-encoding': 'gzip' }, signal: AbortSignal.timeout(timeoutMs) });
      status = response.status;
      const buffer = Buffer.from(await response.arrayBuffer());
      // fetch already undoes Content-Encoding; only a body that still starts with the gzip magic is unpacked here
      const text = (buffer[0] === 0x1f && buffer[1] === 0x8b ? gunzipSync(buffer) : buffer).toString('utf8');
      if (!response.ok) throw Object.assign(new Error(`HTTP ${status}${text ? `: ${text.slice(0, 120)}` : ''}`), { status, retryAfter: Number(response.headers.get('retry-after')) || undefined });
      const json = JSON.parse(text);
      record?.({ source, endpoint, startedAt: Math.floor(started / 1000), status: 'ok', httpStatus: status, bytes: buffer.length, ms: now() - started });
      return json;
    } catch (error) {
      record?.({ source, endpoint, startedAt: Math.floor(started / 1000), status: 'error', httpStatus: status ?? error.status ?? null, ms: now() - started, error: String(error.message).slice(0, 200) });
      log(`[azeroth] ${source} ${endpoint}: ${error.message}`);
      throw error;
    } finally {
      done();
    }
  }
  return { getJson };
}
