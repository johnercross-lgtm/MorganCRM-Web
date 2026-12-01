import { afterEach, describe, expect, it, vi } from 'vitest';
import { isWhatsAppChat, toMessage, whatsappMediaURL, withWhatsApp } from '@/lib/whatsapp-channel';
import type { WhatsAppMessage } from '@/lib/whatsapp';

const wa: WhatsAppMessage = { id: '1700000000000123', chatID: '5128576242168996', fromMe: false, kind: 'image', text: 'вид', ts: 1_700_000_000_000, status: 'received', media: { kind: 'image', mime: 'image/jpeg', name: '', size: 10, seconds: 0 } };

describe('WhatsApp channel', () => {
  afterEach(() => vi.restoreAllMocks());

  it('tells WhatsApp chats from Telegram ones by number', () => {
    expect(isWhatsAppChat('5128576242168996')).toBe(true);
    expect(isWhatsAppChat('-1003997768702')).toBe(false);
    expect(isWhatsAppChat('7433573254')).toBe(false);
    expect(isWhatsAppChat(undefined)).toBe(false);
  });

  it('draws a bridge message like a Telegram one, with media pointed at the bridge', () => {
    const message = toMessage(wa);
    expect(message.date).toBe('2023-11-14T22:13:20.000Z');
    expect(message.media?.kind).toBe('photo');
    expect(message.media?.fileID).toBe('wa:5128576242168996:1700000000000123');
    expect(whatsappMediaURL(message.media!.fileID!)).toBe('/api/whatsapp/chats/5128576242168996/media/1700000000000123');
    expect(whatsappMediaURL('12345')).toBeUndefined();
    expect(toMessage({ ...wa, fromMe: true, media: undefined, status: 'pending' }).sendingState).toBe('sent');
    expect(toMessage({ ...wa, fromMe: true, media: undefined, status: 'error' }).sendingState).toMatch(/^failed/);
  });

  it('sends WhatsApp chat calls to the bridge and leaves Telegram ones alone', async () => {
    // The wrapper replaces the methods in place, so the spies are kept apart.
    const openChat = vi.fn(async (_id: string) => 'telegram');
    const botInfo = vi.fn(async (_id: string) => 'bot');
    const api = withWhatsApp({ openChat, mediaURL: (id: string) => `/api/media/${id}`, fileStatus: async (_id: string) => 'telegram-status', botInfo });
    expect(await api.openChat('-1003997768702')).toBe('telegram');
    expect(openChat).toHaveBeenCalledTimes(1);

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messages: [wa], hasMore: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const page = await api.openChat('5128576242168996') as unknown as { messages: { id: string }[]; hasOlder: boolean };
    expect(page.messages[0].id).toBe(wa.id);
    expect(page.hasOlder).toBe(true);
    expect(openChat).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls as unknown as string[][])[0][0])).toContain('/api/whatsapp/chats/5128576242168996/messages');

    expect(api.mediaURL('wa:5128576242168996:9')).toBe('/api/whatsapp/chats/5128576242168996/media/9');
    expect(api.mediaURL('42')).toBe('/api/media/42');
    expect(await api.fileStatus('wa:5128576242168996:9')).toMatchObject({ isDownloaded: true });
    expect(await api.botInfo('5128576242168996')).toMatchObject({ isBot: false });
    expect(botInfo).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
