import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const root = resolve(scriptDirectory, '..');
const backend = resolve(root, 'backend');
const backendPort = 8081;
const frontendPorts = [3000, 3001];
const runtimeDirectory = join(homedir(), 'Library', 'Application Support', 'MorganCRMWeb', 'launcher');
const statePath = join(runtimeDirectory, 'launcher-state.json');
const logPath = join(homedir(), 'Library', 'Logs', 'MorganCRMWeb-dev.log');
const command = process.argv[2] ?? 'start';

// A Finder/Dock launcher starts this script with the bare macOS PATH
// (`/usr/bin:/bin:/usr/sbin:/sbin`), which has neither Homebrew nor npm in it:
// `spawn('npm')` then fails with ENOENT while the backend, started by absolute
// path, comes up fine. The node running this script is the one to trust, so
// its own directory goes first, followed by the usual Homebrew locations.
process.env.PATH = [...new Set([
  dirname(process.execPath),
  '/opt/homebrew/bin',
  '/usr/local/bin',
  ...(process.env.PATH ?? '').split(':').filter(Boolean),
  '/usr/bin', '/bin', '/usr/sbin', '/sbin',
])].join(':');

function runSync(commandName, args, options = {}) {
  const result = spawnSync(commandName, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result;
}

function findSigningIdentity() {
  const configured = process.env.MORGANCRM_CODESIGN_IDENTITY?.trim();
  if (configured) return { identity: configured, label: configured };

  const result = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const match = output.match(/([0-9A-Fa-f]{40})\s+"(Apple Development:[^"]+)"/);
  if (!match) throw new Error('Apple Development signing identity не найден.');
  return { identity: match[1], label: match[2] };
}

function candidateBinaries() {
  return [
    resolve(backend, '.build', 'debug', 'MorganCRMWebServer'),
    resolve(backend, '.build', 'out', 'Products', 'Debug', 'MorganCRMWebServer'),
  ].filter((path) => existsSync(path));
}

function latestBackendInputModification(path) {
  let newest = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const entryPath = join(path, entry.name);
    if (entry.isDirectory()) {
      newest = Math.max(newest, latestBackendInputModification(entryPath));
    } else if (entry.isFile()) {
      newest = Math.max(newest, statSync(entryPath).mtimeMs);
    }
  }
  return newest;
}

function backendNeedsBuild() {
  const binaries = candidateBinaries();
  if (binaries.length === 0) return true;

  const newestInput = Math.max(
    latestBackendInputModification(resolve(backend, 'Sources')),
    statSync(resolve(backend, 'Package.swift')).mtimeMs,
    existsSync(resolve(backend, 'Package.resolved')) ? statSync(resolve(backend, 'Package.resolved')).mtimeMs : 0,
  );
  const newestBinary = Math.max(...binaries.map((path) => statSync(path).mtimeMs));
  return newestInput > newestBinary;
}

function currentBackendBinary() {
  return candidateBinaries()
    .sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs)[0] ?? null;
}

/**
 * One toolchain for every build. `xcode-select` here points at the Command
 * Line Tools, while tests need Xcode (XCTest); alternating the two throws the
 * whole `.build` cache away, and every launch then recompiled SwiftNIO and
 * Hummingbird from scratch for minutes. Prefer a full Xcode when there is one.
 */
function swiftEnvironment() {
  if (process.env.DEVELOPER_DIR) return process.env;
  const selected = spawnSync('xcode-select', ['-p'], { encoding: 'utf8' }).stdout?.trim() ?? '';
  if (selected.includes('.app/')) return process.env;
  const xcode = [
    '/Volumes/KINGSTON/Apps/Xcode.app/Contents/Developer',
    '/Applications/Xcode.app/Contents/Developer',
  ].find((path) => existsSync(path));
  return xcode ? { ...process.env, DEVELOPER_DIR: xcode } : process.env;
}

/** A banner in Notification Center, so a long build is not mistaken for a failed start. */
function notify(message) {
  const text = message.replace(/["\\]/g, '');
  spawn('osascript', ['-e', `display notification "${text}" with title "Morgan CRM"`], { detached: true, stdio: 'ignore' }).unref();
}

/**
 * The Calendar helper: a tiny app that owns the macOS Calendar permission (a plain
 * command-line server cannot get the system prompt). Built from three small
 * files next to the server binary and signed with the developer identity, so
 * the permission survives rebuilds.
 */
function ensureCalendarHelper() {
  const source = resolve(backend, 'Helpers', 'CalendarHelper');
  const models = resolve(backend, 'Sources', 'MorganCRMWebCore', 'CalendarModels.swift');
  const bundle = resolve(backend, '.build', 'CalendarHelper.app');
  const executable = resolve(bundle, 'Contents', 'MacOS', 'CalendarHelper');
  const inputs = [resolve(source, 'main.swift'), resolve(source, 'EventKitCalendar.swift'), resolve(source, 'Info.plist'), models];
  const newest = Math.max(...inputs.map((path) => statSync(path).mtimeMs));
  if (existsSync(executable) && statSync(executable).mtimeMs >= newest) return;

  process.stdout.write('📅 Building the Calendar helper…\n');
  mkdirSync(resolve(bundle, 'Contents', 'MacOS'), { recursive: true });
  const environment = swiftEnvironment();
  runSync('swiftc', ['-O', '-o', executable, inputs[0], inputs[1], models], { env: environment });
  copyFileSync(resolve(source, 'Info.plist'), resolve(bundle, 'Contents', 'Info.plist'));
  // Signed with the developer identity like the server: macOS ties the Calendar
  // permission to the signature, and an ad-hoc one changes with every build.
  let identity = '-';
  try { identity = findSigningIdentity().identity; } catch { /* ad hoc: the permission is asked again after a rebuild */ }
  runSync('codesign', ['--force', '--sign', identity, '--identifier', 'app.mychatbot.morgancrm.calendar-helper', '--timestamp=none', bundle]);
}

function buildBackend() {
  process.stdout.write('\n🔨 Building MorganCRM backend…\n');
  const environment = swiftEnvironment();
  if (environment.DEVELOPER_DIR) process.stdout.write(`🧰 Toolchain: ${environment.DEVELOPER_DIR}\n`);
  runSync('swift', ['build', '--package-path', backend, '--product', 'MorganCRMWebServer'], { env: environment });

  const binary = currentBackendBinary();
  if (!binary) throw new Error('Swift build завершился без MorganCRMWebServer.');
  return binary;
}

/**
 * The Keychain entries for Telegram belong to the backend *as signed by the
 * developer identity*. Any fresh `swift build` or `swift test` leaves an
 * ad-hoc signature, which still verifies — and then macOS stops the server at
 * launch with a Keychain prompt. So "valid" is not enough: it has to be the
 * Apple Development signature with the server's own identifier.
 */
function binaryHasValidSignature(binary) {
  if (spawnSync('codesign', ['--verify', '--verbose=2', binary], { stdio: 'ignore' }).status !== 0) return false;
  const details = spawnSync('codesign', ['-dv', '--verbose=2', binary], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const output = `${details.stdout ?? ''}\n${details.stderr ?? ''}`;
  return output.includes('Identifier=com.morgancrm.web.server') && /Authority=Apple Development:/.test(output);
}

function signBackend(binary) {
  let signing;
  try {
    signing = findSigningIdentity();
  } catch {
    // No Apple Development certificate (a fresh Mac): an ad-hoc signature still runs the server,
    // but macOS may ask for Keychain access again after each rebuild.
    signing = { identity: '-', label: 'ad hoc (нет сертификата Apple Development; Keychain может спрашивать пароль)' };
  }
  process.stdout.write(`🔐 Signing backend: ${signing.label}\n`);
  runSync('codesign', ['--force', '--sign', signing.identity, '--identifier', 'com.morgancrm.web.server', '--timestamp=none', binary]);
  runSync('codesign', ['--verify', '--verbose=2', binary]);
}

function readState() {
  if (!existsSync(statePath)) return null;
  try {
    return JSON.parse(readFileSync(statePath, 'utf8'));
  } catch {
    rmSync(statePath, { force: true });
    return null;
  }
}

function writeState(state) {
  mkdirSync(runtimeDirectory, { recursive: true });
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

function clearState() {
  rmSync(statePath, { force: true });
}

function processIsRunning(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function stopProcessGroup(pid) {
  if (!processIsRunning(pid)) return;
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try { process.kill(pid, 'SIGTERM'); } catch { /* Process exited after check. */ }
  }
}

function wait(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

async function portIsAvailable(port) {
  return new Promise((resolvePromise) => {
    const server = createServer();
    server.once('error', () => resolvePromise(false));
    server.listen({ host: '127.0.0.1', port }, () => server.close(() => resolvePromise(true)));
  });
}

async function responds(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1_500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function readyFrontendURL() {
  const state = readState();
  if (!state || !processIsRunning(state.controllerPid)) return null;
  const frontendURL = `http://localhost:${state.frontendPort}`;
  const ready = await responds(`http://127.0.0.1:${backendPort}/health`) && await responds(frontendURL);
  return ready ? frontendURL : null;
}

function openChrome(url) {
  spawn('open', ['-a', 'Google Chrome', url], { detached: true, stdio: 'ignore' }).unref();
}

function attachOutput(child, label) {
  child.stdout?.on('data', (chunk) => process.stdout.write(`[${label}] ${chunk}`));
  child.stderr?.on('data', (chunk) => process.stderr.write(`[${label}] ${chunk}`));
}

/**
 * Waits for a process to really exit, then insists. The backend holds the
 * TDLib database lock until it is gone; a second backend started meanwhile
 * comes up without Telegram, so "asked to stop" is not good enough.
 */
async function ensureExited(pid, label, milliseconds = 15_000) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (!processIsRunning(pid)) return;
    await wait(200);
  }
  if (!processIsRunning(pid)) return;
  process.stdout.write(`${label} не завершился за ${milliseconds / 1000} с — останавливаю принудительно.\n`);
  try { process.kill(-pid, 'SIGKILL'); } catch {
    try { process.kill(pid, 'SIGKILL'); } catch { /* Exited just now. */ }
  }
}

async function stopFromState() {
  const state = readState();
  if (!state) {
    process.stdout.write('MorganCRM Web не запущен launcher-ом.\n');
    return;
  }
  stopProcessGroup(state.controllerPid);
  await wait(750);
  stopProcessGroup(state.frontendPid);
  stopProcessGroup(state.whatsappPid);
  stopProcessGroup(state.azerothPid);
  stopProcessGroup(state.aiprojectPid);
  stopProcessGroup(state.backendPid);
  await ensureExited(state.backendPid, 'Backend');
  clearState();
  process.stdout.write('MorganCRM Web остановлен.\n');
}

async function showStatus() {
  const frontendURL = await readyFrontendURL();
  if (!frontendURL) {
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${frontendURL}\n`);
}

async function chooseFrontendPort() {
  for (const port of frontendPorts) {
    if (await portIsAvailable(port)) return port;
  }
  throw new Error('Порты 3000 и 3001 уже заняты. Закрой ненужный dev-сервер и повтори запуск.');
}

async function serve() {
  const existingState = readState();
  if (existingState?.controllerPid && processIsRunning(existingState.controllerPid)) {
    const frontendURL = await readyFrontendURL();
    if (frontendURL) openChrome(frontendURL);
    process.stdout.write(`MorganCRM Web уже запускается или работает.\n`);
    return;
  }
  if (existingState) clearState();

  if (!(await portIsAvailable(backendPort))) {
    throw new Error(`Порт ${backendPort} уже занят. Launcher не будет запускать второй backend.`);
  }
  const frontendPort = await chooseFrontendPort();
  const frontendURL = `http://localhost:${frontendPort}`;

  const rebuildRequired = backendNeedsBuild();
  // Claim the launch before the (possibly long) build: a second click on the
  // app then waits for this run instead of starting a parallel `swift build`.
  writeState({ version: 1, controllerPid: process.pid, phase: rebuildRequired ? 'building' : 'starting', startedAt: new Date().toISOString() });
  const serverBinary = rebuildRequired ? buildBackend() : currentBackendBinary();
  try { ensureCalendarHelper(); } catch (error) { process.stdout.write(`⚠️ Calendar helper: ${error.message}\n`); }
  if (!serverBinary) throw new Error('MorganCRMWebServer не найден.');
  if (rebuildRequired || !binaryHasValidSignature(serverBinary)) signBackend(serverBinary);
  if (!rebuildRequired) process.stdout.write(`✅ Using current backend binary: ${serverBinary}\n`);

  const children = [];
  let stopping = false;
  const stop = (exitCode = 0) => {
    if (stopping) return;
    stopping = true;
    for (const child of children) stopProcessGroup(child.pid);
    clearState();
    setTimeout(() => process.exit(exitCode), 1_000).unref();
  };

  // One token per launch, shared by the WhatsApp bridge, the frontend and the Swift server.
  const whatsappToken = randomBytes(24).toString('hex');
  const backendProcess = spawn(serverBinary, [], {
    cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MORGANCRM_WA_TOKEN: whatsappToken, MORGANCRM_WA_PORT: '8082' },
  });
  // MORGANCRM_PROD=1: the optimized build (much faster on a phone) instead of the dev server.
  const production = process.env.MORGANCRM_PROD === '1';
  if (production) {
    process.stdout.write('📦 Собираю боевую сборку frontend…\n');
    const built = spawnSync('npm', ['run', 'build', '--prefix', 'frontend'], { cwd: root, stdio: 'inherit' });
    if (built.status !== 0) throw new Error('Не удалось собрать боевую сборку frontend.');
  }
  // The WhatsApp bridge (Node, next to the Swift server). The token is made fresh for every
  // launch and shared only with the frontend process, which is the one that talks to it.
  const whatsappDirectory = resolve(root, 'whatsapp');
  let whatsappProcess;
  if (existsSync(resolve(whatsappDirectory, 'node_modules')) && await portIsAvailable(8082)) {
    whatsappProcess = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', resolve(whatsappDirectory, 'src', 'server.mjs')], {
      cwd: whatsappDirectory, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, MORGANCRM_WA_TOKEN: whatsappToken, MORGANCRM_WA_PORT: '8082' },
    });
    attachOutput(whatsappProcess, 'WhatsApp');
    whatsappProcess.on('exit', (code) => { if (!stopping) process.stderr.write(`[WhatsApp] завершился (${code ?? 'unknown'}); остальное продолжает работать.\n`); });
  } else {
    process.stdout.write('ℹ️ WhatsApp-мост не запущен: нет whatsapp/node_modules (npm install --ignore-scripts в папке whatsapp) или занят порт 8082.\n');
  }
  // Azeroth Capital (Node, no dependencies): market analytics with its own database. Optional like WhatsApp:
  // its failure must not take the CRM down. The data lives on KINGSTON when that volume is mounted.
  const azerothToken = randomBytes(24).toString('hex');
  const azerothDirectory = resolve(root, 'azeroth');
  const azerothData = process.env.MORGANCRM_AZEROTH_DATA
    ?? (existsSync('/Volumes/KINGSTON/AI_Workspace/AzerothCapital') ? '/Volumes/KINGSTON/AI_Workspace/AzerothCapital/data' : '');
  let azerothProcess;
  if (existsSync(resolve(azerothDirectory, 'src', 'server.mjs')) && await portIsAvailable(8083)) {
    azerothProcess = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', resolve(azerothDirectory, 'src', 'server.mjs')], {
      cwd: azerothDirectory, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, MORGANCRM_AZEROTH_TOKEN: azerothToken, MORGANCRM_AZEROTH_PORT: '8083', ...(azerothData ? { MORGANCRM_AZEROTH_DATA: azerothData } : {}) },
    });
    attachOutput(azerothProcess, 'Azeroth');
    azerothProcess.on('exit', (code) => { if (!stopping) process.stderr.write(`[Azeroth] завершился (${code ?? 'unknown'}); остальное продолжает работать.\n`); });
  } else {
    process.stdout.write('ℹ️ Azeroth Capital не запущен: нет azeroth/src/server.mjs или занят порт 8083.\n');
  }
  // AI Project (read-only service, own session, tokens in the Keychain). Optional like Azeroth: its failure must not take the CRM down.
  const aiprojectToken = randomBytes(24).toString('hex');
  const aiprojectDirectory = resolve(root, 'aiproject');
  let aiprojectProcess;
  if (existsSync(resolve(aiprojectDirectory, 'src', 'server.mjs')) && await portIsAvailable(8084)) {
    aiprojectProcess = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', resolve(aiprojectDirectory, 'src', 'server.mjs')], {
      cwd: aiprojectDirectory, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, MORGANCRM_AIPROJECT_TOKEN: aiprojectToken, MORGANCRM_AIPROJECT_PORT: '8084' },
    });
    attachOutput(aiprojectProcess, 'AIProject');
    aiprojectProcess.on('exit', (code) => { if (!stopping) process.stderr.write(`[AIProject] завершился (${code ?? 'unknown'}); остальное продолжает работать.\n`); });
  } else {
    process.stdout.write('ℹ️ AI Project не запущен: нет aiproject/src/server.mjs или занят порт 8084.\n');
  }
  const frontendProcess = spawn('npm', ['run', production ? 'start' : 'dev', '--prefix', 'frontend', '--', '--port', String(frontendPort)], {
    cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MORGANCRM_WA_TOKEN: whatsappProcess ? whatsappToken : '', MORGANCRM_WA_PORT: '8082', MORGANCRM_AZEROTH_TOKEN: azerothProcess ? azerothToken : '', MORGANCRM_AZEROTH_PORT: '8083', MORGANCRM_AIPROJECT_TOKEN: aiprojectProcess ? aiprojectToken : '', MORGANCRM_AIPROJECT_PORT: '8084' },
  });
  children.push(backendProcess, frontendProcess);
  if (whatsappProcess) children.push(whatsappProcess);
  if (azerothProcess) children.push(azerothProcess);
  if (aiprojectProcess) children.push(aiprojectProcess);
  attachOutput(backendProcess, 'MorganCRM API');
  attachOutput(frontendProcess, 'MorganCRM Web');
  for (const [index, child] of children.entries()) {
    if (child === whatsappProcess || child === azerothProcess || child === aiprojectProcess) continue; // optional: its failure must not take the CRM down
    const label = index === 0 ? 'MorganCRM API' : 'MorganCRM Web';
    child.on('error', (error) => { process.stderr.write(`[${label}] ${error.message}\n`); stop(1); });
    child.on('exit', (code, signal) => {
      if (!stopping) {
        process.stderr.write(`[${label}] завершился (${signal ?? code ?? 'unknown'}).\n`);
        stop(code ?? 1);
      }
    });
  }

  writeState({
    version: 1,
    controllerPid: process.pid,
    phase: 'running',
    backendPid: backendProcess.pid,
    frontendPid: frontendProcess.pid,
    whatsappPid: whatsappProcess?.pid,
    azerothPid: azerothProcess?.pid,
    aiprojectPid: aiprojectProcess?.pid,
    frontendPort,
    startedAt: new Date().toISOString(),
  });

  while (true) {
    const readyURL = await readyFrontendURL();
    if (readyURL) {
      process.stdout.write(`✅ MorganCRM Web: ${readyURL}\n`);
      process.stdout.write(`✅ Локальный API: http://127.0.0.1:${backendPort}\n`);
      openChrome(readyURL);
      break;
    }
    if (!processIsRunning(backendProcess.pid) || !processIsRunning(frontendProcess.pid)) {
      stop(1);
      return;
    }
    await wait(250);
  }

  process.on('SIGINT', () => stop(0));
  process.on('SIGTERM', () => stop(0));
}

async function launch() {
  const existingState = readState();
  if (existingState?.controllerPid && processIsRunning(existingState.controllerPid)) {
    if (!(await readyFrontendURL())) notify('Уже запускается — подождите, откроется сам.');
    while (processIsRunning(existingState.controllerPid)) {
      const frontendURL = await readyFrontendURL();
      if (frontendURL) {
        openChrome(frontendURL);
        return;
      }
      await wait(250);
    }
    throw new Error('Предыдущий запуск MorganCRM Web завершился с ошибкой.');
  }
  if (existingState) clearState();

  mkdirSync(dirname(logPath), { recursive: true });
  const logDescriptor = openSync(logPath, 'a');
  const controller = spawn(process.execPath, [resolve(scriptDirectory, 'dev.mjs'), '--serve'], {
    cwd: root,
    detached: true,
    stdio: ['ignore', logDescriptor, logDescriptor],
  });
  controller.unref();
  closeSync(logDescriptor);

  let announcedBuild = false;
  while (processIsRunning(controller.pid)) {
    const frontendURL = await readyFrontendURL();
    if (frontendURL) return;
    if (!announcedBuild && readState()?.phase === 'building') {
      announcedBuild = true;
      notify('Собираю backend после обновления — это 1–3 минуты. Окно откроется само.');
    }
    await wait(250);
  }
  const reason = lastLogFailure();
  throw new Error(`Backend или frontend завершился до готовности${reason ? `: ${reason}` : ''}. Подробнее: ~/Library/Logs/MorganCRMWeb-dev.log`);
}

/** The last line of this run that reads as a failure, so the dialog names it. */
function lastLogFailure() {
  try {
    const lines = readFileSync(logPath, 'utf8').trimEnd().split('\n').slice(-60).reverse();
    const line = lines.find((entry) => /ENOENT|❌|завершился|error|Error/.test(entry));
    return line?.replace(/^\[[^\]]+\]\s*/, '').trim().slice(0, 180);
  } catch {
    return undefined;
  }
}

if (command === '--stop') {
  await stopFromState();
} else if (command === '--status') {
  await showStatus();
} else if (command === '--launch') {
  try { await launch(); } catch (error) {
    process.stderr.write(`❌ ${error.message}\n`);
    process.exitCode = 1;
  }
} else if (command === '--serve' || command === 'start') {
  try { await serve(); } catch (error) {
    process.stderr.write(`❌ ${error.message}\n`);
    process.exitCode = 1;
  }
} else {
  process.stderr.write('Использование: node scripts/dev.mjs [start|--launch|--status|--stop]\n');
  process.exitCode = 1;
}
