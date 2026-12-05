/** Azeroth Capital: money formatting, small pure helpers and the client of the local service (through the Next proxy). */

export const SILVER = 100;
export const GOLD = 10_000;

/** Whole copper as «12з 34с 56м»; null/undefined is an honest dash, never zero. */
export function formatCopper(value: number | null | undefined, { compact = false }: { compact?: boolean } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const negative = value < 0;
  const abs = Math.abs(Math.round(value));
  const gold = Math.floor(abs / GOLD);
  const silver = Math.floor((abs % GOLD) / SILVER);
  const copper = abs % SILVER;
  let text: string;
  if (compact && gold >= 1000) text = `${(gold / 1000).toFixed(gold >= 10_000 ? 0 : 1)}k з`;
  else {
    const parts: string[] = [];
    if (gold) parts.push(`${gold.toLocaleString('ru-RU')}з`);
    if (silver || (gold && copper)) parts.push(`${silver}с`);
    if (copper || parts.length === 0) parts.push(`${copper}м`);
    text = compact && gold ? parts.slice(0, 2).join(' ') : parts.join(' ');
  }
  return negative ? `−${text}` : text;
}

/** Parses «12з 34с 56м», «2g 5s», «150» (copper). Null when it is not an amount. */
export function parseCopper(text: string | null | undefined): number | null {
  const raw = String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Number(raw);
  let total = 0;
  let matched = false;
  for (const m of raw.matchAll(/(\d+(?:[.,]\d+)?)\s*(з|g|с|s|м|c)/g)) {
    matched = true;
    const amount = Number(m[1].replace(',', '.'));
    total += Math.round(m[2] === 'з' || m[2] === 'g' ? amount * GOLD : m[2] === 'с' || m[2] === 's' ? amount * SILVER : amount);
  }
  const leftover = raw.replace(/(\d+(?:[.,]\d+)?)\s*(з|g|с|s|м|c)/g, '').trim();
  return matched && leftover === '' ? total : null;
}

/** Basis points as a percentage, e.g. 1234 → «12,3%». */
export function formatBps(bps: number | null | undefined, { sign = false }: { sign?: boolean } = {}): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return '—';
  const text = `${(Math.abs(bps) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  if (bps < 0) return `−${text}`;
  return sign && bps > 0 ? `+${text}` : text;
}

export function formatCount(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : value.toLocaleString('ru-RU');
}

/** «5 мин назад» for a Unix-seconds timestamp. */
export function formatAge(ts: number | null | undefined, nowSec: number): string {
  if (!ts) return 'нет данных';
  if (nowSec - ts < 60) return 'только что';
  const minutes = Math.round((nowSec - ts) / 60);
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} ч ${minutes % 60} мин назад`;
  return `${Math.floor(hours / 24)} дн назад`;
}

export function formatDateTime(ts: number | null | undefined): string {
  return ts ? new Date(ts * 1000).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
}

export const tone = (value: number | null | undefined): 'gain' | 'loss' | 'flat' => (!value ? 'flat' : value > 0 ? 'gain' : 'loss');

export const QUALITY_COLORS: Record<string, string> = {
  POOR: '#9d9d9d', COMMON: 'var(--az-text)', UNCOMMON: '#1f9d12', RARE: '#0070dd', EPIC: '#a335ee', LEGENDARY: '#ff8000',
};
export const qualityColor = (quality: string | null | undefined): string | undefined => (quality ? QUALITY_COLORS[quality.toUpperCase()] : undefined);

export const FRESHNESS_LABELS: Record<string, string> = {
  fresh: 'Данные свежие', aging: 'Данные стареют', stale: 'Данные устарели', none: 'Данных нет',
};

export const KIND_LABELS: Record<string, string> = {
  recipe: 'Рецепт', chain: 'Цепочка', undervalued: 'Дешевле истории', resale: 'Перепродажа', vendor_flip: 'Вендор → аукцион',
};

export const LEDGER_LABELS: Record<string, string> = {
  buy: 'Покупка', sell: 'Продажа', loot: 'Добыча', craft: 'Изготовление', expense: 'Расход', fee: 'Комиссия', deposit_lost: 'Потерянный залог', adjust: 'Корректировка',
};

export const PROFESSION_LABELS: Record<string, string> = {
  tailoring: 'Портняжное дело', cooking: 'Кулинария', skinning: 'Снятие шкур', fishing: 'Рыбная ловля',
};

/** Cumulative depth of a book as chart points. */
export function depthSeries(book: { price: number; units: number }[] | null | undefined): { x: number; y: number }[] {
  if (!book?.length) return [];
  let sum = 0;
  return book.map((level) => ({ x: level.price, y: (sum += level.units) }));
}

/** Polyline path for an SVG chart; null values break the line. */
export function linePath(points: { x: number; y: number | null }[], width: number, height: number, pad = 4): { d: string; min: number; max: number } {
  const values = points.map((p) => p.y).filter((v): v is number => v !== null);
  if (!values.length) return { d: '', min: 0, max: 0 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const xs = points.map((p) => p.x);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const sx = (x: number) => (x1 === x0 ? width / 2 : pad + ((x - x0) / (x1 - x0)) * (width - pad * 2));
  const sy = (y: number) => (max === min ? height / 2 : height - pad - ((y - min) / (max - min)) * (height - pad * 2));
  let d = '';
  let pen = false;
  for (const p of points) {
    if (p.y === null) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`;
    pen = true;
  }
  return { d, min, max };
}

// ---- service client

export class AzerothError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/azeroth${path}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new AzerothError((data as { error?: string }).error ?? `Ошибка ${response.status}`, response.status);
  return data as T;
}

export const azeroth = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
};

export const iconURL = (path: string | null | undefined): string | undefined => (path ? `/api/azeroth${path}` : undefined);

export function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '' && value !== false) search.set(key, value === true ? '1' : String(value));
  const text = search.toString();
  return text ? `?${text}` : '';
}

// ---- service types (what the views return)

export interface Freshness { state: 'fresh' | 'aging' | 'stale' | 'none'; live: boolean; message: string; ageMinutes?: number | null }

export interface Status {
  house: number; region: string; houseVerified: boolean; market: string; expectedMarket: string; freshness: Freshness; snapshotTs: number | null;
  items: number; listings: number | null; units: number | null; recipes: number; booksCached: number; booksWarming: unknown; lastError: string | null;
  refreshing: boolean; live: boolean; nextCheck: number | null; ttlDays: number; lastPurge: number | null; sources: Record<string, boolean>; now: number;
  runs: { id: number; source: string; endpoint: string; started_at: number; status: string; http_status: number | null; ms: number | null; error: string | null }[];
}

export interface MarketItem {
  itemId: number; name: string; nameRu: string | null; icon: string | null; quality: string | null; cls: string | null; sub: string | null;
  ask: number | null; median: number | null; listed: number | null; listings: number | null; depth5: number | null;
  soldEstimate: number | null; sureEstimate: number | null; sellThroughBps: number | null; grade: 'high' | 'ok' | 'low' | 'none'; liquid: boolean; outlier: 'low' | 'high' | null;
  historyDays: number; vsHistoryBps: number | null; vendorBuy: number | null; vendorSell: number | null; favorite: boolean; owned: number; nc: boolean;
}

export interface MarketList { total: number; items: MarketItem[]; limit: number; offset: number; classes: string[]; freshness: Freshness; snapshotTs: number | null }

export interface Opportunity {
  id: string; kind: string; title: string; itemId: number | null; eligibility: { state: string; usable: boolean; note: string } | null;
  capitalCopper: number; profitCopper: number; roiBps: number | null; grossCopper: number; feeCopper: number; depositLossCopper: number;
  depth: { unitsWithin5pct?: number | null } | null; soldPerDay: number | null; count: number; outputUnits: number; risks: string[]; steps: string[]; explanation: string; precision: string;
}

export interface OpportunitiesResult {
  enabled: boolean; reason: string | null; items: Opportunity[]; needsBooks: number[]; skipped: { id: string; title: string; reason: string }[]; counts: Record<string, number>;
  capital: number | null; capitalKnown: boolean; characterReady: boolean; freshness: Freshness; snapshotTs: number | null;
  rules: { feeBps: number; depositBps: number; maxVolumeShareBps: number };
}

export interface RecipeRow {
  rkey: string; name: string; product: number | null; productName: string | null; productIcon: string | null; qty: number; skill: number | null; known: boolean;
  eligibility: { state: string; usable: boolean; note: string }; reagents: { itemId: number; qty: number; name: string }[];
  feasible: boolean; reason?: string; cost?: number; salePrice?: number; net?: number; profit?: number; roiBps?: number | null; soldEstimate?: number | null;
  grade?: string; precision?: string; depositLoss?: number; yellow?: number | null; grey?: number | null; taughtBy?: unknown[];
}

export interface RecipesView { profession: string; recipes: RecipeRow[]; freshness: Freshness; snapshotTs: number | null; rules: { feeBps: number; depositBps: number }; character: { skill: number | null; known: number }; note: string }

export interface SessionRow {
  id: number; profession: string; location: string; startedAt: number; durationSec: number; note: string | null; marketValue: number | null; revenueActual: number | null;
  items: { itemId: number; qty: number; name: string; icon: string | null; unitValue?: number | null }[];
}

export interface RateStat { sessions: number; hours: number; copper: number; perHour: number | null; medianPerHour: number | null }
export interface SessionsView {
  profession: string; sessions: SessionRow[]; note: string;
  stats: { sessions: number; actual: RateStat | null; market: RateStat | null; locations: { location: string; sessions: number; actual: RateStat | null; market: RateStat | null; enough: boolean }[] };
}

export interface Position { itemId: number; qty: number; basisKnown: number; knownQty: number; unknownQty: number; name: string; icon: string | null; unitNet: number | null; valueNet: number | null; valuation: string; potentialProfit: number | null }
export interface LedgerEntry { id: number; ts: number; type: string; itemId: number | null; qty: number | null; totalCopper: number | null; feeCopper: number | null; rkey: string | null; note: string | null; profit?: number; net?: number }
export interface Simulation { id: number; kind: string; title: string; status: string; entryCost: number; exitNet: number | null; createdAt?: number; mark: { ok: boolean; exitNet?: number; pnl?: number; reason?: string } | null }

export interface PortfolioView {
  cash: number | null; moneyBase: number | null; moneyBaseTs: number | null; inventoryValue: number; inventoryValued: number; inventoryItems: number; potentialProfit: number;
  realized: { sellProfit: number; expenses: number; depositLost: number; extraFees: number; net: number; proceeds: number; unknownBasisProceeds: number };
  positions: Position[]; warnings: string[]; entries: LedgerEntry[]; simulations: Simulation[]; freshness: Freshness; note: string;
}

export interface OverviewView {
  status: Status;
  capital: { cash: number | null; inventoryValue: number; equity: number | null; realizedNet: number; potentialProfit: number; inventoryItems: number };
  dynamics: { cash: { ts: number; cash: number | null }[]; equity: { ts: number; equity: number }[] };
  opportunities: { enabled: boolean; reason: string | null; top: Opportunity[]; total: number; needsBooks: number };
  simulations: number;
  character: CharacterView;
}

export interface CharacterView {
  name: string; race: string; class: string; spec: string; market: string; level: number | null; skills: Record<string, number | null>; money: number | null;
  moneyBase: number | null; moneyBaseTs: number | null; knownRecipes: string[]; updatedAt: number | null;
  professions: { id: string; title: string; kind: string }[]; inventory: Position[] | { itemId: number; qty: number; name: string }[];
}

export interface ItemView {
  item: { itemId: number; name: string; nameRu: string | null; icon: string | null; quality: string | null; cls: string | null; sub: string | null; ilvl: number | null; vendorBuy: number | null; vendorSell: number | null } | null;
  row: MarketItem | null; flags: { outlier: string | null; reference: number | null } | null; freshness: Freshness; snapshotTs: number | null;
  book: { price: number; units: number; cumulative: number }[] | null; bookLoaded: boolean; bookTotalUnits: number | null; bookMore: number; marketValue15: number | null;
  series: { ts?: number; t?: number; [key: string]: unknown }[]; daily: { [key: string]: unknown }[]; ownHours: number;
  usedIn: { rkey: string; name: string; profession: string }[]; madeBy: { rkey: string; name: string; profession: string; skill: number | null }[]; note: string;
  detailFetchedAt: number | null; detailStale: boolean;
}

export interface SettingsView { settings: Record<string, number | boolean | string | Record<string, boolean>>; verifications: unknown[] }
