// Demo: the real service over HTTP, talking to the invented mock of AI Project, with in-memory secrets (nothing touches the real
// Keychain or a real account). Used for screenshots. Run: node test/demo.mjs  (sign in with demo@example.test / demo-password-1)
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server.mjs';
import { createMemorySecrets } from '../src/secrets.mjs';
import { startMock } from './mock.mjs';

const mock = await startMock({ port: 8099 });
startServer({ MORGANCRM_AIPROJECT_PORT: process.env.MORGANCRM_AIPROJECT_PORT ?? '8094', MORGANCRM_AIPROJECT_TOKEN: process.env.MORGANCRM_AIPROJECT_TOKEN }, {
  secrets: createMemorySecrets(), endpoints: mock.endpoints, dir: mkdtempSync(join(tmpdir(), 'aiproject-demo-')),
});
console.log(`[demo] mock AI Project on ${mock.url}`);
