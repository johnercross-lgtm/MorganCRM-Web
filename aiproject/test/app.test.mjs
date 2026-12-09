import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.mjs';
import { createMemorySecrets, createKeychain } from '../src/secrets.mjs';
import { createClient } from '../src/client.mjs';
import { endpoints as readEndpoints, KEYCHAIN, TABLES } from '../src/config.mjs';
import { TOOL_DEFINITIONS, callTool } from '../src/tools.mjs';
import { DEMO_USER, SECOND_USER, startMock } from './mock.mjs';

async function setup({ accessTtlSec, ttlMs, approve = true, now } = {}) {
  const mock = await startMock({ accessTtlSec });
  const secrets = createMemorySecrets();
  const dataDir = mkdtempSync(join(tmpdir(), 'aiproject-test-'));
  const logs = [];
  const app = createApp({ secrets, dataDir, endpoints: mock.endpoints, ttlMs, now, log: (m) => logs.push(m) });
  const call = async (method, url, body) => (await app.handle(method, url, body)).json;
  if (approve) await call('POST', '/consent', { approved: true });
  return { mock, secrets, dataDir, logs, app, call, close: () => mock.close() };
}
const login = (call) => call('POST', '/auth/login', { email: DEMO_USER.email, password: DEMO_USER.password });
const rejects = async (promise, status, code) => {
  try { await promise; } catch (error) { assert.equal(error.status, status, error.message); if (code) assert.equal(error.code, code); return error; }
  assert.fail(`expected a ${status} error`);
};

test('nothing is read or signed in until the owner consent is confirmed', async (t) => {
  const s = await setup({ approve: false }); t.after(s.close);
  await rejects(login(s.call), 403, 'needs-consent');
  await rejects(s.call('GET', '/overview'), 403, 'needs-consent');
  assert.equal((await s.call('GET', '/status')).connection, 'needs-consent');
  assert.equal(s.mock.state.requests.length, 0, 'no request reached AI Project');
});

test('login keeps only the refresh token and e-mail; the password is never stored or logged', async (t) => {
  const s = await setup(); t.after(s.close);
  const status = await login(s.call);
  assert.equal(status.connection, 'idle');
  assert.equal(status.email, DEMO_USER.email);
  const stored = s.secrets.dump();
  assert.deepEqual(Object.keys(stored).sort(), [KEYCHAIN.emailAccount, KEYCHAIN.refreshAccount].sort());
  assert.ok(!JSON.stringify(stored).includes(DEMO_USER.password));
  await s.call('GET', '/overview');
  const everything = JSON.stringify([s.logs, status, await s.call('GET', '/status')]);
  assert.ok(!everything.includes(DEMO_USER.password), 'password not in logs or status');
  assert.ok(!everything.includes('refresh-'), 'refresh token not in logs or status');
  assert.ok(!everything.includes('fake-signature'), 'access token not in logs or status');
  const files = [join(s.dataDir, 'settings.json'), join(s.dataDir, 'links.json')].filter(existsSync).map((f) => readFileSync(f, 'utf8')).join('');
  assert.ok(!files.includes(DEMO_USER.password) && !files.includes('refresh-'));
});

test('a wrong password is refused and nothing is saved', async (t) => {
  const s = await setup(); t.after(s.close);
  await rejects(s.call('POST', '/auth/login', { email: DEMO_USER.email, password: 'nope' }), 401, 'needs-login');
  assert.deepEqual(s.secrets.dump(), {});
  await rejects(s.call('POST', '/auth/login', { email: '', password: '' }), 400);
});

test('the access token is refreshed before it expires and the rotated refresh token is saved', async (t) => {
  const s = await setup({ accessTtlSec: 30, ttlMs: 0 }); t.after(s.close); // shorter than the 60 s safety margin: every call must refresh
  await login(s.call);
  const first = s.secrets.get(KEYCHAIN.refreshAccount);
  await s.call('GET', '/overview', undefined);
  await s.call('GET', '/overview?force=1');
  const second = s.secrets.get(KEYCHAIN.refreshAccount);
  assert.notEqual(first, second, 'the new refresh token replaced the old one');
  assert.ok(s.mock.state.refreshValid.has(second), 'and it is the one the server accepts');
});

test('parallel requests share one refresh, so a rotation cannot race itself', async (t) => {
  const s = await setup({ accessTtlSec: 30, ttlMs: 0 }); t.after(s.close);
  await login(s.call);
  const before = s.mock.state.requests.filter((r) => r.search.includes('refresh_token')).length;
  await Promise.all([s.call('GET', '/overview?force=1'), s.call('GET', '/projects/p_clinic?force=1'), s.call('GET', '/overview?force=1')]);
  const refreshes = s.mock.state.requests.filter((r) => r.search.includes('refresh_token')).length - before;
  assert.ok(refreshes <= 2, `expected at most 2 refreshes for 3 parallel calls, saw ${refreshes}`);
  assert.equal((await s.call('GET', '/status')).connection, 'connected');
});

test('a 401 from the data API triggers one refresh and a retry', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call);
  s.mock.state.validAccess = 'revoked-elsewhere';
  const o = await s.call('GET', '/overview?force=1');
  assert.equal(o.projects.length, 9);
});

test('a dead refresh token signs the CRM session out cleanly and asks for a new sign-in', async (t) => {
  const s = await setup({ ttlMs: 0 }); t.after(s.close);
  await login(s.call);
  s.mock.state.refreshValid = new Set(); s.mock.state.validAccess = 'x'; // e.g. revoked by the owner
  await rejects(s.call('GET', '/overview?force=1'), 401, 'needs-login');
  assert.equal(s.secrets.get(KEYCHAIN.refreshAccount), null, 'the dead token is forgotten');
  const status = await s.call('GET', '/status');
  assert.equal(status.connection, 'needs-login');
  assert.match(status.lastError, /войдите заново/i);
});

test('when AI Project is down the last data is served as stale, and with no data the error is honest', async (t) => {
  const s = await setup({ ttlMs: 0 }); t.after(s.close);
  await login(s.call);
  await s.call('GET', '/overview');
  s.mock.state.mode = 'down';
  const stale = await s.call('GET', '/overview');
  assert.equal(stale.stale, true);
  assert.equal(stale.projects.length, 9);
  assert.equal(stale.error.code, 'unreachable');
  assert.equal((await s.call('GET', '/status')).connection, 'offline');
  s.mock.state.mode = 'ok';
  assert.equal((await s.call('GET', '/overview?force=1')).stale, false);

  const fresh = await setup({ ttlMs: 0 }); t.after(fresh.close);
  await login(fresh.call);
  fresh.mock.state.mode = '503';
  await rejects(fresh.call('GET', '/overview'), 502, 'unreachable');
  fresh.mock.state.mode = '429';
  await rejects(fresh.call('GET', '/overview?force=1'), 502, 'unreachable');
});

test('only allow-listed tables and columns are requested, and only GET reaches corporate data', async (t) => {
  const s = await setup({ ttlMs: 0 }); t.after(s.close);
  await login(s.call);
  await s.call('GET', '/overview'); await s.call('GET', '/projects/p_clinic');
  for (const r of s.mock.state.requests) {
    if (r.path.startsWith('/rest/v1/')) {
      assert.equal(r.method, 'GET');
      const table = r.path.slice('/rest/v1/'.length);
      assert.ok(table in TABLES, `table ${table} is allow-listed`);
      const cols = new URL(`http://x${r.search}`).searchParams.get('select').split(',');
      for (const c of cols) assert.ok(TABLES[table].includes(c), `${table}.${c} is allow-listed`);
      assert.ok(!/password|tg_token|login|tg_user_id|tg_chat_id/.test(r.search), 'no secret column in the query');
    } else {
      assert.equal(r.method, 'POST');
      assert.match(r.path, /^\/auth\/v1\/(token|logout)$/);
    }
  }
  const o = await s.call('GET', '/overview');
  assert.ok(!/SECRET/.test(JSON.stringify([o, await s.call('GET', '/projects/p_clinic')])), 'no secret value reaches the UI payload');
});

test('the client refuses tables and columns outside the list, whatever the caller asks', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call);
  const client = createClient({ endpoints: s.mock.endpoints, getAccessToken: () => s.app.session.getAccessToken(), forceRefresh: () => s.app.session.forceRefresh() });
  await rejects(client.rest('profiles', { select: ['password'] }), 500, 'forbidden-column');
  await rejects(client.rest('projects_v2', { select: ['tg_token'] }), 500, 'forbidden-column');
  await rejects(client.rest('app_data'), 500, 'forbidden-table');
  await rejects(client.rest('tasks', { filters: { password: 'x' } }), 500, 'forbidden-column');
  await rejects(client.token('magiclink', {}), 500);
  assert.equal(typeof client.insert, 'undefined');
  assert.equal(typeof client.update, 'undefined');
  assert.equal(typeof client.delete, 'undefined');
  assert.ok(!Object.values(TABLES).flat().some((c) => /pass|token|secret|login|tg_/i.test(c)), 'no secret-looking column is on the list');
});

test('projects and tasks are shown correctly: mine, counters, overdue, bilingual priorities', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call);
  const o = await s.call('GET', '/overview');
  const byId = Object.fromEntries(o.projects.map((p) => [p.id, p]));
  assert.equal(o.totals.projects, 9);
  assert.equal(byId.p_other.mine, false, 'someone else\'s project is not mine');
  assert.equal(o.totals.mine, 8);
  assert.deepEqual(byId.p_clinic.mineReasons.sort(), ['creator', 'integrator']);
  assert.deepEqual(byId.p_clinic.tasks, { open: 3, overdue: 1, done: 1, total: 4 });
  assert.equal(byId.p_shop.tasks.overdue, 0, 'a deadline today is not overdue');
  assert.equal(o.totals.overdueTasks, 3);
  assert.equal(o.totals.openTasks, 10);
  assert.ok(byId.p_clinic.nextDeadline);
  assert.equal(byId.p_clinic.url, 'https://ai-project.app/projects/p_clinic');
  assert.equal(byId.p_clinic.integrator, DEMO_USER.name);
  const labels = o.responsibles.map((r) => r.label);
  assert.ok(labels.includes('Denis (MyChatBot)') && labels.includes('інтегратор'));
  assert.equal(o.responsibles.find((r) => r.label === 'Евгений (MyChatBot)').likelyMe, true);
  assert.equal(o.statuses['В роботі'], 5);

  const d = await s.call('GET', '/projects/p_logistics');
  assert.deepEqual(d.tasks.map((x) => x.priority).sort(), ['critical', 'medium']);
  const clinic = await s.call('GET', '/projects/p_clinic');
  assert.deepEqual(clinic.tasks.filter((x) => x.priority === 'high').length, 2, '"high" and "Високий" are one priority');
  assert.equal(clinic.tasks.find((x) => x.status === 'done').open, false);
  assert.equal(clinic.columns.length, 4);
  assert.equal(clinic.meetings.length, 1);
  assert.ok(clinic.activity.length >= 3 && clinic.activity[0].at >= clinic.activity.at(-1).at);
  await rejects(s.call('GET', '/projects/nope'), 404, 'not-found');
});

test('projects with the same name stay separate and are flagged; matching never guesses', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call);
  const o = await s.call('GET', '/overview');
  const amway = o.projects.filter((p) => p.name === 'AI(Amway)MyChatBot');
  assert.equal(amway.length, 2);
  assert.ok(amway.every((p) => p.sameNameCount === 2));
  assert.notEqual(amway[0].id, amway[1].id);
  const detail = await s.call('GET', '/projects/p_amway_1');
  assert.deepEqual(detail.sameName.map((x) => x.id), ['p_amway_2']);

  const m = await s.call('POST', '/match', { queries: [
    { key: 'dup', name: 'AI(Amway)MyChatBot' },
    { key: 'exact', name: 'AI( mirumclinic Медецина)MyChatBot' },
    { key: 'cyr', name: 'AI(Jarotrans Логістика)MyChatBot' }, // Latin A/I where the project has Cyrillic
    { key: 'folder', name: 'Jarotrans' },
    { key: 'none', name: 'Home Fort' },
    { key: 'empty', name: '  ' },
  ] });
  const r = Object.fromEntries(m.results.map((x) => [x.key, x]));
  assert.equal(r.dup.status, 'ambiguous'); assert.equal(r.dup.candidates.length, 2);
  assert.equal(r.exact.status, 'exact'); assert.equal(r.exact.candidates[0].id, 'p_clinic');
  assert.equal(r.cyr.status, 'exact'); assert.equal(r.cyr.candidates[0].id, 'p_logistics');
  assert.equal(r.folder.status, 'probable'); assert.equal(r.folder.candidates[0].id, 'p_logistics');
  assert.equal(r.none.status, 'none'); assert.equal(r.empty.status, 'none');
  assert.deepEqual(s.app.ops.links(), [], 'matching links nothing by itself');
});

test('links are stored by stable ids only, survive a restart, and drive the chat panel', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call);
  const none = await s.call('POST', '/chat-context', { chatId: '555', folderIds: ['f1'], agentName: 'AI(Amway)MyChatBot' });
  assert.equal(none.projects.length, 0);
  assert.equal(none.suggestion.status, 'ambiguous', 'an ambiguous suggestion is offered, never applied');
  await s.call('POST', '/links', { aiProjectId: 'p_clinic', kind: 'folder', targetId: 'f1' });
  await s.call('POST', '/links', { aiProjectId: 'p_clinic', kind: 'folder', targetId: 'f1' }); // idempotent
  assert.equal((await s.call('GET', '/links')).links.length, 1);
  const ctx = await s.call('POST', '/chat-context', { chatId: '555', folderIds: ['f1'], agentName: '' });
  assert.equal(ctx.projects[0].id, 'p_clinic');
  assert.deepEqual(ctx.projects[0].linkedVia, ['folder']);
  assert.equal(ctx.projects[0].openTasks[0].overdue, true, 'the most urgent open task comes first');
  const file = JSON.parse(readFileSync(join(s.dataDir, 'links.json'), 'utf8'));
  assert.deepEqual(Object.keys(file.links[0]).sort(), ['aiProjectId', 'confirmedBy', 'kind', 'linkedAt', 'targetId']);
  const again = createApp({ secrets: s.secrets, dataDir: s.dataDir, endpoints: s.mock.endpoints });
  assert.equal((await again.handle('GET', '/links')).json.links.length, 1);
  assert.equal((await s.call('POST', '/links/remove', { aiProjectId: 'p_clinic', kind: 'folder', targetId: 'f1' })).removed, 1);
  await rejects(s.call('POST', '/links', { aiProjectId: 'p_clinic', kind: 'person', targetId: 'x' }), 400);
});

test('logout forgets the saved session and signs it out remotely', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call); await s.call('GET', '/overview');
  const status = await s.call('POST', '/auth/logout');
  assert.equal(status.connection, 'needs-login');
  assert.deepEqual(s.secrets.dump(), {});
  assert.ok(s.mock.state.requests.some((r) => r.path === '/auth/v1/logout'));
});

test('the tool layer reads and plans only, and refuses unknown names', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call);
  assert.ok(TOOL_DEFINITIONS.every((d) => !/delete|write|set_|add_|confirm|execute/.test(d.name)));
  assert.ok(TOOL_DEFINITIONS.filter((d) => /create|update/.test(d.name)).every((d) => d.name.startsWith('plan_')), 'only planning tools exist');
  const overdue = await callTool('overdue_tasks', {}, { ops: s.app.ops });
  assert.equal(overdue.reduce((n, p) => n + p.overdue, 0), 3);
  assert.equal((await callTool('find_project', { query: 'greenforest' }, { ops: s.app.ops })).length, 1);
  await assert.rejects(callTool('create_task', {}, { ops: s.app.ops }), /Неизвестный/);
});

test('the endpoint override is only accepted for loopback', () => {
  assert.throws(() => readEndpoints({ MORGANCRM_AIPROJECT_BASE_URL: 'https://evil.example.com' }), /loopback/);
  assert.throws(() => readEndpoints({ MORGANCRM_AIPROJECT_BASE_URL: 'http://192.168.1.5:9' }), /loopback/);
  assert.equal(readEndpoints({ MORGANCRM_AIPROJECT_BASE_URL: 'http://127.0.0.1:9' }).supabaseUrl, 'http://127.0.0.1:9');
  assert.match(readEndpoints({}).supabaseUrl, /^https:\/\/.+\.supabase\.co$/);
});

test('the Keychain wrapper passes the token on stdin, never as an argument, and refuses unsafe values', () => {
  const calls = [];
  const keychain = createKeychain({ run: (cmd, args, options) => { calls.push({ cmd, args, input: options.input }); return { status: 0, stdout: 'stored-value\n' }; } });
  keychain.set(KEYCHAIN.refreshAccount, 'abc.DEF-123_xyz');
  assert.deepEqual(calls[0].args, ['-i']);
  assert.match(calls[0].input, /add-generic-password -U -s com\.morgancrm\.web -a aiproject\.refresh-token -w abc\.DEF-123_xyz/);
  assert.ok(!calls[0].args.join(' ').includes('abc.DEF'), 'the secret is not in argv');
  assert.equal(keychain.get(KEYCHAIN.refreshAccount), 'stored-value');
  assert.throws(() => keychain.set('a', 'x"; rm -rf ~; "'), /не подходит/);
  assert.throws(() => keychain.set('a', 'two words'), /не подходит/);
});

test('unknown routes are 404', async (t) => {
  const s = await setup(); t.after(s.close);
  await rejects(s.call('GET', '/nope'), 404);
  await rejects(s.call('POST', '/projects/p_clinic', {}), 404); // there is no write route
  await rejects(s.call('PUT', '/projects/p_clinic', {}), 404);
  await rejects(s.call('DELETE', '/projects/p_clinic'), 404);
});

test('tasks and projects deleted in AI Project (tombstones) are neither shown nor counted', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call);
  const o = await s.call('GET', '/overview');
  assert.equal(o.deletionsKnown, true);
  assert.deepEqual(o.hiddenDeleted, { tasks: 2, projects: 1 });
  assert.ok(!o.projects.some((p) => p.id === 'p_gone'));
  const clinic = await s.call('GET', '/projects/p_clinic');
  assert.ok(!clinic.tasks.some((x) => x.legacyId === 't_98'));
  assert.equal(o.totals.overdueTasks, 3, 'a deleted overdue task is not counted');
  await rejects(s.call('GET', '/projects/p_gone'), 404);
});

test('if the tombstone tables cannot be read, the data is marked as possibly containing deleted items', async (t) => {
  const s = await setup(); t.after(s.close);
  s.mock.state.forbidden = new Set(['task_tombstones']);
  await login(s.call);
  assert.equal((await s.call('GET', '/overview')).deletionsKnown, false);
});

// ------------------------------------------------------------------------------------------------ several saved accounts
const loginSecond = (call) => call('POST', '/auth/login', { email: SECOND_USER.email, password: SECOND_USER.password });
const accounts = async (s) => (await s.call('GET', '/status')).accounts;

test('a second sign-in keeps the first account saved; switching is one call and needs no password', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call); await loginSecond(s.call);
  assert.deepEqual((await accounts(s)).map((a) => [a.email, a.active]), [[SECOND_USER.email, true], [DEMO_USER.email, false]]);
  const loginsBefore = s.mock.state.requests.filter((r) => r.search.includes('grant_type=password')).length;
  const switched = await s.call('POST', '/auth/switch', { email: DEMO_USER.email });
  assert.equal(switched.email, DEMO_USER.email); assert.equal(switched.user.name, DEMO_USER.name);
  assert.equal(s.mock.state.requests.filter((r) => r.search.includes('grant_type=password')).length, loginsBefore, 'no password was needed');
  assert.deepEqual((await accounts(s)).map((a) => [a.email, a.active]), [[DEMO_USER.email, true], [SECOND_USER.email, false]]);
  assert.equal((await s.call('GET', '/status')).accounts.find((a) => a.email === SECOND_USER.email).name, SECOND_USER.name, 'its name is remembered while it is parked');
  const back = await s.call('POST', '/auth/switch', { email: SECOND_USER.email });
  assert.equal(back.user.name, SECOND_USER.name);
  assert.equal((await s.call('GET', '/status')).user.name, SECOND_USER.name);
  assert.equal((await s.call('GET', '/overview')).projects.length > 0, true, 'data loads for the switched account');
});

test('switching drops cached data, pending plans and turns writing off; no password or token is ever in status or files', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call); await s.call('POST', '/write/enable', { enabled: true }); await loginSecond(s.call);
  assert.equal((await s.call('GET', '/status')).writesEnabled, false, 'a new account starts read-only');
  await s.call('POST', '/write/enable', { enabled: true });
  const plan = await s.call('POST', '/write/plan', { action: 'update_task', projectId: 'p_clinic', taskId: 't_2', patch: { status: 'done' } }).catch(() => null);
  await s.call('POST', '/auth/switch', { email: DEMO_USER.email });
  assert.equal((await s.call('GET', '/status')).writesEnabled, false);
  if (plan) await rejects(s.call('POST', '/write/confirm', { planId: plan.planId }), 403); // writing is off again, so the old plan cannot be confirmed
  const everything = JSON.stringify(await s.call('GET', '/status')) + JSON.stringify(s.secrets.dump());
  assert.ok(!everything.includes(DEMO_USER.password) && !everything.includes(SECOND_USER.password));
});

test('switching to an account whose session died restores the previous account and forgets the dead one', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call); await loginSecond(s.call);
  s.mock.state.latest.delete(DEMO_USER.email); s.mock.state.refreshValid = new Set(s.mock.state.latest.values()); // revoked by the owner
  await rejects(s.call('POST', '/auth/switch', { email: DEMO_USER.email }), 401, 'needs-login');
  const list = await accounts(s);
  assert.deepEqual(list.map((a) => [a.email, a.active]), [[SECOND_USER.email, true]]);
  await s.call('GET', '/overview');
  assert.equal((await s.call('GET', '/status')).user.name, SECOND_USER.name, 'still signed in as before');
});

test('removing a saved account deletes its token; an unknown account cannot be switched to', async (t) => {
  const s = await setup(); t.after(s.close);
  await login(s.call); await loginSecond(s.call);
  await rejects(s.call('POST', '/auth/switch', { email: 'nobody@example.test' }), 404);
  await s.call('POST', '/auth/logout', { email: DEMO_USER.email });
  assert.deepEqual((await accounts(s)).map((a) => a.email), [SECOND_USER.email]);
  assert.ok(!Object.keys(s.secrets.dump()).some((k) => k.includes(DEMO_USER.email)), 'its Keychain item is gone');
  assert.equal((await s.call('GET', '/status')).user.name, SECOND_USER.name, 'the active account is untouched');
});
