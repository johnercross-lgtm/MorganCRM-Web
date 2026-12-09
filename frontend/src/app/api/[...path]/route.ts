import type { NextRequest } from 'next/server';

const backendOrigin = 'http://127.0.0.1:8081';
const forwardableHeaders = [
  'accept',
  'content-type',
  'if-none-match',
  'range',
  'if-range',
];

const localSensitiveRoutes = [
  /^\/api\/chats\/[^/]+\/accesses$/,
  /^\/api\/accesses\/[^/]+(?:\/password)?$/,
  /^\/api\/projects\/[^/]+\/accesses$/,
  /^\/api\/project-accesses\/[^/]+(?:\/password)?$/,
  /^\/api\/project-accesses\/import$/,
  // The project shell reads and writes files on this Mac: local window only.
  /^\/api\/agents\//,
  // Mini Apps run with this account's Telegram login, and bot buttons act as it: local window only.
  /^\/api\/chats\/[^/]+\/webapp$/,
  /^\/api\/webapp\//,
  /^\/api\/chats\/[^/]+\/messages\/[^/]+\/callback$/,
];

function isSensitivePath(pathname: string): boolean {
  return localSensitiveRoutes.some((route) => route.test(pathname));
}

function isLocalSensitiveRequest(request: NextRequest, pathname: string): boolean {
  if (!isSensitivePath(pathname)) return true;

  const hostHeader = request.headers.get('host');
  let requestOrigin: string;
  try {
    requestOrigin = hostHeader
      ? new URL(`${request.nextUrl.protocol}//${hostHeader}`).origin
      : request.nextUrl.origin;
  } catch {
    return false;
  }
  const hostname = new URL(requestOrigin).hostname.toLowerCase();
  const isLocalHost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  const isSameOrigin = fetchSite === 'same-origin' && (!origin || origin === requestOrigin);

  return isLocalHost && isSameOrigin;
}

async function forward(request: NextRequest): Promise<Response> {
  const incoming = new URL(request.url);
  if (!isLocalSensitiveRequest(request, incoming.pathname)) {
    const message = incoming.pathname.startsWith('/api/agents/')
      ? 'Раздел «Агенты» открывается только в локальном окне на этом Mac: в нём файлы и доступы клиентов, а у приложения нет входа по паролю.'
      : 'Эти доступы доступны только в локальном окне MorganCRM.';
    return Response.json({ error: message }, { status: 403 });
  }
  const headers = new Headers();
  for (const name of forwardableHeaders) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  // The event stream stays open for as long as the page does; it ends when the page leaves.
  const streaming = incoming.pathname === '/api/events/stream';
  // A big file is passed on as a stream (never held in memory) and may take longer than an ordinary request.
  const bigUpload = request.method === 'POST' && /^\/api\/chats\/[^/]+\/media\/upload$/.test(incoming.pathname);
  try {
    const upstream = await fetch(`${backendOrigin}${incoming.pathname}${incoming.search}`, {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : bigUpload ? request.body : await request.arrayBuffer(),
      ...(bigUpload ? { duplex: 'half' } : {}),
      cache: 'no-store',
      redirect: 'manual',
      signal: streaming ? request.signal : AbortSignal.timeout(bigUpload ? 60 * 60_000 : 120_000),
    });
    const responseHeaders = new Headers();
    for (const name of [
      'content-type',
      'cache-control',
      'etag',
      'location',
      'accept-ranges',
      'content-range',
      'content-length',
    ]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    if (isSensitivePath(incoming.pathname)) responseHeaders.set('cache-control', 'no-store, private');
    if (streaming) { responseHeaders.set('cache-control', 'no-cache, no-transform'); responseHeaders.set('x-accel-buffering', 'no'); }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return Response.json({ error: 'Сервер MorganCRM Web недоступен. Запустите локальный backend.' }, { status: 502 });
  }
}

export const GET = forward;
export const POST = forward;
export const PATCH = forward;
export const PUT = forward;
export const DELETE = forward;
