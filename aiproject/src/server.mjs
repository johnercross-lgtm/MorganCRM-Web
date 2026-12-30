import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { createClient, HttpError } from './client.mjs';
import { dataDirectory, endpoints as readEndpoints } from './config.mjs';
import { createLinkStore } from './links.mjs';
import { createOps } from './ops.mjs';
import { createKeychain } from './secrets.mjs';
import { createSession } from './session.mjs';
import { createSettings } from './settings.mjs';
import { createWriter } from './write.mjs';
import { callTool, TOOL_DEFINITIONS } from './tools.mjs';

const text = (value, label, max = 300) => {
  const s = String(value ?? '').trim();
  if (!s || s.length > max) throw new HttpError(400, `${label}: некорректное значение.`);
  return s;
};

/** Everything the service does as a function of its collaborators, so tests can run it with a mock server and no port. */
export function createApp({ fetchImpl = fetch, secrets, dataDir = null, endpoints = readEndpoints(), now = () => Date.now(), ttlMs, log = () => {} }) {
  const settings = createSettings(dataDir, { now });
  const session = createSession({ secrets, labels: settings, now });
  const client = createClient({ fetchImpl, endpoints, getAccessToken: () => session.getAccessToken(), forceRefresh: () => session.forceRefresh() });
  session.bind(client);
  const links = createLinkStore(dataDir, { now });
  const ops = createOps({ client, session, links, settings, endpoints, now, ttlMs, log });

  const writer = createWriter({ client, ops, session, settings, dataDir, now, log });

  /** Another account sees other data: nothing cached or planned for the previous one may leak, and writing starts off again. */
  const afterAccountChange = () => { ops.reset(); writer.reset(); settings.setWritesEnabled(false); };
  const requireConsent = () => { if (!settings.read().ownerApproved) throw new HttpError(403, 'Сначала подтвердите, что владелец AI Project согласовал такое подключение.', 'needs-consent'); };

  const routes = [
    ['GET', /^\/status$/, () => ops.status()],
    ['POST', /^\/consent$/, (_, __, body) => { settings.setOwnerApproved(body.approved === true); return ops.status(); }],
    ['POST', /^\/auth\/login$/, async (_, __, body) => {
      requireConsent();
      await session.login(body.email, body.password);
      afterAccountChange();
      return ops.status();
    }],
    ['POST', /^\/auth\/logout$/, async (_, __, body) => { await session.logout(body?.email); afterAccountChange(); return ops.status(); }],
    ['POST', /^\/auth\/switch$/, async (_, __, body) => { requireConsent(); await session.switchTo(String(body?.email ?? '')); afterAccountChange(); return ops.status(); }],

    ['GET', /^\/overview$/, ([], query) => ops.overview({ force: query.force === '1' })],
    ['GET', /^\/projects\/([^/]+)$/, ([id], query) => ops.project(decodeURIComponent(id), { force: query.force === '1' })],
    ['POST', /^\/match$/, (_, __, body) => ops.match(Array.isArray(body.queries) ? body.queries.map((q) => ({ key: String(q.key ?? ''), name: String(q.name ?? '').slice(0, 300) })) : [])],
    ['POST', /^\/chat-context$/, (_, __, body) => ops.chatContext({ chatId: text(body.chatId, 'chatId', 100), alsoChatIds: (Array.isArray(body.alsoChatIds) ? body.alsoChatIds : []).slice(0, 5).map(String), folderIds: (Array.isArray(body.folderIds) ? body.folderIds : []).slice(0, 20).map(String), agentName: String(body.agentName ?? '').slice(0, 300) })],

    // Links live in the CRM's own small file; they never touch AI Project.
    ['GET', /^\/links$/, () => ({ links: ops.links() })],
    ['POST', /^\/links$/, (_, __, body) => ({ link: ops.link({ aiProjectId: text(body.aiProjectId, 'aiProjectId', 100), kind: body.kind, targetId: text(body.targetId, 'targetId', 100) }) })],
    ['POST', /^\/links\/remove$/, (_, __, body) => ({ removed: ops.unlink({ aiProjectId: String(body.aiProjectId ?? ''), kind: body.kind, targetId: String(body.targetId ?? '') }) })],

    // Writes: off until the user turns them on; every change is a plan that a person confirms (see write.mjs).
    ['POST', /^\/write\/enable$/, (_, __, body) => { settings.setWritesEnabled(body.enabled === true); return ops.status(); }],
    ['POST', /^\/write\/plan$/, (_, __, body) => (body.action === 'create_task' ? writer.planCreate(body) : body.action === 'update_task' ? writer.planUpdate(body) : body.action === 'update_project' ? writer.planProject(body) : Promise.reject(new HttpError(400, 'Неизвестное действие.')))],
    ['POST', /^\/write\/quick$/, (_, __, body) => writer.quick(body)],
    ['POST', /^\/write\/confirm$/, (_, __, body) => writer.confirm(text(body.planId, 'planId', 100))],
    ['POST', /^\/write\/cancel$/, (_, __, body) => writer.cancel(body.planId)],

    // Tools (for MCP / the assistant): reading plus *planning*. There is no confirm tool: only the CRM window confirms a write.
    ['GET', /^\/tools$/, () => ({ tools: TOOL_DEFINITIONS, readOnly: false, confirmation: 'human-in-the-crm-window' })],
    ['POST', /^\/tools\/call$/, (_, __, body) => callTool(String(body.name), body.args ?? {}, { ops, writer })],
  ];

  async function handle(method, url, body) {
    const u = new URL(url, 'http://local');
    const query = Object.fromEntries(u.searchParams);
    for (const [m, pattern, handler] of routes) {
      if (m !== method) continue;
      const match = u.pathname.match(pattern);
      if (match) return { json: await handler(match.slice(1), query, body ?? {}) };
    }
    throw new HttpError(404, 'Не найдено.');
  }
  return { handle, ops, session, writer };
}

// ---------------------------------------------------------------------------------------------------------------------
export function startServer(env = process.env, { secrets = createKeychain(), endpoints = readEndpoints(env), dir = dataDirectory(env) } = {}) {
  const PORT = Number(env.MORGANCRM_AIPROJECT_PORT ?? 8084);
  const TOKEN = env.MORGANCRM_AIPROJECT_TOKEN ?? '';
  if (!TOKEN || TOKEN.length < 24) { console.error('[AIProject] MORGANCRM_AIPROJECT_TOKEN is missing or too short; refusing to start.'); process.exit(2); }
  const app = createApp({ secrets, dataDir: dir, endpoints, log: (m) => console.log(m) });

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
        for await (const chunk of request) { size += chunk.length; if (size > 200_000) throw new HttpError(413, 'Слишком большой запрос.'); chunks.push(chunk); }
        try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { throw new HttpError(400, 'Некорректный JSON.'); }
      }
      const result = await app.handle(request.method, request.url, body);
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return response.end(JSON.stringify(result.json));
    } catch (error) {
      const status = error.status ?? 500;
      // Only the status and the safe message are logged: never a request body, a header or an upstream response.
      if (status >= 500 && !(error instanceof HttpError)) console.error('[AIProject] internal error:', error?.name ?? 'Error');
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      return response.end(JSON.stringify({ error: error instanceof HttpError ? error.message : 'Ошибка сервиса AI Project.', code: error.code ?? 'error' }));
    }
  });
  server.listen(PORT, '127.0.0.1', () => console.log(`[AIProject] service on 127.0.0.1:${PORT} (writes need confirmation), data in ${dir}`));
  const shutdown = () => { server.close(); process.exit(0); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return { server, app };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) startServer();
