import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const root = resolve(scriptDirectory, '..');
const backend = resolve(root, 'backend');

function runSync(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    ...options,
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }

  return result;
}

function findSigningIdentity() {
  const configured = process.env.MORGANCRM_CODESIGN_IDENTITY?.trim();

  if (configured) {
    return {
      identity: configured,
      label: configured,
    };
  }

  const result = spawnSync(
    'security',
    ['find-identity', '-v', '-p', 'codesigning'],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;

  const match = output.match(
    /([0-9A-Fa-f]{40})\s+"(Apple Development:[^"]+)"/,
  );

  if (!match) {
    process.stderr.write(
      '\n❌ Apple Development signing identity не найден.\n',
    );
    process.stderr.write(
      'Проверь: security find-identity -v -p codesigning\n\n',
    );
    process.exit(1);
  }

  return {
    identity: match[1],
    label: match[2],
  };
}

process.stdout.write('\n🔨 Building MorganCRM backend…\n');

runSync(
  'swift',
  [
    'build',
    '--package-path',
    backend,
    '--product',
    'MorganCRMWebServer',
  ],
);

const binResult = spawnSync(
  'swift',
  [
    'build',
    '--package-path',
    backend,
    '--show-bin-path',
  ],
  {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  },
);

if (binResult.error || binResult.status !== 0) {
  process.stderr.write(
    '\n❌ Не удалось определить Swift build directory.\n',
  );
  process.exit(binResult.status ?? 1);
}

const binDirectory = binResult.stdout.trim();
const serverBinary = resolve(
  binDirectory,
  'MorganCRMWebServer',
);

const signing = findSigningIdentity();

process.stdout.write(
  `🔐 Signing backend: ${signing.label}\n`,
);

runSync(
  'codesign',
  [
    '--force',
    '--sign',
    signing.identity,
    '--identifier',
    'com.morgancrm.web.server',
    '--timestamp=none',
    serverBinary,
  ],
);

runSync(
  'codesign',
  [
    '--verify',
    '--verbose=2',
    serverBinary,
  ],
);

process.stdout.write(
  '✅ MorganCRMWebServer подписан стабильной подписью\n\n',
);

const children = [
  spawn(serverBinary, [], {
    cwd: root,
    stdio: ['inherit', 'pipe', 'pipe'],
  }),
  spawn(
    'npm',
    ['run', 'dev', '--prefix', 'frontend'],
    {
      cwd: root,
      stdio: ['inherit', 'pipe', 'pipe'],
    },
  ),
];

const names = [
  'MorganCRM API',
  'MorganCRM Web',
];

let stopping = false;

for (const [index, child] of children.entries()) {
  child.stdout?.on(
    'data',
    (chunk) =>
      process.stdout.write(
        `[${names[index]}] ${chunk}`,
      ),
  );

  child.stderr?.on(
    'data',
    (chunk) =>
      process.stderr.write(
        `[${names[index]}] ${chunk}`,
      ),
  );

  child.on('error', (error) => {
    process.stderr.write(
      `[${names[index]}] ${error.message}\n`,
    );
    stop(1);
  });

  child.on('exit', (code) => {
    if (!stopping && code !== 0) {
      stop(code ?? 1);
    }
  });
}

console.log('MorganCRM Web: http://localhost:3000');
console.log('Локальный API: http://127.0.0.1:8081');

function stop(code = 0) {
  if (stopping) return;

  stopping = true;

  for (const child of children) {
    if (
      child.exitCode === null &&
      child.signalCode === null
    ) {
      child.kill('SIGTERM');
    }
  }

  setTimeout(
    () => process.exit(code),
    1000,
  ).unref();
}

process.on(
  'SIGINT',
  () => stop(0),
);

process.on(
  'SIGTERM',
  () => stop(0),
);
