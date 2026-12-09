import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

async function call(path: string, headers: Record<string, string>, method = 'GET') {
  vi.stubEnv('MORGANCRM_AIPROJECT_TOKEN', 'x'.repeat(32));
  vi.stubEnv('MORGANCRM_AIPROJECT_PORT', '8084');
  const { GET, POST } = await import('@/app/api/aiproject/[...path]/route');
  const request = new NextRequest(`http://localhost:3000/api/aiproject${path}`, { method, headers: { host: 'localhost:3000', ...headers } });
  return (method === 'GET' ? GET : POST)(request);
}

describe('AI Project BFF route', () => {
  it('forwards a same-origin call to the sidecar with the service token and the right path', async () => {
    const fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await call('/overview?force=1', { 'sec-fetch-site': 'same-origin' });
    expect(response.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8084/overview?force=1');
    expect((init.headers as Record<string, string>)['x-morgancrm-token']).toHaveLength(32);
  });

  it('refuses calls that are not from the local window and never forwards them', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect((await call('/status', { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await call('/status', { host: 'evil.example', 'sec-fetch-site': 'same-origin' })).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not leak the token in its answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    const response = await call('/status', { 'sec-fetch-site': 'same-origin' });
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('xxxxxxxx');
  });
});
