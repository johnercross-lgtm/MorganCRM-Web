#!/usr/bin/env node
// Checks that this Mac can build and run Morgan CRM Web, and says what to fix. Changes nothing.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const add = (level, title, hint = '') => results.push({ level, title, hint });
const run = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', ...options });
const version = (text) => (text.match(/(\d+)\.(\d+)(?:\.(\d+))?/) ?? []).slice(1, 4).map(Number);

// Platform
if (process.platform !== 'darwin') add('fail', `Нужен macOS, а здесь ${process.platform}`, 'Backend использует Keychain, EventKit и TDLib для macOS.');
else if (process.arch !== 'arm64') add('fail', `Нужен Mac на Apple silicon, а здесь ${process.arch}`, 'Вложенный TDLib собран только для arm64.');
else add('ok', 'macOS на Apple silicon');

// Node
const [nodeMajor, nodeMinor] = version(process.version);
if (nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 5)) add('ok', `Node ${process.version}`);
else add('fail', `Node ${process.version}: нужен 22.5 или новее`, 'Нужен встроенный node:sqlite (WhatsApp-мост). `brew install node` или nvm.');

// Swift / Xcode
const developerDir = [process.env.DEVELOPER_DIR, '/Applications/Xcode.app/Contents/Developer'].find((path) => path && existsSync(path));
const swift = run('swift', ['--version'], { env: { ...process.env, ...(developerDir ? { DEVELOPER_DIR: developerDir } : {}) } });
if (swift.status !== 0) add('fail', 'Swift не найден', 'Установите Xcode из App Store и один раз откройте его (примите лицензию).');
else {
  const [major] = version(`${swift.stdout}${swift.stderr}`.match(/Swift version ([\d.]+)/)?.[1] ?? '');
  add(major >= 6 ? 'ok' : 'fail', `Swift ${(`${swift.stdout}${swift.stderr}`.match(/Swift version ([\d.]+)/) ?? [])[1] ?? '?'}`, major >= 6 ? '' : 'Нужен Swift 6.0+: обновите Xcode.');
}
const selected = run('xcode-select', ['-p']).stdout?.trim() ?? '';
if (existsSync('/Applications/Xcode.app') || selected.includes('.app/') || (process.env.DEVELOPER_DIR ?? '').includes('.app/')) add('ok', 'Xcode установлен (нужен для тестов и сборки)');
else add('warn', 'Xcode.app не найден', 'Только Command Line Tools: сборка может пройти, но тесты (XCTest) и часть пакетов — нет.');
const license = run('xcodebuild', ['-license', 'check']);
if (license.status !== 0 && existsSync('/Applications/Xcode.app')) add('warn', 'Лицензия Xcode не принята', 'sudo xcodebuild -license accept');

// TDLib
const tdlib = resolve(root, 'backend/Vendor/TDLib/lib/libtdjson.1.8.67.dylib');
add(existsSync(tdlib) ? 'ok' : 'fail', existsSync(tdlib) ? 'TDLib на месте' : 'Нет backend/Vendor/TDLib/lib/libtdjson.1.8.67.dylib', 'Файл лежит в репозитории: проверьте, что клонирование прошло полностью (git lfs не нужен).');

// Dependencies
add(existsSync(resolve(root, 'frontend/node_modules')) ? 'ok' : 'warn', existsSync(resolve(root, 'frontend/node_modules')) ? 'frontend: зависимости установлены' : 'frontend: нет node_modules', 'npm run setup');
add(existsSync(resolve(root, 'whatsapp/node_modules')) ? 'ok' : 'warn', existsSync(resolve(root, 'whatsapp/node_modules')) ? 'whatsapp: зависимости установлены' : 'whatsapp: нет node_modules (WhatsApp не обязателен)', 'npm run setup');

// Signing
const identities = run('security', ['find-identity', '-v', '-p', 'codesigning']);
if (/Apple Development:/.test(identities.stdout ?? '')) add('ok', 'Есть сертификат Apple Development (Keychain не будет спрашивать пароль)');
else add('warn', 'Нет сертификата Apple Development', 'Запуск будет с ad-hoc подписью: macOS может чаще спрашивать доступ к Keychain. Бесплатный сертификат: Xcode → Settings → Accounts → Manage Certificates → «+» → Apple Development.');

// Folders
const agents = process.env.MORGANCRM_AGENTS_ROOT ?? resolve(homedir(), 'AI_Workspace/Agents');
add(existsSync(agents) ? 'ok' : 'warn', existsSync(agents) ? `Папка проектов агентов: ${agents}` : `Нет папки проектов агентов: ${agents}`, `mkdir -p "${agents}" (нужна только для раздела «Агенты»)`);

// Ports
const free = (port) => new Promise((done) => { const server = createServer(); server.once('error', () => done(false)); server.once('listening', () => server.close(() => done(true))); server.listen(port, '127.0.0.1'); });
for (const [port, name] of [[3000, 'frontend'], [8081, 'backend'], [8082, 'WhatsApp-мост'], [8083, 'Azeroth Capital']]) {
  if (await free(port)) add('ok', `Порт ${port} свободен (${name})`);
  else add('warn', `Порт ${port} занят (${name})`, 'Если это уже запущенный Morgan CRM, всё в порядке: `npm run stop` остановит его.');
}

const icon = { ok: '✅', warn: '⚠️ ', fail: '❌' };
for (const { level, title, hint } of results) console.log(`${icon[level]} ${title}${hint && level !== 'ok' ? `\n     → ${hint}` : ''}`);
const failed = results.filter((item) => item.level === 'fail').length;
console.log(failed ? `\nНе хватает ${failed} обязательного. Исправьте и запустите снова: npm run doctor` : '\nМожно запускать: npm run setup (один раз), затем npm run launch');
process.exit(failed ? 1 : 0);
