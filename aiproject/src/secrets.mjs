import { spawnSync } from 'node:child_process';
import { KEYCHAIN } from './config.mjs';

/** The values we keep are opaque tokens and an e-mail address; refuse anything that could break out of a command line. */
const SAFE_VALUE = /^[A-Za-z0-9._~+/=@-]{1,4096}$/;

/**
 * macOS Keychain through the `security` tool. The secret is handed over on stdin of `security -i`, never as an argument,
 * so it does not appear in the process list. Only the refresh token and the e-mail address are stored — never the password.
 */
export function createKeychain({ run = spawnSync, service = KEYCHAIN.service } = {}) {
  const exec = (args, input) => run('/usr/bin/security', args, { input, encoding: 'utf8', timeout: 10_000 });
  return {
    get(account) {
      const r = exec(['find-generic-password', '-s', service, '-a', account, '-w']);
      return r.status === 0 ? String(r.stdout).replace(/\n$/, '') || null : null;
    },
    set(account, value) {
      if (!SAFE_VALUE.test(value)) throw new Error('Значение не подходит для хранения в связке ключей.');
      const r = exec(['-i'], `add-generic-password -U -s ${service} -a ${account} -w ${value}\n`);
      if (r.status !== 0) throw new Error('Не удалось сохранить значение в связке ключей macOS.');
    },
    delete(account) {
      exec(['delete-generic-password', '-s', service, '-a', account]);
    },
  };
}

/** Same interface, in memory: for tests, so nothing touches the real Keychain. */
export function createMemorySecrets() {
  const map = new Map();
  return {
    get: (account) => map.get(account) ?? null,
    set: (account, value) => { map.set(account, value); },
    delete: (account) => { map.delete(account); },
    dump: () => Object.fromEntries(map),
  };
}
