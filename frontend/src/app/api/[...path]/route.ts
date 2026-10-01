import type { NextRequest } from 'next/server';

const backendOrigin = 'http://127.0.0.1:8081';
const forwardableHeaders = [
  'accept',
  'content-type',
  'if-none-match',
  'range',
  'if-range',
];

async function forward(request: NextRequest): Promise<Response> {
  const incoming = new URL(request.url);
  const headers = new Headers();
  for (const name of forwardableHeaders) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  try {
    const upstream = await fetch(`${backendOrigin}${incoming.pathname}${incoming.search}`, {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer(),
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(120_000),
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
