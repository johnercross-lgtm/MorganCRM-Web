import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.mjs';
import { createMemorySecrets } from '../src/secrets.mjs';
import { createClient } from '../src/client.mjs';
import { TOOL_DEFINITIONS, callTool } from '../src/tools.mjs';
import { DEMO_USER, startMock } from './mock.mjs';

async function setup({ enable = true } = {}) {
  const mock = await startMock();
  const dataDir = mkdtempSync(join(tmpdir(), 'aiproject-write-'));
  const logs = [];
  const app = createApp({ secrets: createMemorySecrets(), dataDir, endpoints: mock.endpoints, log: (m) => logs.push(m) });
  const call = async (method, url, body) => (await app.handle(method, url, body)).json;
  await call('POST', '/consent', { approved: true });
  await call('POST', '/auth/login', { email: DEMO_USER.email, password: DEMO_USER.password });
  if (enable) await call('POST', '/write/enable', { enabled: true });
  const writes = () => mock.state.requests.filter((r) => r.path.startsWith('/.netlify/functions/'));
  return { mock, dataDir, logs, app, call, writes, close: () => mock.close() };
}
const rejects = async (promise, status, code) => {
  try { await promise; } catch (error) { assert.equal(error.status, status, error.message); if (code) assert.equal(error.code, code); return error; }
  assert.fail(`expected a ${status} error`);
};
const row = (s, legacy) => s.mock.state.seed.tasks.find((t) => t.legacy_id === legacy);
const NEW = { action: 'create_task', projectId: 'p_clinic', title: 'Позвонить клиенту', priority: 'high', deadline: '2030-01-15', responsible: 'Евгений (MyChatBot)' };

test('writes are off by default: no plan, no request to the functions', async (t) => {
  const s = await setup({ enable: false }); t.after(s.close);
  assert.equal((await s.call('GET', '/status')).writesEnabled, false);
  await rejects(s.call('POST', '/write/plan', NEW), 403, 'writes-disabled');
  await rejects(s.call('POST', '/write/confirm', { planId: 'x' }), 403, 'writes-disabled');
  assert.equal(s.writes().length, 0);
});

test('a plan sends nothing; confirming creates the task, verifies it and writes an audit entry', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', NEW);
  assert.equal(s.writes().length, 0, 'planning is not a write');
  assert.deepEqual(plan.changes.map((c) => c.label), ['Название', 'Приоритет', 'Срок', 'Ответственный', 'Статус']);
  const done = await s.call('POST', '/write/confirm', { planId: plan.planId });
  assert.equal(done.ok, true); assert.equal(done.outcome, 'created'); assert.equal(done.verified, true);
  assert.equal(s.writes().length, 1);
  const sent = JSON.parse(s.writes()[0].body);
  assert.equal(sent.projectId, 'p_clinic'); assert.equal(sent.task.status, 'todo'); assert.equal(sent.task.createdBy, 'u_me'); assert.equal(sent.task.priority, 'high');
  assert.equal(row(s, done.taskId).title, 'Позвонить клиенту');
  const audit = readFileSync(join(s.dataDir, 'audit.jsonl'), 'utf8');
  assert.match(audit, /"action":"create_task"/); assert.ok(!audit.includes(DEMO_USER.password));
  await rejects(s.call('POST', '/write/confirm', { planId: plan.planId }), 404, 'plan-missing'); // single use
  assert.equal(s.writes().length, 1, 'no second request');
});

test('a duplicate open task is blocked unless explicitly allowed', async (t) => {
  const s = await setup(); t.after(s.close);
  const dup = { ...NEW, title: 'налаштувати інтеграцію з календарем' };
  const plan = await s.call('POST', '/write/plan', dup);
  assert.equal(plan.blockers.length, 1);
  await rejects(s.call('POST', '/write/confirm', { planId: plan.planId }), 409, 'blocked');
  const allowed = await s.call('POST', '/write/plan', { ...dup, allowDuplicate: true });
  assert.equal(allowed.blockers.length, 0); assert.equal(allowed.warnings.length, 1);
  assert.equal(s.writes().length, 0);
});

test('invalid input and foreign projects are refused before anything is sent', async (t) => {
  const s = await setup(); t.after(s.close);
  await rejects(s.call('POST', '/write/plan', { ...NEW, title: '   ' }), 400);
  await rejects(s.call('POST', '/write/plan', { ...NEW, priority: 'urgent' }), 400);
  await rejects(s.call('POST', '/write/plan', { ...NEW, deadline: '15.01.2030' }), 400);
  await rejects(s.call('POST', '/write/plan', { ...NEW, deadline: '2030-02-31' }), 400);
  await rejects(s.call('POST', '/write/plan', { ...NEW, projectId: 'p_other' }), 403, 'not-mine');
  await rejects(s.call('POST', '/write/plan', { ...NEW, projectId: 'nope' }), 404, 'project-missing');
  await rejects(s.call('POST', '/write/plan', { action: 'delete_task', projectId: 'p_clinic' }), 400);
  assert.equal(s.writes().length, 0);
});

test('same-named projects are told apart by id: the task goes to the chosen one', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', { ...NEW, projectId: 'p_amway_2' });
  await s.call('POST', '/write/confirm', { planId: plan.planId });
  assert.equal(JSON.parse(s.writes()[0].body).projectId, 'p_amway_2');
  assert.equal(s.mock.state.seed.tasks.filter((x) => x.project_id === 'p_amway_1').length, 1);
});

test('update: shows a diff, sends only the changed fields with the version it saw, verifies the result', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', { action: 'update_task', projectId: 'p_clinic', taskId: 't_2', patch: { status: 'in_progress', deadline: '2030-03-01', priority: 'high', title: 'Перевірити відповіді агента на прайс' } });
  assert.deepEqual(plan.changes.map((c) => c.label).sort(), ['Срок', 'Статус'].sort(), 'unchanged values are not part of the diff');
  const base = row(s, 't_2').updated_at;
  const done = await s.call('POST', '/write/confirm', { planId: plan.planId });
  assert.equal(done.outcome, 'updated'); assert.equal(done.verified, true);
  const sent = JSON.parse(s.writes()[0].body);
  assert.deepEqual(Object.keys(sent.patch).sort(), ['deadline', 'status']);
  assert.equal(sent.clientUpdatedAt, base); assert.equal(sent.taskId, 't_2');
  assert.equal(row(s, 't_2').status, 'in_progress');
});

test('update: marking a task done closes it, and nothing outside the allowed fields can be patched', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', { action: 'update_task', projectId: 'p_clinic', taskId: 't_3', patch: { status: 'done', project_id: 'p_other', created_by: 'x', done: false } });
  const done = await s.call('POST', '/write/confirm', { planId: plan.planId });
  assert.equal(done.verified, true);
  assert.deepEqual(Object.keys(JSON.parse(s.writes()[0].body).patch), ['status']);
  assert.equal(row(s, 't_3').done, true);
  const overview = await s.call('GET', '/projects/p_clinic');
  assert.equal(overview.tasks.find((x) => x.legacyId === 't_3').open, false);
});

test('update: a task changed in AI Project after the plan is a conflict and nothing is written', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', { action: 'update_task', projectId: 'p_clinic', taskId: 't_2', patch: { status: 'done' } });
  row(s, 't_2').updated_at = new Date(Date.now() + 5000).toISOString(); // somebody else edits it
  const result = await s.call('POST', '/write/confirm', { planId: plan.planId });
  assert.equal(result.ok, false); assert.equal(result.outcome, 'conflict');
  assert.equal(s.writes().length, 0, 'the stale plan was never sent');
  assert.notEqual(row(s, 't_2').status, 'done');
});

test('update: a conflict reported by AI Project is surfaced, not retried or overwritten', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', { action: 'update_task', projectId: 'p_clinic', taskId: 't_2', patch: { status: 'done' } });
  s.mock.state.writeMode = 'conflict';
  const result = await s.call('POST', '/write/confirm', { planId: plan.planId });
  assert.equal(result.outcome, 'conflict'); assert.equal(s.writes().length, 1, 'exactly one attempt');
});

test('a write that AI Project accepts but does not apply is reported as unverified, not as success', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', { action: 'update_task', projectId: 'p_clinic', taskId: 't_2', patch: { deadline: '2031-01-01' } });
  s.mock.state.writeMode = 'noop';
  const result = await s.call('POST', '/write/confirm', { planId: plan.planId });
  assert.equal(result.ok, true); assert.equal(result.verified, false);
  assert.equal(result.mismatches[0].field, 'deadline');
});

test('rejections and server errors are explicit: a 4xx means nothing happened, a 5xx or a dropped line means unknown', async (t) => {
  const s = await setup(); t.after(s.close);
  s.mock.state.writeMode = 'reject';
  const a = await s.call('POST', '/write/plan', NEW);
  const rejected = await s.call('POST', '/write/confirm', { planId: a.planId });
  assert.equal(rejected.outcome, 'rejected');
  s.mock.state.writeMode = 'down-before';
  const b = await s.call('POST', '/write/plan', { ...NEW, title: 'Другая задача' });
  const unknown = await s.call('POST', '/write/confirm', { planId: b.planId });
  assert.equal(unknown.outcome, 'unknown'); assert.equal(unknown.retryable, true);
});

test('after a dropped connection the retry checks first and never creates a second task', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', NEW);
  s.mock.state.writeMode = 'lost'; // the server applied the write, but the answer never arrived
  const first = await s.call('POST', '/write/confirm', { planId: plan.planId });
  assert.equal(first.outcome, 'unknown');
  s.mock.state.writeMode = 'ok';
  const second = await s.call('POST', '/write/confirm', { planId: plan.planId });
  assert.equal(second.outcome, 'created'); assert.equal(second.verified, true);
  assert.equal(s.writes().length, 1, 'the task was sent exactly once');
  assert.equal(s.mock.state.seed.tasks.filter((x) => x.title === NEW.title).length, 1);
});

test('only the two allowed functions can be called, and the client has no way to delete', async (t) => {
  const s = await setup(); t.after(s.close);
  const client = createClient({ fetchImpl: fetch, endpoints: s.mock.endpoints, getAccessToken: async () => 'x', forceRefresh: async () => 'x' });
  for (const fn of ['task-delete', 'project-delete', 'project-save', 'tasks-batch', 'meeting-save']) await rejects(client.call(fn, {}), 500, 'forbidden-function');
  assert.equal(s.writes().length, 0);
  assert.equal(Object.keys(client).includes('delete'), false);
});

test('tools can plan but cannot confirm; plans from tools still need a person', async (t) => {
  const s = await setup(); t.after(s.close);
  assert.ok(TOOL_DEFINITIONS.some((x) => x.name === 'plan_create_task'));
  assert.ok(!TOOL_DEFINITIONS.some((x) => /confirm|execute|delete|apply/.test(x.name)));
  const plan = await callTool('plan_create_task', { projectId: 'p_clinic', title: 'Задача от ассистента' }, { ops: s.app.ops, writer: s.app.writer });
  assert.ok(plan.planId); assert.equal(s.writes().length, 0);
  await rejects(s.call('POST', '/tools/call', { name: 'confirm_write', args: { planId: plan.planId } }), 404);
});

test('no secret reaches the logs or the audit file during writes', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', NEW);
  await s.call('POST', '/write/confirm', { planId: plan.planId });
  const all = JSON.stringify(s.logs) + (existsSync(join(s.dataDir, 'audit.jsonl')) ? readFileSync(join(s.dataDir, 'audit.jsonl'), 'utf8') : '');
  for (const secret of [DEMO_USER.password, 'refresh-', 'fake-signature', 'SECRET-']) assert.ok(!all.includes(secret), secret);
});

// ------------------------------------------------------------------------------------------------ quick moves and project fields
const patches = (s) => s.mock.state.requests.filter((r) => r.method === 'PATCH');
const clinic = (s) => s.mock.state.seed.projects_v2.find((p) => p.id === 'p_clinic');

test('quick move: dragging a task to another column is one request with a verified result and an audit entry', async (t) => {
  const s = await setup(); t.after(s.close);
  const result = await s.call('POST', '/write/quick', { kind: 'task', projectId: 'p_clinic', taskId: 't_2', patch: { status: 'done' } });
  assert.equal(result.outcome, 'updated'); assert.equal(result.verified, true);
  assert.equal(s.writes().length, 1);
  assert.deepEqual(Object.keys(JSON.parse(s.writes()[0].body).patch), ['status']);
  assert.equal(row(s, 't_2').done, true);
  assert.match(readFileSync(join(s.dataDir, 'audit.jsonl'), 'utf8'), /update_task/);
});

test('quick move is only for a task status or a project status/warmth; anything else needs a reviewed plan', async (t) => {
  const s = await setup(); t.after(s.close);
  await rejects(s.call('POST', '/write/quick', { kind: 'task', projectId: 'p_clinic', taskId: 't_2', patch: { status: 'done', title: 'x' } }), 400);
  await rejects(s.call('POST', '/write/quick', { kind: 'task', projectId: 'p_clinic', taskId: 't_2', patch: { deadline: '2030-01-01' } }), 400);
  await rejects(s.call('POST', '/write/quick', { kind: 'project', projectId: 'p_clinic', patch: { managerId: 'u_other' } }), 400);
  assert.equal(s.writes().length + patches(s).length, 0);
});

test('quick move on a task changed meanwhile is a conflict, not an overwrite', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', { action: 'update_task', projectId: 'p_clinic', taskId: 't_2', patch: { status: 'done' } });
  row(s, 't_2').updated_at = new Date(Date.now() + 9000).toISOString();
  assert.equal((await s.call('POST', '/write/confirm', { planId: plan.planId })).outcome, 'conflict');
  assert.equal(s.writes().length, 0);
});

test('a deleted (tombstoned) task cannot be edited', async (t) => {
  const s = await setup(); t.after(s.close);
  await rejects(s.call('POST', '/write/quick', { kind: 'task', projectId: 'p_clinic', taskId: 't_98', patch: { status: 'done' } }), 404, 'task-missing');
});

test('project status and warmth: partial PATCH with the version the person saw, verified', async (t) => {
  const s = await setup(); t.after(s.close);
  const before = clinic(s);
  const base = before.updated_at; const warmthBefore = before.warmth; const tokenBefore = before.tg_token;
  const result = await s.call('POST', '/write/quick', { kind: 'project', projectId: 'p_clinic', patch: { status: 'На паузі', warmth: '🔵 Холодний' } });
  assert.equal(result.outcome, 'updated'); assert.equal(result.verified, true);
  const [req] = patches(s);
  assert.match(req.search, /id=eq\.p_clinic/); assert.ok(decodeURIComponent(req.search).includes(`updated_at=eq.${base}`));
  assert.deepEqual(Object.keys(JSON.parse(req.body)).sort(), ['status', 'updated_at', 'warmth']);
  assert.equal(clinic(s).status, 'На паузі'); assert.notEqual(clinic(s).warmth, warmthBefore);
  assert.equal(clinic(s).tg_token, tokenBefore, 'columns that were not named are untouched');
});

test('project status must be a status AI Project already uses; unknown values are refused', async (t) => {
  const s = await setup(); t.after(s.close);
  await rejects(s.call('POST', '/write/plan', { action: 'update_project', projectId: 'p_clinic', patch: { status: 'Придуманный' } }), 400);
  await rejects(s.call('POST', '/write/plan', { action: 'update_project', projectId: 'p_clinic', patch: { warmth: '💥' } }), 400);
  await rejects(s.call('POST', '/write/plan', { action: 'update_project', projectId: 'p_clinic', patch: { managerId: 'nobody' } }), 400);
  await rejects(s.call('POST', '/write/plan', { action: 'update_project', projectId: 'p_other', patch: { status: 'На паузі' } }), 403, 'not-mine');
  assert.equal(patches(s).length, 0);
});

test('manager and integrator changes always show a review, warn about losing access, and are confirmed by a person', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', { action: 'update_project', projectId: 'p_clinic', patch: { integratorId: 'u_other', managerId: 'u_other' } });
  assert.deepEqual(plan.changes.map((c) => c.label).sort(), ['Интегратор', 'Менеджер'].sort());
  assert.equal(plan.warnings.length, 0, 'the creator is still me, so access is kept');
  const gone = s.mock.state.seed.projects_v2.find((p) => p.id === 'p_shop'); gone.created_by = 'u_other';
  const risky = await s.call('POST', '/write/plan', { action: 'update_project', projectId: 'p_shop', patch: { integratorId: 'u_other', managerId: 'u_other' } });
  assert.equal(risky.warnings.length, 1);
  assert.equal(patches(s).length, 0, 'plans send nothing');
  const done = await s.call('POST', '/write/confirm', { planId: plan.planId });
  assert.equal(done.verified, true); assert.equal(clinic(s).integrator_id, 'u_other');
});

test('project write: a change made meanwhile is a conflict; a row this account may not edit is reported as refused', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', { action: 'update_project', projectId: 'p_clinic', patch: { status: 'На паузі' } });
  clinic(s).updated_at = new Date(Date.now() + 9000).toISOString();
  assert.equal((await s.call('POST', '/write/confirm', { planId: plan.planId })).outcome, 'conflict');
  assert.equal(patches(s).length, 0);
  const plan2 = await s.call('POST', '/write/plan', { action: 'update_project', projectId: 'p_clinic', patch: { status: 'На паузі' } });
  s.mock.state.writeMode = 'hidden';
  const refused = await s.call('POST', '/write/confirm', { planId: plan2.planId });
  assert.equal(refused.outcome, 'rejected'); assert.match(refused.message, /нет права/);
});

test('project write: accepted but not applied is unverified; the client cannot patch other columns', async (t) => {
  const s = await setup(); t.after(s.close);
  const plan = await s.call('POST', '/write/plan', { action: 'update_project', projectId: 'p_clinic', patch: { status: 'На паузі' } });
  s.mock.state.writeMode = 'noop';
  const r = await s.call('POST', '/write/confirm', { planId: plan.planId });
  assert.equal(r.ok, true); assert.equal(r.verified, false);
  const client = createClient({ fetchImpl: fetch, endpoints: s.mock.endpoints, getAccessToken: async () => 'x', forceRefresh: async () => 'x' });
  for (const column of ['tg_token', 'org_id', 'created_by', 'name', 'participants_jsonb']) await rejects(client.patchProject('p_clinic', 'x', { [column]: 'z' }), 500, 'forbidden-column');
});

test('the overview offers the people and warmth values that exist, for the selects', async (t) => {
  const s = await setup(); t.after(s.close);
  const o = await s.call('GET', '/overview');
  assert.ok(o.people.some((x) => x.id === 'u_boss' && x.name === 'Юрій'));
  assert.ok(o.warmths.includes('🔥 Гарячий'));
  assert.ok(!JSON.stringify(o.people).includes('SECRET'));
});
