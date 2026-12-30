import { CACHE_TTL_MS, TABLES } from './config.mjs';
import { HttpError, NotSignedIn, Unreachable } from './client.mjs';

/**
 * The single layer of operations on AI Project data. The CRM interface calls it through HTTP today; an MCP server or the
 * Morgan assistant can call the same functions later. Every operation here only reads: there is no write function, by design.
 */

const STATUS_ORDER = ['todo', 'in_progress', 'review', 'done'];
export const DEFAULT_COLUMNS = Object.freeze([
  { id: 'todo', title: 'К выполнению' }, { id: 'in_progress', title: 'В работе' }, { id: 'review', title: 'Проверка' }, { id: 'done', title: 'Готово' },
]);

/** Tasks in AI Project carry priorities in two languages. */
const PRIORITY = new Map([['low', 'low'], ['низький', 'low'], ['medium', 'medium'], ['середній', 'medium'], ['high', 'high'], ['високий', 'high'], ['major', 'high'], ['critical', 'critical'], ['критичний', 'critical']]);
export const normalizePriority = (raw) => PRIORITY.get(String(raw ?? '').trim().toLowerCase()) ?? 'medium';

const CYR = { 'а': 'a', 'і': 'i', 'в': 'b', 'е': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'х': 'x' };
/** Lower-cases first, then maps Cyrillic letters that look like Latin ones, so "Наш" and "наш" (or "AI" typed with Cyrillic "АІ") compare equal. */
const latinLook = (s) => String(s ?? '').toLowerCase().replace(/[аівекмнортсх]/g, (c) => CYR[c] ?? c);
/** Full normalised form: used for exact name equality (case, punctuation, and look-alike Cyrillic letters ignored). */
export const normalizeName = (s) => latinLook(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Without the boilerplate every project name carries ("AI( … )MyChatBot"): used for looser matches. */
export const coreName = (s) => normalizeName(s).replace(/mychatbot|mbtn/g, '').replace(/^(ai|my)/, '');

const dateOnly = (value) => (value ? String(value).slice(0, 10) : null);
const iso = (value) => (value ? new Date(value).toISOString() : null);
const clip = (text, n) => { const s = String(text ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

function localToday(now) {
  const d = new Date(now());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function createOps({ client, session, links, settings, endpoints, now = () => Date.now(), ttlMs = CACHE_TTL_MS, log = () => {} }) {
  let cache = null; // { raw, fetchedAt }
  let lastError = null;
  let inflight = null;

  const consent = () => settings.read().ownerApproved === true;
  const requireConsent = () => { if (!consent()) throw new HttpError(403, 'Подключение ещё не согласовано с владельцем AI Project.', 'needs-consent'); };

  // ---- loading ---------------------------------------------------------------------------------------------------
  async function loadRaw() {
    const softly = (promise) => promise.then((rows) => ({ rows, known: true })).catch((e) => { if (e.code === 'forbidden' || e.code === 'missing') return { rows: [], known: false }; throw e; });
    const [me, profiles, allProjects, allTasks, meetings, taskStones, projectStones] = await Promise.all([
      client.rest('current_user_profile', { limit: 1 }),
      client.rest('profiles', {}).catch((e) => { if (e.code === 'forbidden' || e.code === 'missing') return []; throw e; }),
      client.restAll('projects_v2', { order: { column: 'updated_at', desc: true } }),
      client.restAll('tasks', { order: { column: 'updated_at', desc: true } }),
      client.restAll('meetings', {}).catch((e) => { if (e.code === 'forbidden' || e.code === 'missing') return []; throw e; }),
      softly(client.restAll('task_tombstones', {})),
      softly(client.restAll('project_tombstones', {})),
    ]);
    // Deleted in AI Project (tombstoned): never shown, never counted. The web app matches tasks by their client id (legacy_id).
    const goneTasks = new Set(taskStones.rows.map((r) => r.task_id).filter(Boolean));
    const goneProjects = new Set(projectStones.rows.map((r) => r.id).filter(Boolean));
    const projects = allProjects.filter((p) => !goneProjects.has(p.id));
    const alive = new Set(projects.map((p) => p.id));
    const tasks = allTasks.filter((t) => alive.has(t.project_id) && !goneTasks.has(t.legacy_id) && !goneTasks.has(t.id));
    // Participants can carry clients' e-mails and phone numbers; only their ids are needed (to tell whether a project is the user's).
    for (const project of projects) project.participants_jsonb = Array.isArray(project.participants_jsonb) ? project.participants_jsonb.map((x) => ({ id: x?.id ?? null })) : [];
    return { me: me[0] ?? null, profiles, projects, tasks, meetings: meetings.filter((m) => alive.has(m.project_id)), deletionsKnown: taskStones.known && projectStones.known, hiddenDeleted: { tasks: allTasks.length - tasks.length, projects: allProjects.length - projects.length } };
  }

  /** Reads everything once and keeps it in memory. If AI Project is unreachable the last copy is served, marked stale. */
  async function snapshot({ force = false } = {}) {
    requireConsent();
    if (!force && cache && now() - cache.fetchedAt < ttlMs) return { ...cache, stale: false, error: null };
    if (!inflight) {
      inflight = loadRaw()
        .then((raw) => { cache = { raw, fetchedAt: now() }; lastError = null; })
        .catch((error) => { lastError = { code: error.code ?? 'error', message: error.message }; log(`[aiproject] обновление не удалось: ${error.code ?? error.message}`); throw error; })
        .finally(() => { inflight = null; });
    }
    try {
      await inflight;
      return { ...cache, stale: false, error: null };
    } catch (error) {
      if (error instanceof NotSignedIn || error.code === 'forbidden' || !cache) throw error;
      return { ...cache, stale: true, error: { code: error.code ?? 'error', message: error.message } };
    }
  }

  // ---- derivation ------------------------------------------------------------------------------------------------
  function derive(snap) {
    const { raw } = snap;
    const today = localToday(now);
    const user = session.status().user;
    const me = { legacyId: raw.me?.legacy_id ?? user?.legacyId ?? null, id: raw.me?.id ?? user?.id ?? null, name: raw.me?.name ?? user?.name ?? '', role: raw.me?.role ?? user?.role ?? '' };
    const myIds = new Set([me.legacyId, me.id].filter(Boolean));
    const people = new Map();
    for (const p of raw.profiles) for (const key of [p.id, p.legacy_id]) if (key) people.set(key, { id: p.legacy_id ?? p.id, name: p.name ?? '', role: p.role ?? '' });

    const tasks = raw.tasks.map((t) => {
      const status = t.done === true ? 'done' : STATUS_ORDER.includes(t.status) ? t.status : 'todo';
      const deadline = t.deadline ? String(t.deadline) : null;
      const open = status !== 'done';
      return {
        id: t.id, legacyId: t.legacy_id ?? null, projectId: t.project_id, title: clip(t.title, 300), description: clip(t.description, 1500),
        status, rawStatus: t.status ?? null, priority: normalizePriority(t.priority), rawPriority: t.priority ?? null,
        category: t.category ?? null, tags: Array.isArray(t.tags) ? t.tags.map(String) : [], responsible: t.responsible ? String(t.responsible) : null,
        clientResponsible: t.client_responsible || null, deadline, open, overdue: open && Boolean(deadline) && dateOnly(deadline) < today,
        createdAt: t.created_at ?? null, updatedAt: t.updated_at ?? null,
        createdBy: people.get(t.created_by)?.name || null,
      };
    });
    const tasksByProject = new Map();
    for (const t of tasks) { if (!tasksByProject.has(t.projectId)) tasksByProject.set(t.projectId, []); tasksByProject.get(t.projectId).push(t); }
    const meetingsByProject = new Map();
    for (const m of raw.meetings) { if (!meetingsByProject.has(m.project_id)) meetingsByProject.set(m.project_id, []); meetingsByProject.get(m.project_id).push(m); }

    const nameCount = new Map();
    for (const p of raw.projects) { const k = normalizeName(p.name); nameCount.set(k, (nameCount.get(k) ?? 0) + 1); }
    const linksByProject = new Map();
    for (const l of links.all()) { if (!linksByProject.has(l.aiProjectId)) linksByProject.set(l.aiProjectId, []); linksByProject.get(l.aiProjectId).push(l); }

    const projects = raw.projects.map((p) => {
      const own = tasksByProject.get(p.id) ?? [];
      const open = own.filter((t) => t.open);
      const overdue = open.filter((t) => t.overdue);
      const deadlines = open.map((t) => dateOnly(t.deadline)).filter(Boolean).sort();
      const stamps = [p.updated_at, ...own.map((t) => t.updatedAt), ...(meetingsByProject.get(p.id) ?? []).map((m) => m.updated_at)].filter(Boolean).map((s) => Date.parse(s)).filter(Number.isFinite);
      const lastActivity = stamps.length ? Math.max(...stamps) : null;
      const participants = Array.isArray(p.participants_jsonb) ? p.participants_jsonb : [];
      const reasons = [];
      if (myIds.has(p.integrator_id)) reasons.push('integrator');
      if (myIds.has(p.manager_id)) reasons.push('manager');
      if (myIds.has(p.created_by)) reasons.push('creator');
      if (participants.some((x) => myIds.has(x?.id))) reasons.push('participant');
      return {
        id: p.id, name: p.name ?? '', company: p.company ?? '', description: clip(p.description, 600), status: p.status ?? '', warmth: p.warmth ?? '',
        integratorId: p.integrator_id ?? null, managerId: p.manager_id ?? null,
        integrator: people.get(p.integrator_id)?.name || null, manager: people.get(p.manager_id)?.name || null,
        startDate: dateOnly(p.start_date), endDate: dateOnly(p.end_date), createdAt: p.created_at ?? null, updatedAt: p.updated_at ?? null,
        mine: reasons.length > 0, mineReasons: reasons,
        tasks: { open: open.length, overdue: overdue.length, done: own.length - open.length, total: own.length },
        nextDeadline: deadlines.find((d) => d >= today) ?? null, oldestOverdue: overdue.map((t) => dateOnly(t.deadline)).sort()[0] ?? null,
        responsibles: [...new Set(open.map((t) => t.responsible).filter(Boolean))],
        lastActivity: lastActivity ? new Date(lastActivity).toISOString() : null,
        idleDays: lastActivity ? Math.floor((now() - lastActivity) / 86_400_000) : null,
        sameNameCount: nameCount.get(normalizeName(p.name)) ?? 1,
        links: (linksByProject.get(p.id) ?? []).map((l) => ({ kind: l.kind, targetId: l.targetId, linkedAt: l.linkedAt })),
        url: `${endpoints.appUrl}/projects/${encodeURIComponent(p.id)}`,
        kanbanColumns: parseColumns(p.kanban_columns_jsonb),
      };
    });
    return { me, today, projects, tasks, tasksByProject, meetingsByProject, people };
  }

  function parseColumns(value) {
    if (!Array.isArray(value) || value.length === 0) return DEFAULT_COLUMNS.map((c) => ({ ...c }));
    const cols = value.map((c) => ({ id: String(c?.id ?? ''), title: String(c?.label ?? c?.title ?? c?.name ?? c?.id ?? '') })).filter((c) => c.id);
    return cols.length ? cols : DEFAULT_COLUMNS.map((c) => ({ ...c }));
  }

  const freshness = (snap) => ({ fetchedAt: new Date(snap.fetchedAt).toISOString(), ageSec: Math.max(0, Math.round((now() - snap.fetchedAt) / 1000)), stale: snap.stale, error: snap.error });

  // ---- operations ------------------------------------------------------------------------------------------------
  const api = {
    consent,
    reset() { cache = null; lastError = null; },
    async status() {
      const s = session.status();
      let connection = 'connected';
      if (!consent()) connection = 'needs-consent';
      else if (!s.signedIn) connection = 'needs-login';
      else if (lastError?.code === 'needs-login') connection = 'needs-login';
      else if (lastError && (lastError.code === 'unreachable')) connection = 'offline';
      else if (lastError) connection = 'error';
      else if (!cache) connection = 'idle';
      return {
        consent: consent(), connection, email: s.email, user: s.user, accounts: s.accounts, accessValidUntil: s.accessValidUntil,
        fetchedAt: cache ? new Date(cache.fetchedAt).toISOString() : null, ageSec: cache ? Math.round((now() - cache.fetchedAt) / 1000) : null,
        ttlSec: Math.round(ttlMs / 1000), lastError: lastError?.message ?? s.lastError ?? null, appUrl: endpoints.appUrl,
        readOnly: settings.read().writesEnabled !== true, writesEnabled: settings.read().writesEnabled === true, tables: Object.keys(TABLES),
      };
    },

    async overview({ force = false } = {}) {
      const snap = await snapshot({ force });
      const d = derive(snap);
      const statuses = {};
      for (const p of d.projects) statuses[p.status || '—'] = (statuses[p.status || '—'] ?? 0) + 1;
      const labels = new Map();
      for (const t of d.tasks) if (t.open && t.responsible) labels.set(t.responsible, (labels.get(t.responsible) ?? 0) + 1);
      const me = d.me.name.trim().toLowerCase();
      return {
        people: [...new Map(snap.raw.profiles.map((p) => [p.legacy_id ?? p.id, { id: p.legacy_id ?? p.id, name: p.name ?? '', role: p.role ?? '' }])).values()].filter((p) => p.id && p.name).sort((a, b) => a.name.localeCompare(b.name)),
        warmths: [...new Set(d.projects.map((p) => p.warmth).filter(Boolean))].sort(),
        ...freshness(snap), deletionsKnown: snap.raw.deletionsKnown, hiddenDeleted: snap.raw.hiddenDeleted, today: d.today, me: { name: d.me.name, role: d.me.role },
        projects: d.projects, statuses,
        responsibles: [...labels.entries()].sort((a, b) => b[1] - a[1]).map(([label, open]) => ({ label, open, likelyMe: me.length >= 3 && label.toLowerCase().includes(me) })),
        totals: { projects: d.projects.length, mine: d.projects.filter((p) => p.mine).length, openTasks: d.tasks.filter((t) => t.open).length, overdueTasks: d.tasks.filter((t) => t.overdue).length },
      };
    },

    /** One project with every task, its meetings and a merged activity feed. The events table is read for this project only. */
    async project(id, { force = false } = {}) {
      const snap = await snapshot({ force });
      const d = derive(snap);
      const project = d.projects.find((p) => p.id === id);
      if (!project) throw new HttpError(404, 'Проект не найден среди доступных вашему аккаунту.', 'not-found');
      const tasks = (d.tasksByProject.get(id) ?? []).slice().sort((a, b) => (a.deadline ?? '9').localeCompare(b.deadline ?? '9'));
      const taskTitle = new Map(tasks.map((t) => [t.legacyId ?? t.id, t.title]).concat(tasks.map((t) => [t.id, t.title])));
      const meetings = (d.meetingsByProject.get(id) ?? []).map((m) => ({ id: m.id, title: clip(m.title, 200), date: m.date ?? null, updatedAt: m.updated_at ?? null })).sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
      let events = []; let eventsNote = null;
      try {
        events = (await client.rest('project_events', { filters: { project_id: id }, order: { column: 'at', desc: true }, limit: 100 })).map((e) => ({
          at: e.at, kind: e.kind, field: e.field ?? null, from: clip(e.from_value, 120), to: clip(e.to_value, 120), source: e.source ?? null, actorRole: e.actor_role ?? null, task: taskTitle.get(e.task_id) ?? null,
        }));
      } catch (error) { if (error instanceof NotSignedIn) throw error; eventsNote = 'Журнал событий недоступен.'; }
      const activity = [
        ...events.map((e) => ({ at: e.at, type: 'event', text: describeEvent(e), source: e.source })),
        ...tasks.filter((t) => t.updatedAt).map((t) => ({ at: t.updatedAt, type: 'task', text: `Задача «${t.title}» — ${t.status === 'done' ? 'готово' : 'обновлена'}` })),
        ...meetings.filter((m) => m.updatedAt).map((m) => ({ at: m.updatedAt, type: 'meeting', text: `Встреча «${m.title}»` })),
      ].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 60);
      return { ...freshness(snap), today: d.today, project, columns: project.kanbanColumns, tasks, meetings, activity, eventsNote, sameName: d.projects.filter((p) => p !== project && normalizeName(p.name) === normalizeName(project.name)).map((p) => ({ id: p.id, status: p.status, updatedAt: p.updatedAt, url: p.url })) };
    },

    /** Candidates for linking. Never links anything: an exact, unique name is only a suggestion the user has to confirm. */
    async match(queries, { force = false } = {}) {
      const snap = await snapshot({ force });
      const d = derive(snap);
      const full = d.projects.map((p) => ({ p, n: normalizeName(p.name), c: coreName(p.name), co: coreName(p.company) }));
      const brief = (p) => ({ id: p.id, name: p.name, company: p.company, status: p.status, updatedAt: p.updatedAt, openTasks: p.tasks.open, url: p.url });
      return {
        ...freshness(snap),
        results: (queries ?? []).slice(0, 200).map(({ key, name }) => {
          const n = normalizeName(name); const c = coreName(name);
          if (!n) return { key, status: 'none', candidates: [] };
          const exact = full.filter((x) => x.n === n);
          if (exact.length === 1) return { key, status: 'exact', candidates: [brief(exact[0].p)] };
          if (exact.length > 1) return { key, status: 'ambiguous', candidates: exact.slice(0, 6).map((x) => brief(x.p)) };
          const loose = c.length >= 4 ? full.filter((x) => (x.c.length >= 4 && (x.c.includes(c) || c.includes(x.c))) || (x.co.length >= 4 && (x.co.includes(c) || c.includes(x.co)))) : [];
          if (loose.length === 1) return { key, status: 'probable', candidates: [brief(loose[0].p)] };
          if (loose.length > 1) return { key, status: 'ambiguous', candidates: loose.slice(0, 6).map((x) => brief(x.p)) };
          return { key, status: 'none', candidates: [] };
        }),
      };
    },

    /** What a conversation's side panel needs: the projects already linked to this chat or its folders, plus a suggestion if none. */
    async chatContext({ chatId, alsoChatIds = [], folderIds = [], agentName = '' }) {
      // alsoChatIds: the basic group this supergroup replaced; its links still belong here.
      const linked = [...links.forTargets('chat', [String(chatId), ...alsoChatIds.map(String)]), ...links.forTargets('folder', folderIds.map(String))];
      const snap = await snapshot();
      const d = derive(snap);
      const byId = new Map(d.projects.map((p) => [p.id, p]));
      const projects = [...new Set(linked.map((l) => l.aiProjectId))].map((id) => byId.get(id)).filter(Boolean).map((p) => ({
        ...p, linkedVia: linked.filter((l) => l.aiProjectId === p.id).map((l) => l.kind),
        openTasks: (d.tasksByProject.get(p.id) ?? []).filter((t) => t.open).sort((a, b) => (a.deadline ?? '9').localeCompare(b.deadline ?? '9')).slice(0, 30)
          .map((t) => ({ id: t.id, title: t.title, status: t.status, priority: t.priority, deadline: t.deadline, overdue: t.overdue, responsible: t.responsible })),
      }));
      const missing = linked.filter((l) => !byId.has(l.aiProjectId)).map((l) => l.aiProjectId);
      const suggestion = projects.length === 0 && agentName ? (await api.match([{ key: 'agent', name: agentName }])).results[0] : null;
      return { ...freshness(snap), projects, missingProjectIds: [...new Set(missing)], suggestion };
    },

    link: (body) => links.add({ ...body, confirmedBy: 'user' }),
    unlink: (body) => links.remove(body),
    links: () => links.all(),
  };
  return api;
}

function describeEvent(e) {
  const label = { task_created: 'Создана задача', task_changed: 'Изменена задача', task_deleted: 'Удалена задача', field_changed: 'Изменено поле', project_created: 'Проект создан', project_deleted: 'Проект удалён', baseline: 'Начальное состояние' }[e.kind] ?? e.kind;
  const what = e.task ? ` «${e.task}»` : '';
  const change = e.field ? ` (${e.field}: ${e.from || '—'} → ${e.to || '—'})` : '';
  return `${label}${what}${change}`;
}
