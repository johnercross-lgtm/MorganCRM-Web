import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

const port = process.env.MORGANCRM_WA_PORT ?? '8082';

/**
 * The WhatsApp bridge is this account's WhatsApp: every route is for the local window only
 * (same machine, same origin), and the bridge's own token never leaves the server.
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
  const token = process.env.MORGANCRM_WA_TOKEN ?? '';
  if (!isLocalWindow(request)) return Response.json({ error: 'Доступно только из локального окна на этом Mac.' }, { status: 403 });
  if (!token) return Response.json({ error: 'WhatsApp-мост не запущен. Перезапустите Morgan CRM через launcher.' }, { status: 503 });

  const path = request.nextUrl.pathname.replace(/^\/api\/whatsapp/, '') || '/';
  const streaming = path === '/events';
  try {
    const upstream = await fetch(`http://127.0.0.1:${port}${path}${request.nextUrl.search}`, {
      method: request.method,
      headers: { 'x-morgancrm-token': token, 'content-type': request.headers.get('content-type') ?? 'application/json' },
      body: request.method === 'GET' ? undefined : await request.arrayBuffer(),
      cache: 'no-store',
      signal: streaming ? request.signal : AbortSignal.timeout(60_000),
    });
    const headers = new Headers();
    for (const name of ['content-type', 'content-length', 'cache-control', 'x-content-type-options']) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (streaming) { headers.set('cache-control', 'no-cache, no-transform'); headers.set('x-accel-buffering', 'no'); }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return Response.json({ error: 'WhatsApp-мост не отвечает.' }, { status: 502 });
  }
}

export const GET = forward;
export const POST = forward;
