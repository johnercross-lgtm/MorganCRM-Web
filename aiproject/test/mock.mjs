import http from 'node:http';

/**
 * A stand-in for AI Project's Supabase (Auth + PostgREST), for tests and for demos. Everything in it is invented.
 * It rotates refresh tokens like the real one (an old refresh token is refused), can fail on demand, and records every request
 * so a test can prove which tables and columns were asked for and that nothing but GET (and auth) was ever sent.
 */
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const jwt = (claims) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.fake-signature`;

export const SECOND_USER = { email: 'second@example.test', password: 'second-password-2', legacyId: 'u_other', id: '22222222-2222-4222-8222-222222222222', name: 'Денис', role: 'integrator' };
export const DEMO_USER = { email: 'demo@example.test', password: 'demo-password-1', legacyId: 'u_me', id: '11111111-1111-4111-8111-111111111111', name: 'Евгений', role: 'integrator' };

const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString();
const dl = (n) => `${day(n).slice(0, 10)}T00:00:00+00:00`;

export function demoSeed() {
  const P = (id, name, company, status, warmth, extra = {}) => ({
    id, name, company, description: '', status, warmth, org_id: 'org_demo', integrator_id: 'u_me', manager_id: 'u_boss', created_by: 'u_me',
    participants_jsonb: [], kanban_columns_jsonb: null, created_at: day(-120), updated_at: day(-3), start_date: day(-100).slice(0, 10), end_date: null, ...extra,
  });
  const projects = [
    P('p_clinic', 'AI( mirumclinic Медецина)MyChatBot', 'mirumclinic', 'В роботі', '🔥 Гарячий', { updated_at: day(-1), description: 'Бот-адміністратор клініки: запис на прийом, нагадування.' }),
    P('p_logistics', 'АІ(Jarotrans Логістика)MyChatBot', 'Jarotrans', 'В роботі', '🟡 Теплий', { updated_at: day(-9) }),
    P('p_amway_1', 'AI(Amway)MyChatBot', 'Amway', 'Переговори', '🟡 Теплий', { updated_at: day(-20) }),
    P('p_amway_2', 'AI(Amway)MyChatBot', 'Amway', 'В роботі', '🔵 Холодний', { updated_at: day(-2) }),
    P('p_school', 'AI (Greenforest школа англійської) MyChatBot', 'Greenforest', 'В роботі', '🟡 Теплий', { updated_at: day(-40) }),
    P('p_shop', 'AI (Садочок мережа товарів для саду) MyChatBot', 'Садочок', 'Переговори', '🔥 Гарячий', { updated_at: day(-5) }),
    P('p_paused', 'AI(продаж таунхаусів)MyChatBot', 'Таунхаус', 'На паузі', '⚫ Мертвий', { updated_at: day(-80) }),
    P('p_done', 'AI(Освіта приватні школи)MyChatBot', 'Освіта', 'Завершено', '🟡 Теплий', { updated_at: day(-30), end_date: day(-30).slice(0, 10) }),
    P('p_other', 'AI (Royale Chain) MyChatBot', 'Royale Chain', 'В роботі', '🟡 Теплий', { integrator_id: 'u_other', manager_id: 'u_other', created_by: 'u_other', updated_at: day(-4) }),
  ];
  const T = (id, project_id, title, o = {}) => ({
    id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`, legacy_id: `t_${id}`, project_id, title, done: false, tags: ['task'], created_at: day(-30), updated_at: day(-2),
    created_by: 'u_me', status: 'todo', priority: 'medium', deadline: null, responsible: null, category: 'task', description: '', client_responsible: null, ...o,
  });
  const tasks = [
    T(1, 'p_clinic', 'Налаштувати інтеграцію з календарем', { status: 'in_progress', priority: 'high', deadline: dl(-2), responsible: 'Denis (MyChatBot)' }),
    T(2, 'p_clinic', 'Перевірити відповіді агента на прайс', { status: 'todo', priority: 'Високий', deadline: dl(3), responsible: 'інтегратор' }),
    T(3, 'p_clinic', 'Підключити WhatsApp', { status: 'review', priority: 'medium', deadline: dl(7) }),
    T(4, 'p_clinic', 'Зібрати базу знань', { done: true, status: 'done', priority: 'low' }),
    T(5, 'p_logistics', 'Узгодити сценарій розрахунку вартості', { status: 'todo', priority: 'Критичний', deadline: dl(-9), responsible: 'Евгений (MyChatBot)' }),
    T(6, 'p_logistics', 'Тест на реальних запитах', { status: 'in_progress', priority: 'Середній', deadline: dl(1), responsible: 'Евгений (MyChatBot)' }),
    T(7, 'p_amway_1', 'Підготувати комерційну пропозицію', { status: 'todo', priority: 'medium', deadline: dl(10) }),
    T(8, 'p_amway_2', 'Навчити агента каталогу', { status: 'in_progress', priority: 'Major', deadline: dl(2), responsible: 'Анжеліка (MyChatBot)' }),
    T(9, 'p_shop', 'Демонстрація клієнту', { status: 'todo', priority: 'high', deadline: dl(0), responsible: 'Евгений (MyChatBot)' }),
    T(10, 'p_school', 'Налаштувати відповіді про розклад', { status: 'todo', priority: 'Низький' }),
    T(11, 'p_other', 'Чужий проєкт: оновити промпт', { status: 'todo', priority: 'medium', deadline: dl(-1), responsible: 'інтегратор' }),
  ];
  const meetings = [{ id: 'm1', legacy_id: 'm1', project_id: 'p_clinic', title: 'Дзвінок з адміністратором клініки', date: day(-6), created_at: day(-6), updated_at: day(-6) }];
  const profiles = [
    { id: DEMO_USER.id, legacy_id: 'u_me', name: DEMO_USER.name, role: 'integrator', password: 'SECRET-SHOULD-NEVER-LEAK', login: 'secret-login', tg_user_id: '999' },
    { id: 'uuid-boss', legacy_id: 'u_boss', name: 'Юрій', role: 'superadmin', password: 'SECRET-SHOULD-NEVER-LEAK', login: 'x', tg_user_id: '1' },
    { id: 'uuid-other', legacy_id: 'u_other', name: 'Денис', role: 'integrator', password: 'SECRET-SHOULD-NEVER-LEAK', login: 'y', tg_user_id: '2' },
  ];
  const project_events = [
    { id: 1, at: day(-1), project_id: 'p_clinic', task_id: 't_1', actor_role: 'integrator', source: 'web', kind: 'task_changed', field: 'status', from_value: 'todo', to_value: 'in_progress' },
    { id: 2, at: day(-12), project_id: 'p_clinic', task_id: 't_4', actor_role: 'integrator', source: 'web', kind: 'task_changed', field: 'done', from_value: 'false', to_value: 'true' },
  ];
  const current_user_profile = [{ id: DEMO_USER.id, legacy_id: 'u_me', name: DEMO_USER.name, role: 'integrator' }];
  // tg_token exists in the real projects table: seeded here so a test can prove it is never requested.
  for (const p of projects) p.tg_token = 'SECRET-TG-TOKEN-SHOULD-NEVER-LEAK';
  // Deleted in AI Project = a row stays in `tasks`/`projects_v2` and its id is listed in a tombstone table.
  tasks.push(T(98, 'p_clinic', 'Удалённая задача (tombstone)', { status: 'todo', deadline: dl(-30) }));
  projects.push(P('p_gone', 'AI(удалённый проект)MyChatBot', 'Gone', 'В роботі', '', { updated_at: day(-1) }));
  tasks.push(T(99, 'p_gone', 'Задача удалённого проекта', { status: 'todo' }));
  const task_tombstones = [{ task_id: 't_98', project_id: 'p_clinic' }];
  const project_tombstones = [{ id: 'p_gone', deleted_at: day(-1) }];
  return { projects_v2: projects, tasks, meetings, profiles, project_events, current_user_profile, task_tombstones, project_tombstones };
}

export async function startMock({ seed = demoSeed(), accessTtlSec = 3600, port = 0 } = {}) {
  const state = { requests: [], refreshValid: new Set(), counter: 0, mode: 'ok', accessTtlSec, user: DEMO_USER, tokenAge: new Map(), seed };

  state.latest = new Map(); state.owner = new Map();
  const issue = (who = DEMO_USER) => {
    state.counter += 1;
    const refresh = `refresh-${state.counter}`;
    state.latest.set(who.email, refresh); state.owner.set(refresh, who);
    state.refreshValid = new Set(state.latest.values()); // rotation: only the newest refresh token of each account works
    const iat = Math.floor(Date.now() / 1000);
    const access = jwt({ sub: who.id, email: who.email, role: 'authenticated', iat, exp: iat + state.accessTtlSec, user_metadata: { legacy_id: who.legacyId, name: who.name, role: who.role } });
    state.validAccess = access;
    return { access_token: access, refresh_token: refresh, expires_in: state.accessTtlSec, token_type: 'bearer' };
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://mock');
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    state.requests.push({ method: req.method, path: url.pathname, search: url.search, hasAuth: Boolean(req.headers.authorization), body: raw });
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (state.mode === 'down') return req.socket.destroy();
    if (state.mode === '503') return send(503, { message: 'unavailable' });
    if (state.mode === '429') return send(429, { message: 'slow down' });

    if (url.pathname === '/auth/v1/token' && req.method === 'POST') {
      const body = JSON.parse(raw || '{}');
      const grant = url.searchParams.get('grant_type');
      if (grant === 'password') {
        for (const who of [DEMO_USER, SECOND_USER]) if (body.email === who.email && body.password === who.password) return send(200, issue(who));
        return send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
      }
      if (grant === 'refresh_token') {
        if (state.refreshValid.has(body.refresh_token)) return send(200, issue(state.owner.get(body.refresh_token) ?? DEMO_USER));
        return send(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token: Already Used' });
      }
      return send(400, { error: 'unsupported_grant_type' });
    }
    if (url.pathname === '/auth/v1/logout' && req.method === 'POST') {
      try { const c = JSON.parse(Buffer.from(String(req.headers.authorization ?? '').replace(/^Bearer /, '').split('.')[1], 'base64url').toString()); state.latest.delete(c.email); } catch { state.latest.clear(); }
      state.refreshValid = new Set(state.latest.values()); return send(204, {});
    }

    if (url.pathname.startsWith('/rest/v1/')) {
      const auth = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
      let valid = false;
      try { const c = JSON.parse(Buffer.from(auth.split('.')[1], 'base64url').toString()); valid = c.role === 'authenticated' && c.exp * 1000 > Date.now() && auth === state.validAccess; } catch { valid = false; }
      if (!valid) return send(401, { code: 'PGRST301', message: 'JWT expired' });
      const table = url.pathname.slice('/rest/v1/'.length);
      if (req.method === 'PATCH' && table === 'projects_v2') {
        // PostgREST PATCH: filters id=eq. and updated_at=eq.; returns the changed rows (empty when nothing matched).
        if (state.writeMode === 'down-before') return send(503, { message: 'unavailable' });
        if (state.writeMode === 'reject') return send(403, { code: '42501', message: 'permission denied' });
        if (state.writeMode === 'hidden') return send(200, []); // RLS: the row is not editable for this account
        const body = JSON.parse(raw || '{}');
        const id = url.searchParams.get('id')?.replace(/^eq\./, ''); const at = url.searchParams.get('updated_at')?.replace(/^eq\./, '');
        const row = state.seed.projects_v2.find((x) => x.id === id && new Date(x.updated_at).getTime() === new Date(at).getTime());
        if (!row) return send(200, []);
        if (state.writeMode !== 'noop') Object.assign(row, body);
        return send(200, [{ ...row }]);
      }
      if (req.method !== 'GET') return send(405, { message: 'method not allowed in this mock' });
      if (!(table in state.seed)) return send(404, { code: 'PGRST205', message: `Could not find the table '${table}'` });
      if (state.forbidden?.has(table)) return send(403, { code: '42501', message: 'permission denied' });
      let rows = state.seed[table].map((r) => ({ ...r }));
      for (const [k, v] of url.searchParams) {
        if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
        const m = String(v).match(/^eq\.(.*)$/); if (m) rows = rows.filter((r) => String(r[k]) === m[1]);
      }
      const order = url.searchParams.get('order');
      if (order) { const [col, dir] = order.split('.'); rows.sort((a, b) => String(a[col] ?? '').localeCompare(String(b[col] ?? '')) * (dir === 'desc' ? -1 : 1)); }
      const offset = Number(url.searchParams.get('offset') ?? 0); const limit = Number(url.searchParams.get('limit') ?? 1000);
      rows = rows.slice(offset, offset + limit);
      const select = url.searchParams.get('select');
      if (select && select !== '*') { const cols = select.split(','); rows = rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]]))); }
      return send(200, rows);
    }
    // Netlify Functions: only the two the service may call exist here; every other name is a 404 (and is recorded).
    if (url.pathname.startsWith('/.netlify/functions/')) {
      const fn = url.pathname.slice('/.netlify/functions/'.length);
      const auth = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
      if (auth !== state.validAccess) return send(401, { error: 'unauthorized' });
      if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
      const body = JSON.parse(raw || '{}');
      const tasks = state.seed.tasks;
      if (state.writeMode === 'down-before') return send(503, { error: 'unavailable' });
      if (state.writeMode === 'reject') return send(400, { error: 'bad request' });
      if (state.writeMode === 'lost') { applyWrite(); return req.socket.destroy(); }
      if (state.writeMode === 'conflict') return send(409, { conflict: true, serverTask: { title: 'x', status: 'done' } });
      function applyWrite() {
        if (state.writeMode === 'noop') return;
        if (fn === 'task-create') {
          const t = body.task;
          tasks.push({ id: `uuid-${t.id}`, legacy_id: t.id, project_id: body.projectId, title: t.title, done: false, tags: [], created_at: t.created, updated_at: new Date().toISOString(), created_by: t.createdBy, status: t.status, priority: t.priority, deadline: t.deadline || null, responsible: t.responsible || null, category: t.category, description: t.description, client_responsible: null });
        } else if (fn === 'task-update') {
          const row = tasks.find((x) => x.legacy_id === body.taskId && x.project_id === body.projectId);
          if (!row) return;
          for (const [k, v] of Object.entries(body.patch)) { row[k] = k === 'deadline' ? (v ? `${v}T00:00:00+00:00` : null) : v; if (k === 'status') row.done = v === 'done'; }
          row.updated_at = new Date(Date.now() + (state.tick = (state.tick ?? 0) + 1)).toISOString();
        }
      }
      if (fn === 'task-create') { applyWrite(); return send(200, { ok: true }); }
      if (fn === 'task-update') {
        const row = tasks.find((x) => x.legacy_id === body.taskId && x.project_id === body.projectId);
        if (!row) return send(404, { notFound: true });
        if (body.clientUpdatedAt !== row.updated_at) return send(409, { conflict: true, serverTask: row });
        applyWrite(); return send(200, { ok: true });
      }
      return send(404, { error: 'unknown function' });
    }
    return send(404, { message: 'not found' });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    url: origin, state, endpoints: { supabaseUrl: origin, functionsUrl: `${origin}/.netlify/functions`, appUrl: 'https://ai-project.app', profile: 'dev_yura', anonKey: 'anon-test-key' },
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }),
  };
}
