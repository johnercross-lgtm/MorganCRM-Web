import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccounts } from '../src/accounts.mjs';

const dir = () => mkdtempSync(join(tmpdir(), 'wa-accounts-'));

test('an installation from before accounts becomes the account "main", keys and database moved intact', () => {
  const d = dir(); mkdirSync(join(d, 'session')); writeFileSync(join(d, 'session', 'creds.json'), '{}'); writeFileSync(join(d, 'store.sqlite'), 'db'); writeFileSync(join(d, 'store.sqlite-wal'), 'wal');
  const a = createAccounts(d);
  assert.equal(a.active().id, 'main');
  assert.ok(existsSync(join(a.paths('main').session, 'creds.json')) && existsSync(a.paths('main').store) && existsSync(`${a.paths('main').store}-wal`));
  assert.ok(!existsSync(join(d, 'session')) && !existsSync(join(d, 'store.sqlite')), 'nothing left behind in the old place');
  assert.deepEqual(a.list().map((x) => [x.id, x.active, x.linked]), [['main', true, true]]);
  assert.equal(createAccounts(d).active().id, 'main', 'survives a restart without migrating twice');
});

test('a fresh install gets an account folder on first use; adding another keeps the first untouched', () => {
  const d = dir(); const a = createAccounts(d);
  assert.equal(a.active(), null);
  const first = a.ensureActive();
  writeFileSync(join(a.paths(first).session, 'creds.json'), '{}');
  const second = a.add();
  assert.notEqual(first, second);
  assert.deepEqual(a.list().map((x) => [x.id, x.active, x.linked]), [[first, false, true], [second, true, false]]);
  assert.ok(a.activate(first)); assert.equal(a.active().id, first);
  assert.equal(a.activate('nope'), false);
});

test('removing an account moves its folder to removed/ and never deletes it', () => {
  const d = dir(); const a = createAccounts(d); const id = a.ensureActive(); const other = a.add();
  writeFileSync(join(a.paths(id).dir, 'keep.txt'), 'x');
  assert.ok(a.remove(id));
  assert.ok(!existsSync(a.paths(id).dir));
  const moved = readdirSync(join(d, 'removed')); assert.equal(moved.length, 1);
  assert.ok(existsSync(join(d, 'removed', moved[0], 'keep.txt')));
  assert.equal(a.active().id, other);
});

test('who an account is gets remembered for the list', () => {
  const d = dir(); const a = createAccounts(d); const id = a.ensureActive();
  a.describe(id, { name: 'Eugen', phone: '380957924246' });
  assert.deepEqual(createAccounts(d).list().map((x) => [x.name, x.phone]), [['Eugen', '380957924246']]);
});
