import { describe, expect, it } from 'vitest';
import { dayTitle, mergeMessages, upsertChat, type WhatsAppChat, type WhatsAppMessage } from '@/lib/whatsapp';

const message = (id: string, ts: number, text = id): WhatsAppMessage => ({ id, chatID: 'c', fromMe: false, kind: 'text', text, ts, status: 'received' });
const chat = (id: string, lastAt: number): WhatsAppChat => ({ id, name: id, isGroup: false, lastAt, preview: '', unread: 0 });

describe('WhatsApp helpers', () => {
  it('merges messages oldest first without duplicates, the newer copy winning', () => {
    const merged = mergeMessages([message('1', 10), message('3', 30)], [message('2', 20), message('3', 30, 'edited')]);
    expect(merged.map((item) => item.id)).toEqual(['1', '2', '3']);
    expect(merged[2].text).toBe('edited');
  });

  it('keeps the chat list newest first when a chat is updated', () => {
    const list = upsertChat([chat('a', 30), chat('b', 20)], chat('b', 40));
    expect(list.map((item) => item.id)).toEqual(['b', 'a']);
    expect(list).toHaveLength(2);
  });

  it('names days relative to today', () => {
    const now = new Date(2026, 10, 26, 15, 0);
    expect(dayTitle(new Date(2026, 10, 26, 9, 5).getTime(), false, now)).toBe('Сегодня');
    expect(dayTitle(new Date(2026, 10, 26, 9, 5).getTime(), true, now)).toBe('09:05');
    expect(dayTitle(new Date(2026, 10, 25, 23, 0).getTime(), false, now)).toBe('Вчера');
    expect(dayTitle(new Date(2026, 9, 3).getTime(), false, now)).toContain('октября');
  });
});
