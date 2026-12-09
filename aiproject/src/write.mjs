import { randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PATCH_FIELDS, WRITE_PLAN_TTL_MS } from './config.mjs';
import { HttpError, Unreachable } from './client.mjs';
import { DEFAULT_COLUMNS, normalizeName, normalizePriority } from './ops.mjs';

/**
 * Writing to AI Project: two operations (create a task, change a task's fields), each in four steps — plan, confirmation by a
 * person, write, re-read and verify. Nothing is sent at the plan step; the confirm step sends exactly what the plan showed
 * (the caller cannot alter it); an update is refused if the task changed in AI Project since the plan; the result is read back
 * and compared; every confirmed write is appended to a local audit log. Deleting and everything else is not implemented.
 */

const PRIORITIES = ['low', 'medium', 'high'];
const PRIORITY_TITLE = { low: 'Низкий', medium: 'Средний', high: 'Высокий', critical: 'Критичный' };
const day = (value) => (value ? String(value).slice(0, 10) : '');
const clean = (value, max) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function createWriter({ client, ops, session, settings, dataDir = null, now = () => Date.now(), log = () => {} }) {
  const plans = new Map();
  const auditFile = dataDir ? join(dataDir, 'audit.jsonl') : null;

  const requireEnabled = () => {
    if (settings.read().writesEnabled !== true) throw new HttpError(403, 'Запись в AI Project выключена. Включите её в разделе, чтобы создавать и менять задачи.', 'writes-disabled');
  };

  function audit(entry) {
    if (!auditFile) return;
    try {
      mkdirSync(dirname(auditFile), { recursive: true, mode: 0o700 });
      appendFileSync(auditFile, `${JSON.stringify({ at: new Date(now()).toISOString(), ...entry })}\n`, { mode: 0o600 });
      chmodSync(auditFile, 0o600);
    } catch { log('[AIProject] audit log not written'); }
  }

  function remember(plan) {
    for (const [id, p] of plans) if (p.expiresAt < now()) plans.delete(id);
    if (plans.size >= 50) plans.delete(plans.keys().next().value);
    const id = randomBytes(16).toString('hex');
    plans.set(id, { ...plan, id, state: 'planned', expiresAt: now() + WRITE_PLAN_TTL_MS });
    return plans.get(id);
  }

  const publicPlan = (p) => ({ planId: p.id, action: p.action, projectId: p.projectId, projectName: p.projectName, taskId: p.taskId ?? null, title: p.title, changes: p.changes, warnings: p.warnings, blockers: p.blockers, expiresInSec: Math.max(0, Math.round((p.expiresAt - now()) / 1000)) });

  async function project(projectId) {
    const o = await ops.overview();
    const p = o.projects.find((x) => x.id === projectId);
    if (!p) throw new HttpError(404, 'Проект не найден среди доступных вам.', 'project-missing');
    if (!p.mine) throw new HttpError(403, 'Менять задачи можно только в своих проектах (вы — интегратор, менеджер, автор или участник).', 'not-mine');
    return { o, p };
  }

  /** The current row of one task, read straight from AI Project (not from the cache). */
  async function freshTask(projectId, legacyId) {
    const rows = await client.rest('tasks', { filters: { project_id: projectId, legacy_id: legacyId }, limit: 2 });
    if (!rows[0]) return null;
    // A task deleted in AI Project still sits in the table; it must not be edited as if it were alive.
    const stones = await client.rest('task_tombstones', { filters: { task_id: legacyId }, limit: 1 }).catch(() => []);
    return stones.length ? null : rows[0];
  }

  function normalizeFields(input, columns) {
    const fields = {};
    if ('title' in input) { fields.title = clean(input.title, 200); if (!fields.title) throw new HttpError(400, 'Название задачи не может быть пустым.', 'invalid'); }
    if ('description' in input) fields.description = clean(input.description, 2000);
    if ('responsible' in input) fields.responsible = clean(input.responsible, 80);
    if ('priority' in input) { const v = String(input.priority); if (!PRIORITIES.includes(v)) throw new HttpError(400, 'Приоритет: low, medium или high.', 'invalid'); fields.priority = v; }
    if ('status' in input) { const v = String(input.status); if (!columns.includes(v)) throw new HttpError(400, 'Такого статуса нет в колонках проекта.', 'invalid'); fields.status = v; }
    if ('deadline' in input) { const v = String(input.deadline ?? '').trim(); if (v && !validDate(v)) throw new HttpError(400, 'Срок: дата в формате ГГГГ-ММ-ДД или пусто.', 'invalid'); fields.deadline = v; }
    return fields;
  }

  const api = {
    // ------------------------------------------------------------------------------------------------ step 1: plan
    async planCreate(input) {
      requireEnabled();
      const { o, p } = await project(String(input.projectId ?? ''));
      const columns = p.kanbanColumns.map((c) => c.id);
      const fields = normalizeFields({ priority: 'medium', ...input, status: 'todo', title: input.title }, columns.length ? columns : DEFAULT_COLUMNS.map((c) => c.id));
      const detail = await ops.project(p.id);
      const same = detail.tasks.filter((t) => t.open && normalizeName(t.title) === normalizeName(fields.title));
      const blockers = [];
      const warnings = [];
      if (same.length && input.allowDuplicate !== true) blockers.push('В проекте уже есть открытая задача с таким названием. Измените название или подтвердите, что дубль нужен.');
      if (same.length && input.allowDuplicate === true) warnings.push('Создаётся дубль существующей открытой задачи.');
      if (fields.deadline && fields.deadline < o.today) warnings.push('Срок уже в прошлом: задача сразу будет просроченной.');
      const changes = [['Название', '', fields.title], ['Приоритет', '', PRIORITY_TITLE[fields.priority]], ['Срок', '', fields.deadline || 'без срока'], ['Ответственный', '', fields.responsible || '—'], ['Статус', '', 'К выполнению']];
      if (fields.description) changes.push(['Описание', '', fields.description.length > 160 ? `${fields.description.slice(0, 159)}…` : fields.description]);
      return publicPlan(remember({ action: 'create_task', projectId: p.id, projectName: p.name, title: fields.title, fields, changes: changes.map(([label, from, to]) => ({ label, from, to })), warnings, blockers }));
    },

    async planUpdate(input) {
      requireEnabled();
      const { o, p } = await project(String(input.projectId ?? ''));
      const taskId = String(input.taskId ?? '');
      const current = await freshTask(p.id, taskId);
      if (!current) throw new HttpError(404, 'Задача не найдена в этом проекте.', 'task-missing');
      const columns = p.kanbanColumns.map((c) => c.id);
      const patchInput = Object.fromEntries(Object.entries(input.patch ?? {}).filter(([k]) => PATCH_FIELDS.includes(k)));
      if (!Object.keys(patchInput).length) throw new HttpError(400, 'Нечего менять.', 'invalid');
      const fields = normalizeFields(patchInput, columns.length ? columns : DEFAULT_COLUMNS.map((c) => c.id));
      const before = {
        title: current.title ?? '', description: current.description ?? '', responsible: current.responsible ?? '',
        priority: normalizePriority(current.priority), status: current.done === true ? 'done' : (current.status ?? 'todo'), deadline: day(current.deadline),
      };
      const labels = { title: 'Название', description: 'Описание', responsible: 'Ответственный', priority: 'Приоритет', status: 'Статус', deadline: 'Срок' };
      const shown = (key, value) => (key === 'priority' ? PRIORITY_TITLE[value] : key === 'status' ? (p.kanbanColumns.find((c) => c.id === value)?.title ?? value) : value);
      const changes = Object.entries(fields).filter(([k, v]) => before[k] !== v).map(([k, v]) => ({ label: labels[k], from: shown(k, before[k]) || '—', to: shown(k, v) || '—' }));
      if (!changes.length) throw new HttpError(400, 'Эти значения уже установлены.', 'no-change');
      const effective = Object.fromEntries(Object.entries(fields).filter(([k, v]) => before[k] !== v));
      const warnings = [];
      if (effective.deadline && effective.deadline < o.today) warnings.push('Срок в прошлом: задача станет просроченной.');
      return publicPlan(remember({ action: 'update_task', projectId: p.id, projectName: p.name, taskId, title: current.title ?? '', fields: effective, baseUpdatedAt: current.updated_at ?? null, changes, warnings, blockers: [] }));
    },

    cancel(planId) { return { cancelled: plans.delete(String(planId)) }; },

    // ------------------------------------------------------------------------- step 2–4: confirm, write, verify
    async confirm(planId) {
      requireEnabled();
      const plan = plans.get(String(planId));
      if (!plan || plan.expiresAt < now()) { plans.delete(String(planId)); throw new HttpError(404, 'План устарел или уже выполнен. Составьте его заново.', 'plan-missing'); }
      if (plan.blockers.length) throw new HttpError(409, plan.blockers[0], 'blocked');
      return plan.action === 'create_task' ? confirmCreate(plan) : confirmUpdate(plan);
    },
  };

  async function finish(plan, outcome) {
    audit({ action: plan.action, projectId: plan.projectId, taskId: plan.taskId ?? null, fields: Object.keys(plan.fields), ...outcome });
    try { await ops.overview({ force: true }); } catch { /* the cache refreshes on the next read */ }
    return { planId: plan.id, action: plan.action, projectId: plan.projectId, taskId: plan.taskId ?? null, ...outcome };
  }

  async function confirmCreate(plan) {
    const user = session.status().user;
    plan.taskId ??= `t_${Date.now().toString(36)}${randomBytes(4).toString('hex')}`;
    const task = {
      id: plan.taskId, created: new Date(now()).toISOString(), createdBy: user?.legacyId ?? user?.id ?? '', status: 'todo', priority: plan.fields.priority, category: 'task',
      title: plan.fields.title, description: plan.fields.description ?? '', responsible: plan.fields.responsible ?? '', clientResponsible: '', deadline: plan.fields.deadline ?? '', project_id: plan.projectId,
    };
    // A retry after an unknown outcome first looks whether the task is already there, and never sends it a second time.
    if (plan.state !== 'sent') {
      plan.state = 'sent';
      let response;
      try { response = await client.call('task-create', { task, projectId: plan.projectId }); } catch (error) {
        if (error instanceof Unreachable) return unknown(plan, 'AI Project не ответил: неизвестно, создана ли задача. Нажмите «Проверить», прежде чем повторять.');
        plans.delete(plan.id); throw error;
      }
      if (response.status >= 500) return unknown(plan, `AI Project ответил ошибкой ${response.status}: неизвестно, создана ли задача. Нажмите «Проверить».`);
      if (response.status >= 400) { plans.delete(plan.id); return finish(plan, { ok: false, outcome: 'rejected', message: `AI Project отклонил запрос (${response.status}). Ничего не создано.` }); }
    }
    const row = await freshTask(plan.projectId, plan.taskId).catch(() => null);
    if (!row) return unknown(plan, 'Запрос принят, но задача пока не видна при перечитывании. Нажмите «Проверить» чуть позже.');
    plans.delete(plan.id);
    const mismatches = compare(plan.fields, row, true);
    return finish(plan, { ok: true, outcome: 'created', verified: mismatches.length === 0, mismatches, message: mismatches.length ? 'Задача создана, но часть полей в AI Project отличается от плана.' : 'Задача создана и проверена.' });
  }

  async function confirmUpdate(plan) {
    const row = await freshTask(plan.projectId, plan.taskId);
    if (!row) { plans.delete(plan.id); throw new HttpError(404, 'Задача уже не найдена в AI Project.', 'task-missing'); }
    if (plan.state === 'sent') {
      const mismatches = compare(plan.fields, row, false);
      if (mismatches.length) return unknown(plan, 'Изменение пока не видно в AI Project. Подождите и нажмите «Проверить» ещё раз.');
      plans.delete(plan.id);
      return finish(plan, { ok: true, outcome: 'updated', verified: true, mismatches: [], message: 'Изменение применено и проверено.' });
    }
    if ((row.updated_at ?? null) !== plan.baseUpdatedAt) {
      plans.delete(plan.id);
      return finish(plan, { ok: false, outcome: 'conflict', message: 'Задачу уже изменили в AI Project после составления плана. Ничего не записано — откройте актуальную версию и повторите.', server: serverView(row) });
    }
    plan.state = 'sent';
    let response;
    try { response = await client.call('task-update', { taskId: plan.taskId, projectId: plan.projectId, patch: plan.fields, clientUpdatedAt: row.updated_at }); } catch (error) {
      if (error instanceof Unreachable) return unknown(plan, 'AI Project не ответил: неизвестно, применено ли изменение. Нажмите «Проверить».');
      plans.delete(plan.id); throw error;
    }
    if (response.status === 409 || response.body?.conflict === true) {
      plans.delete(plan.id);
      return finish(plan, { ok: false, outcome: 'conflict', message: 'AI Project сообщил о конфликте: задачу изменили одновременно. Ничего не перезаписано.', server: serverView(response.body?.serverTask ?? row) });
    }
    if (response.status >= 500) return unknown(plan, `AI Project ответил ошибкой ${response.status}: неизвестно, применено ли изменение. Нажмите «Проверить».`);
    if (response.status >= 400) { plans.delete(plan.id); return finish(plan, { ok: false, outcome: 'rejected', message: `AI Project отклонил запрос (${response.status}). Ничего не изменено.` }); }
    const after = await freshTask(plan.projectId, plan.taskId).catch(() => null);
    plans.delete(plan.id);
    const mismatches = after ? compare(plan.fields, after, false) : [{ field: 'task', expected: 'есть', actual: 'не прочитана' }];
    return finish(plan, { ok: true, outcome: 'updated', verified: mismatches.length === 0, mismatches, message: mismatches.length ? 'Запрос принят, но в AI Project значения отличаются от плана — проверьте задачу там.' : 'Изменение применено и проверено.' });
  }

  async function unknown(plan, message) {
    audit({ action: plan.action, projectId: plan.projectId, taskId: plan.taskId ?? null, fields: Object.keys(plan.fields), ok: null, outcome: 'unknown' });
    return { planId: plan.id, action: plan.action, projectId: plan.projectId, taskId: plan.taskId ?? null, ok: false, outcome: 'unknown', retryable: true, message };
  }

  function serverView(row) {
    return { title: row.title ?? '', status: row.done === true ? 'done' : (row.status ?? 'todo'), priority: normalizePriority(row.priority), deadline: day(row.deadline), responsible: row.responsible ?? '', updatedAt: row.updated_at ?? null };
  }

  /** What was asked for against what AI Project now holds. A created task also checks the fields it started with. */
  function compare(fields, row, created) {
    const actual = { title: row.title ?? '', description: row.description ?? '', responsible: row.responsible ?? '', priority: normalizePriority(row.priority), status: row.done === true ? 'done' : (row.status ?? 'todo'), deadline: day(row.deadline) };
    const expected = { ...(created ? { status: 'todo' } : {}), ...fields };
    return Object.entries(expected).filter(([k, v]) => String(actual[k] ?? '') !== String(v ?? '')).map(([k, v]) => ({ field: k, expected: v, actual: actual[k] ?? '' }));
  }

  return api;
}
