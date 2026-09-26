import { spawn } from 'node:child_process';

const children = [
  spawn('swift', ['run', '--package-path', 'backend', 'MorganCRMWebServer'], { stdio: ['inherit', 'pipe', 'pipe'] }),
  spawn('npm', ['run', 'dev', '--prefix', 'frontend'], { stdio: ['inherit', 'pipe', 'pipe'] }),
];

const names = ['MorganCRM API', 'MorganCRM Web'];
let stopping = false;

for (const [index, child] of children.entries()) {
  child.stdout?.on('data', (chunk) => process.stdout.write(`[${names[index]}] ${chunk}`));
  child.stderr?.on('data', (chunk) => process.stderr.write(`[${names[index]}] ${chunk}`));
  child.on('error', (error) => {
    process.stderr.write(`[${names[index]}] ${error.message}\n`);
    stop(1);
  });
  child.on('exit', (code) => {
    if (!stopping && code !== 0) stop(code ?? 1);
  });
}

console.log('MorganCRM Web: http://localhost:3000');
console.log('Локальный API: http://127.0.0.1:8081');

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(code), 1000).unref();
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
