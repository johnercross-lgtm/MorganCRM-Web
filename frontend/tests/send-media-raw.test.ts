import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';

afterEach(() => vi.unstubAllGlobals());

describe('large uploads', () => {
  it('sends the file itself as the request body, with the details in the query, not as base64 JSON', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ id: '1' }), { status: 200 }); }));
    const file = new File([new Uint8Array(10)], 'big video.mp4', { type: 'video/mp4' });
    await api.sendMediaRaw('42', file, 'подпись', '7', { asFile: true });
    const url = new URL(calls[0].url, 'http://x');
    expect(url.pathname).toBe('/api/chats/42/media/upload');
    expect(Object.fromEntries(url.searchParams)).toEqual({ fileName: 'big video.mp4', mimeType: 'video/mp4', caption: 'подпись', replyTo: '7', asFile: '1' });
    expect(calls[0].init?.body).toBe(file);
    expect(calls[0].init?.method).toBe('POST');
  });
});
