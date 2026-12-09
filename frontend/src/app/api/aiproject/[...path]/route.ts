import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

const port = process.env.MORGANCRM_AIPROJECT_PORT ?? '8084';

/**
 * AI Project is local-only, like the WhatsApp bridge: every route is for the local window
 * (same machine, same origin) and the service token never leaves the server.
 */
function isLocalWindow(request: NextRequest): boolean {
  const hostHeader = request.headers.get('host');
  let origin: string;
  try {
    origin = hostHeader ? new URL(`${request.nextUrl.protocol}//${hostHeader}`).origin : request.nextUrl.origin;
  } catch {
    return false;
  }
  const hostname = new URL(origin).hostname.toLowerCase();
  const local = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
  const requestOrigin = request.headers.get('origin');
  return local && request.headers.get('sec-fetch-site') === 'same-origin' && (!requestOrigin || requestOrigin === origin);
}

async function forward(request: NextRequest): Promise<Response> {
  const token = process.env.MORGANCRM_AIPROJECT_TOKEN ?? '';
  if (!isLocalWindow(request)) return Response.json({ error: 'Доступно только из локального окна на этом Mac.' }, { status: 403 });
  if (!token) return Response.json({ error: 'AI Project не запущен. Перезапустите Morgan CRM через launcher.' }, { status: 503 });

  const path = request.nextUrl.pathname.replace(/^\/api\/aiproject/, '') || '/';
  try {
    const upstream = await fetch(`http://127.0.0.1:${port}${path}${request.nextUrl.search}`, {
      method: request.method,
      headers: { 'x-morgancrm-token': token, 'content-type': request.headers.get('content-type') ?? 'application/json' },
      body: request.method === 'GET' || request.method === 'DELETE' ? undefined : await request.arrayBuffer(),
      cache: 'no-store',
      signal: AbortSignal.timeout(120_000),
    });
    const headers = new Headers();
    for (const name of ['content-type', 'content-length', 'cache-control', 'x-content-type-options']) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return Response.json({ error: 'Сервис AI Project не отвечает.' }, { status: 502 });
  }
}

export const GET = forward;
export const POST = forward;
// No PUT/DELETE: the service has no write route, and the proxy does not offer one either.
