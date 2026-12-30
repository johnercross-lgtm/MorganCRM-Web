/** AI Project: types, small pure helpers and the client of the local service through the Next proxy. */

export type Connection = 'needs-consent' | 'needs-login' | 'idle' | 'connected' | 'offline' | 'error';

export interface ApStatus {
  consent: boolean; connection: Connection; email: string; user: { legacyId: string | null; id: string | null; name: string; role: string } | null;
  accounts?: { email: string; name: string; active: boolean }[];
  accessValidUntil: number | null; fetchedAt: string | null; ageSec: number | null; ttlSec: number; lastError: string | null; appUrl: string; readOnly: boolean; writesEnabled: boolean;
}

export interface ApWriteChange { label: string; from: string; to: string }
export interface ApWritePlan { planId: string; action: 'create_task' | 'update_task' | 'update_project'; projectId: string; projectName: string; taskId: string | null; title: string; changes: ApWriteChange[]; warnings: string[]; blockers: string[]; expiresInSec: number }
export interface ApWriteResult {
  planId: string; action: string; projectId: string; taskId: string | null; ok: boolean; outcome: 'created' | 'updated' | 'conflict' | 'rejected' | 'unknown';
  verified?: boolean; mismatches?: { field: string; expected: string; actual: string }[]; retryable?: boolean; message: string; server?: Record<string, string | null>;
}
export interface ApTaskInput { title?: string; description?: string; status?: string; priority?: 'low' | 'medium' | 'high'; deadline?: string; responsible?: string }

export interface Freshness { fetchedAt: string; ageSec: number; stale: boolean; error: { code: string; message: string } | null }

export interface ApProject {
  id: string; name: string; company: string; description: string; status: string; warmth: string; integrator: string | null; manager: string | null; integratorId: string | null; managerId: string | null;
  startDate: string | null; endDate: string | null; createdAt: string | null; updatedAt: string | null; mine: boolean; mineReasons: string[];
  tasks: { open: number; overdue: number; done: number; total: number }; nextDeadline: string | null; oldestOverdue: string | null;
  responsibles: string[]; lastActivity: string | null; idleDays: number | null; sameNameCount: number;
  links: { kind: 'chat' | 'folder'; targetId: string; linkedAt: number }[]; url: string; kanbanColumns: { id: string; title: string }[];
}

export interface ApOverview extends Freshness {
  /** false when AI Project's deletion lists could not be read: deleted tasks/projects may then still be shown. */
  deletionsKnown: boolean; hiddenDeleted: { tasks: number; projects: number };
  people: { id: string; name: string; role: string }[]; warmths: string[];
  today: string; me: { name: string; role: string }; projects: ApProject[]; statuses: Record<string, number>;
  responsibles: { label: string; open: number; likelyMe: boolean }[];
  totals: { projects: number; mine: number; openTasks: number; overdueTasks: number };
}

export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'done';
export type Priority = 'low' | 'medium' | 'high' | 'critical';

export interface ApTask {
  id: string; legacyId: string | null; projectId: string; title: string; description: string; status: TaskStatus; rawStatus: string | null;
  priority: Priority; rawPriority: string | null; category: string | null; tags: string[]; responsible: string | null; clientResponsible: string | null;
  deadline: string | null; open: boolean; overdue: boolean; createdAt: string | null; updatedAt: string | null; createdBy: string | null;
}

export interface ApDetail extends Freshness {
  today: string; project: ApProject; columns: { id: string; title: string }[]; tasks: ApTask[];
  meetings: { id: string; title: string; date: string | null; updatedAt: string | null }[];
  activity: { at: string; type: 'event' | 'task' | 'meeting'; text: string; source: string | null }[]; eventsNote: string | null;
  sameName: { id: string; status: string; updatedAt: string | null; url: string }[];
}

export interface ApCandidate { id: string; name: string; company: string; status: string; updatedAt: string | null; openTasks: number; url: string }
export interface ApMatch { key: string; status: 'exact' | 'probable' | 'ambiguous' | 'none'; candidates: ApCandidate[] }

export interface ApChatContext extends Freshness {
  projects: (ApProject & { linkedVia: string[]; openTasks: { id: string; title: string; status: TaskStatus; priority: Priority; deadline: string | null; overdue: boolean; responsible: string | null }[] })[];
  missingProjectIds: string[]; suggestion: ApMatch | null;
}

export class AiProjectError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

/** The chat list marks linked conversations; it rereads the links whenever one is made or removed. */
export const AIPROJECT_LINKS_EVENT = 'morgancrm:aiproject-links-changed';
function announceLinksChanged() { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AIPROJECT_LINKS_EVENT)); }

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/aiproject${path}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new AiProjectError((data as { error?: string }).error ?? `Ошибка ${response.status}`, response.status, (data as { code?: string }).code ?? 'error');
  return data as T;
}

export const aiproject = {
  status: () => request<ApStatus>('GET', '/status'),
  consent: (approved: boolean) => request<ApStatus>('POST', '/consent', { approved }),
  login: (email: string, password: string) => request<ApStatus>('POST', '/auth/login', { email, password }),
  logout: (email?: string) => request<ApStatus>('POST', '/auth/logout', email ? { email } : undefined),
  switchAccount: (email: string) => request<ApStatus>('POST', '/auth/switch', { email }),
  overview: (force = false) => request<ApOverview>('GET', `/overview${force ? '?force=1' : ''}`),
  project: (id: string, force = false) => request<ApDetail>('GET', `/projects/${encodeURIComponent(id)}${force ? '?force=1' : ''}`),
  match: (queries: { key: string; name: string }[]) => request<{ results: ApMatch[] }>('POST', '/match', { queries }),
  chatContext: (input: { chatId: string; alsoChatIds?: string[]; folderIds: string[]; agentName: string }) => request<ApChatContext>('POST', '/chat-context', input),
  links: () => request<{ links: { aiProjectId: string; kind: 'chat' | 'folder'; targetId: string }[] }>('GET', '/links'),
  link: (aiProjectId: string, kind: 'chat' | 'folder', targetId: string) => request('POST', '/links', { aiProjectId, kind, targetId }).then((r) => { announceLinksChanged(); return r; }),
  writeEnable: (enabled: boolean) => request<ApStatus>('POST', '/write/enable', { enabled }),
  planCreate: (projectId: string, input: ApTaskInput & { title: string }, allowDuplicate = false) => request<ApWritePlan>('POST', '/write/plan', { action: 'create_task', projectId, ...input, allowDuplicate }),
  quickTask: (projectId: string, taskId: string, status: string) => request<ApWriteResult>('POST', '/write/quick', { kind: 'task', projectId, taskId, patch: { status } }),
  quickProject: (projectId: string, patch: { status?: string; warmth?: string }) => request<ApWriteResult>('POST', '/write/quick', { kind: 'project', projectId, patch }),
  planProject: (projectId: string, patch: { managerId?: string; integratorId?: string; status?: string; warmth?: string }) => request<ApWritePlan>('POST', '/write/plan', { action: 'update_project', projectId, patch }),
  planUpdate: (projectId: string, taskId: string, patch: ApTaskInput) => request<ApWritePlan>('POST', '/write/plan', { action: 'update_task', projectId, taskId, patch }),
  confirm: (planId: string) => request<ApWriteResult>('POST', '/write/confirm', { planId }),
  cancel: (planId: string) => request<{ cancelled: boolean }>('POST', '/write/cancel', { planId }),
  unlink: (aiProjectId: string, kind: 'chat' | 'folder', targetId: string) => request('POST', '/links/remove', { aiProjectId, kind, targetId }).then((r) => { announceLinksChanged(); return r; }),
};

// ---- presentation helpers ------------------------------------------------------------------------------------------

export const CONNECTION_LABEL: Record<Connection, string> = {
  'needs-consent': 'Нужно согласование', 'needs-login': 'Нужен вход', idle: 'Готово к загрузке', connected: 'Подключено', offline: 'Нет связи', error: 'Ошибка',
};

export const PRIORITY_LABEL: Record<Priority, string> = { low: 'Низкий', medium: 'Средний', high: 'Высокий', critical: 'Критичный' };

export function formatAge(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'нет данных';
  if (seconds < 45) return 'только что';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ч назад`;
  return `${Math.floor(hours / 24)} дн назад`;
}

/** «12 дек» for an ISO date or timestamp; an honest dash when there is none. */
export function formatDay(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(/^\d{4}-\d\d-\d\d$/.test(value) ? `${value}T12:00:00` : value);
  if (Number.isNaN(date.valueOf())) return '—';
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '—';
  return `${date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '')}, ${date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
}

/** Days from `today` (YYYY-MM-DD) to a deadline: negative when it has passed. */
export function daysUntil(deadline: string | null, today: string): number | null {
  if (!deadline) return null;
  const a = Date.parse(`${deadline.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((a - b) / 86_400_000) : null;
}

export function deadlineLabel(deadline: string | null, today: string): string {
  const d = daysUntil(deadline, today);
  if (d === null) return 'без срока';
  if (d < 0) return `просрочено на ${-d} дн`;
  if (d === 0) return 'сегодня';
  if (d === 1) return 'завтра';
  return formatDay(deadline);
}

/** Short tone for a status or warmth badge. */
export function statusTone(status: string): 'good' | 'warm' | 'muted' | 'bad' {
  if (/робот|work/i.test(status)) return 'good';
  if (/перегов/i.test(status)) return 'warm';
  if (/відхил|отклон|rejected/i.test(status)) return 'bad';
  return 'muted';
}

export interface ProjectFilter { query: string; status: string; responsible: string; scope: 'mine' | 'all'; only: 'all' | 'overdue' | 'open' | 'idle' }

/** Pure, so it can be tested without the UI. */
export function filterProjects(projects: ApProject[], f: ProjectFilter): ApProject[] {
  const q = f.query.trim().toLowerCase();
  return projects.filter((p) => {
    if (f.scope === 'mine' && !p.mine) return false;
    if (f.status && p.status !== f.status) return false;
    if (f.responsible && !p.responsibles.includes(f.responsible)) return false;
    if (q && !`${p.name} ${p.company}`.toLowerCase().includes(q)) return false;
    if (f.only === 'overdue' && p.tasks.overdue === 0) return false;
    if (f.only === 'open' && p.tasks.open === 0) return false;
    if (f.only === 'idle' && !((p.idleDays ?? 0) >= 30 && /робот|перегов/i.test(p.status))) return false;
    return true;
  });
}

export function sortProjects(projects: ApProject[]): ApProject[] {
  return [...projects].sort((a, b) => b.tasks.overdue - a.tasks.overdue || (b.lastActivity ?? '').localeCompare(a.lastActivity ?? ''));
}
