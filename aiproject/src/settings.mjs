import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Small local settings: only the owner-consent flag today. Not corporate data, not a secret. */
export function createSettings(dir, { now = () => Date.now() } = {}) {
  const file = dir ? join(dir, 'settings.json') : null;
  let state = {};
  if (file && existsSync(file)) { try { state = JSON.parse(readFileSync(file, 'utf8')); } catch { state = {}; } }
  const save = () => {
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.tmp`;
    writeFileSync(temp, JSON.stringify(state, null, 2), { mode: 0o600 });
    renameSync(temp, file);
    try { chmodSync(file, 0o600); } catch { /* best effort */ }
  };
  return {
    read: () => ({ ...state }),
    accountName: (email) => state.accountNames?.[email] ?? '',
    setAccountName(email, name) {
      if (!email || !name || state.accountNames?.[email] === name) return;
      state = { ...state, accountNames: { ...(state.accountNames ?? {}), [email]: String(name).slice(0, 80) } };
      save();
    },
    setWritesEnabled(enabled) {
      state = { ...state, writesEnabled: enabled === true, writesEnabledAt: enabled === true ? now() : null };
      save();
      return { ...state };
    },
    setOwnerApproved(approved) {
      state = { ...state, ownerApproved: approved === true, ownerApprovedAt: approved === true ? now() : null };
      save();
      return { ...state };
    },
  };
}
