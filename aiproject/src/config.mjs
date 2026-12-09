import { homedir } from 'node:os';
import { join } from 'node:path';

/** Where the module keeps its small local files (consent flag, links to CRM folders/chats). Never corporate data. */
export function dataDirectory(env = process.env) {
  if (env.MORGANCRM_AIPROJECT_DATA) return env.MORGANCRM_AIPROJECT_DATA;
  return join(homedir(), 'Library', 'Application Support', 'MorganCRM', 'AIProject');
}

export const PROD = Object.freeze({
  supabaseUrl: 'https://aqubdwgsvidbemufzara.supabase.co',
  appUrl: 'https://ai-project.app',
  profile: 'dev_yura',
  // The public "anon" key of the Supabase project. It ships in the site's JavaScript bundle for every visitor and
  // identifies the project only; the data is protected by the user's own session and Supabase row-level security.
  functionsUrl: 'https://ai-project.app/.netlify/functions',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFxdWJkd2dzdmlkYmVtdWZ6YXJhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUzMzQ1MTAsImV4cCI6MjA5MDkxMDUxMH0.FacYakhrcVXYTeH8cGaQO-_z4VtOYxWtZ1CW3nYt1Lw',
});

/**
 * The service talks to the production endpoints. Tests and demos may point it at a mock server, but only on loopback:
 * a real user session must never be sent anywhere else by a stray environment variable.
 */
export function endpoints(env = process.env) {
  const override = env.MORGANCRM_AIPROJECT_BASE_URL;
  if (!override) return { ...PROD };
  const url = new URL(override);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('MORGANCRM_AIPROJECT_BASE_URL разрешён только для loopback (тесты и демо).');
  }
  return { ...PROD, supabaseUrl: url.origin, functionsUrl: `${url.origin}/.netlify/functions`, appUrl: 'https://ai-project.app', anonKey: env.MORGANCRM_AIPROJECT_ANON_KEY || PROD.anonKey };
}

/**
 * Explicit allow-list of what may be read. Everything else — including `password`, `login`, `tg_token`,
 * `tg_user_id`, `tg_chat_id` and the JSON blobs that hold bot settings — is never requested, so it can never be
 * received, cached, logged or shown. Reading is the only operation the service performs on corporate data.
 */
export const TABLES = Object.freeze({
  current_user_profile: ['id', 'legacy_id', 'name', 'role'],
  profiles: ['id', 'legacy_id', 'name', 'role'],
  projects_v2: [
    'id', 'name', 'company', 'description', 'status', 'warmth', 'org_id', 'integrator_id', 'manager_id', 'created_by',
    'participants_jsonb', 'kanban_columns_jsonb', 'created_at', 'updated_at', 'start_date', 'end_date',
  ],
  tasks: [
    'id', 'legacy_id', 'project_id', 'title', 'done', 'tags', 'created_at', 'updated_at', 'created_by', 'status',
    'priority', 'deadline', 'responsible', 'category', 'description', 'client_responsible',
  ],
  meetings: ['id', 'legacy_id', 'project_id', 'title', 'date', 'created_at', 'updated_at'],
  // AI Project never deletes rows: a deleted task or project stays in its table and is listed here. The web app hides them, so must we.
  task_tombstones: ['task_id', 'project_id'],
  project_tombstones: ['id', 'deleted_at'],
  project_events: ['id', 'at', 'project_id', 'task_id', 'actor_role', 'source', 'kind', 'field', 'from_value', 'to_value'],
});

/** A column name that looks like a secret is refused even if somebody adds it to the list above by mistake. */
export const FORBIDDEN_COLUMN = /pass(word)?|token|secret|login|key|hash|tg_/i;

export const KEYCHAIN = Object.freeze({ service: 'com.morgancrm.web', refreshAccount: 'aiproject.refresh-token', emailAccount: 'aiproject.email', accountsList: 'aiproject.accounts', savedPrefix: 'aiproject.saved.' });

/**
 * The only two Netlify Functions the service may call, and the only task fields it may change. Deleting, bulk upserts, project
 * and meeting saves are deliberately absent: there is no code path to them.
 */
export const WRITE_FUNCTIONS = Object.freeze(['task-create', 'task-update']);
/** The only project columns the service may change, through a plain PostgREST PATCH (what the web app itself does), never project-save. */
export const PROJECT_PATCH_COLUMNS = Object.freeze(['status', 'warmth', 'manager_id', 'integrator_id']);
export const PATCH_FIELDS = Object.freeze(['title', 'description', 'status', 'priority', 'deadline', 'responsible']);
export const WRITE_PLAN_TTL_MS = 10 * 60_000;

export const CACHE_TTL_MS = 5 * 60_000;
export const REQUEST_TIMEOUT_MS = 20_000;
