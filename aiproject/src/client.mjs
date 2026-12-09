import { FORBIDDEN_COLUMN, PROJECT_PATCH_COLUMNS, REQUEST_TIMEOUT_MS, TABLES, WRITE_FUNCTIONS } from './config.mjs';

export class HttpError extends Error {
  constructor(status, message, code = 'error') { super(message); this.status = status; this.code = code; }
}
/** The saved session is gone or was refused: the user has to sign in again. */
export class NotSignedIn extends HttpError {
  constructor(message = 'Войдите в AI Project заново.') { super(401, message, 'needs-login'); }
}
/** AI Project did not answer, or answered with a server error: nothing is wrong with the session. */
export class Unreachable extends HttpError {
  constructor(message = 'AI Project не отвечает.') { super(502, message, 'unreachable'); }
}

const AUTH_GRANTS = new Set(['password', 'refresh_token']);
const PAGE = 1000;
const MAX_PAGES = 20;

/**
 * The only door to AI Project. It can do exactly four things: ask Supabase Auth for a token (password or refresh grant),
 * sign the session out, and GET rows of allow-listed tables with allow-listed columns. There is no code path that sends
 * any other method to corporate data, and a column that looks like a secret is refused before the request is made.
 */
export function createClient({ fetchImpl = fetch, endpoints, getAccessToken, forceRefresh }) {
  const base = endpoints.supabaseUrl;

  async function send(url, init) {
    let response;
    try {
      response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch {
      throw new Unreachable();
    }
    return response;
  }

  async function readJson(response) {
    const text = await response.text();
    try { return text ? JSON.parse(text) : null; } catch { return null; }
  }

  function check(table, columns) {
    const allowed = TABLES[table];
    if (!allowed) throw new HttpError(500, `Таблица ${table} не входит в список разрешённых.`, 'forbidden-table');
    for (const column of columns) {
      if (!allowed.includes(column) || FORBIDDEN_COLUMN.test(column)) throw new HttpError(500, `Поле ${table}.${column} не входит в список разрешённых.`, 'forbidden-column');
    }
  }

  function buildUrl(table, { select, filters = {}, order, limit, offset }) {
    const columns = select ?? TABLES[table];
    check(table, columns);
    check(table, Object.keys(filters));
    const url = new URL(`${base}/rest/v1/${table}`);
    url.searchParams.set('select', columns.join(','));
    for (const [column, value] of Object.entries(filters)) url.searchParams.set(column, `eq.${value}`);
    if (order) { check(table, [order.column]); url.searchParams.set('order', `${order.column}.${order.desc ? 'desc' : 'asc'}`); }
    if (limit) url.searchParams.set('limit', String(limit));
    if (offset) url.searchParams.set('offset', String(offset));
    return url;
  }

  async function getOnce(url, token) {
    return send(url, { method: 'GET', headers: { apikey: endpoints.anonKey, authorization: `Bearer ${token}`, accept: 'application/json', 'accept-profile': endpoints.profile } });
  }

  /** One page of rows. A 401 means the access token was refused: refresh it once and retry. */
  async function rest(table, query = {}) {
    const url = buildUrl(table, query);
    let response = await getOnce(url, await getAccessToken());
    if (response.status === 401) response = await getOnce(url, await forceRefresh());
    const body = await readJson(response);
    if (response.ok) return Array.isArray(body) ? body : [];
    if (response.status === 401) throw new NotSignedIn();
    if (response.status === 403 || body?.code === '42501') throw new HttpError(403, 'У вашего аккаунта нет доступа к этим данным AI Project.', 'forbidden');
    if (response.status === 404 || body?.code === 'PGRST205') throw new HttpError(404, 'Раздел в AI Project не найден.', 'missing');
    if (response.status === 429) throw new Unreachable('AI Project просит подождать (слишком много запросов).');
    throw new Unreachable(`AI Project ответил ошибкой ${response.status}.`);
  }

  async function restAll(table, query = {}) {
    const rows = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const chunk = await rest(table, { ...query, limit: PAGE, offset: page * PAGE });
      rows.push(...chunk);
      if (chunk.length < PAGE) return rows;
    }
    return rows;
  }

  /** Sign-in and refresh. The password goes only to this call and is never kept. Error bodies are not echoed. */
  async function token(grant, payload) {
    if (!AUTH_GRANTS.has(grant)) throw new HttpError(500, 'Недопустимый тип входа.');
    const response = await send(`${base}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: { apikey: endpoints.anonKey, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const body = await readJson(response);
    if (response.ok && body?.access_token) return body;
    if (response.status === 400 || response.status === 401 || response.status === 422) {
      throw new NotSignedIn(grant === 'password' ? 'Неверный email или пароль.' : 'Сессия AI Project истекла: войдите заново.');
    }
    if (response.status === 429) throw new Unreachable('AI Project просит подождать перед новой попыткой входа.');
    throw new Unreachable(`AI Project не ответил на вход (${response.status}).`);
  }

  async function signOut(accessToken) {
    try { await send(`${base}/auth/v1/logout?scope=local`, { method: 'POST', headers: { apikey: endpoints.anonKey, authorization: `Bearer ${accessToken}` } }); } catch { /* the local session is forgotten either way */ }
  }

  /**
   * One of the two allowed write functions. A 401 means the request was refused before it did anything, so it is retried once
   * with a fresh token. The raw status and body go back to the caller, which decides what a failure means; a network failure
   * throws Unreachable, and the caller must treat the outcome of that write as unknown.
   */
  async function call(fn, body) {
    if (!WRITE_FUNCTIONS.includes(fn)) throw new HttpError(500, `Функция ${fn} не входит в список разрешённых.`, 'forbidden-function');
    const post = (accessToken) => send(`${endpoints.functionsUrl}/${fn}`, {
      method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', origin: endpoints.appUrl }, body: JSON.stringify(body),
    });
    let response = await post(await getAccessToken());
    if (response.status === 401) response = await post(await forceRefresh());
    if (response.status === 401) throw new NotSignedIn();
    return { status: response.status, body: await readJson(response) };
  }

  /**
   * Changes a few columns of ONE project row, only if its `updated_at` is still the one the person saw (the filter makes the
   * check and the write atomic). Partial by nature: columns not named here are never touched. Returns the status and the
   * changed rows; an empty list means nothing matched (changed meanwhile, or not allowed).
   */
  async function patchProject(id, ifUpdatedAt, patch) {
    const keys = Object.keys(patch);
    if (!keys.length || keys.some((k) => !PROJECT_PATCH_COLUMNS.includes(k))) throw new HttpError(500, 'Это поле проекта менять нельзя.', 'forbidden-column');
    if (!id || !ifUpdatedAt) throw new HttpError(500, 'Не хватает данных для безопасной записи.', 'invalid');
    const url = new URL(`${base}/rest/v1/projects_v2`);
    url.searchParams.set('id', `eq.${id}`);
    url.searchParams.set('updated_at', `eq.${ifUpdatedAt}`);
    const send1 = (accessToken) => send(url, {
      method: 'PATCH',
      headers: { apikey: endpoints.anonKey, authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json', 'accept-profile': endpoints.profile, 'content-profile': endpoints.profile, prefer: 'return=representation' },
      body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
    });
    let response = await send1(await getAccessToken());
    if (response.status === 401) response = await send1(await forceRefresh());
    if (response.status === 401) throw new NotSignedIn();
    const body = await readJson(response);
    return { status: response.status, rows: Array.isArray(body) ? body : [] };
  }

  return { rest, restAll, token, signOut, call, patchProject };
}
