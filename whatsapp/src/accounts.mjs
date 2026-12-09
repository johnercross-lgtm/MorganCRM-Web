import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Several WhatsApp numbers on one Mac. Each account owns a folder (its linked-device keys and its own message database), so
 * chats and messages of different numbers never mix, and switching is just choosing which folder the bridge works with.
 * Removing an account moves its folder to `removed/`; nothing is deleted.
 *
 * Layout: DATA/accounts.json, DATA/accounts/<id>/{session,store.sqlite}, DATA/removed/<id>-<time>/
 * An installation from before accounts existed (DATA/session + DATA/store.sqlite) becomes the account `main`.
 */
export function createAccounts(data, { now = () => Date.now() } = {}) {
  const file = join(data, 'accounts.json');
  const dirOf = (id) => join(data, 'accounts', id);
  let state = { active: null, accounts: [] };

  const save = () => { mkdirSync(data, { recursive: true, mode: 0o700 }); writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2), { mode: 0o600 }); renameSync(`${file}.tmp`, file); };
  const find = (id) => state.accounts.find((a) => a.id === id);
  const linked = (id) => existsSync(join(dirOf(id), 'session', 'creds.json'));

  if (existsSync(file)) { try { state = JSON.parse(readFileSync(file, 'utf8')); } catch { /* start clean below */ } }
  else if (existsSync(join(data, 'session'))) {
    // First run after the update: the existing single account moves into its own folder, as it is.
    mkdirSync(dirOf('main'), { recursive: true, mode: 0o700 });
    renameSync(join(data, 'session'), join(dirOf('main'), 'session'));
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(join(data, `store.sqlite${suffix}`))) renameSync(join(data, `store.sqlite${suffix}`), join(dirOf('main'), `store.sqlite${suffix}`));
    state = { active: 'main', accounts: [{ id: 'main', name: '', phone: '', addedAt: now() }] };
    save();
  }
  if (!Array.isArray(state.accounts)) state = { active: null, accounts: [] };

  const api = {
    paths: (id) => ({ dir: dirOf(id), session: join(dirOf(id), 'session'), store: join(dirOf(id), 'store.sqlite') }),
    active: () => find(state.active) ?? null,
    list: () => state.accounts.map((a) => ({ id: a.id, name: a.name, phone: a.phone, active: a.id === state.active, linked: linked(a.id) })),
    /** A new, empty account that becomes the active one: the next connection pairs a new number into it. */
    add() {
      let id = `wa-${now().toString(36)}`;
      for (let n = 2; find(id); n += 1) id = `wa-${now().toString(36)}-${n}`;
      mkdirSync(join(dirOf(id), 'session'), { recursive: true, mode: 0o700 });
      state.accounts.push({ id, name: '', phone: '', addedAt: now() });
      state.active = id; save();
      return id;
    },
    activate(id) { if (!find(id)) return false; state.active = id; save(); return true; },
    /** Remembers who this account is once WhatsApp says so, for the list. */
    describe(id, { name, phone }) {
      const a = find(id); if (!a) return;
      if ((name && a.name !== name) || (phone && a.phone !== phone)) { a.name = name || a.name; a.phone = phone || a.phone; save(); }
    },
    /** Moves the account's folder aside (never deletes it) and forgets the account. */
    remove(id) {
      const a = find(id); if (!a) return false;
      mkdirSync(join(data, 'removed'), { recursive: true, mode: 0o700 });
      if (existsSync(dirOf(id))) renameSync(dirOf(id), join(data, 'removed', `${id}-${now()}`));
      state.accounts = state.accounts.filter((x) => x.id !== id);
      if (state.active === id) state.active = state.accounts[0]?.id ?? null;
      save(); return true;
    },
    /** The active account, created on first use so a fresh install pairs into a folder of its own. */
    ensureActive() {
      if (!api.active()) { if (state.accounts.length) { state.active = state.accounts[0].id; save(); } else api.add(); }
      return api.active().id;
    },
  };
  return api;
}
