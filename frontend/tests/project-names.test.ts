import { describe, expect, it } from 'vitest';
import { agentFolderNameFromChat, briefFromChat, crmFolderNameFromChat, searchChats } from '@/lib/project-names';
import type { Chat } from '@/lib/types';

const chat = (patch: Partial<Chat>): Chat => ({ id: '1', title: 'Клиент', ...patch } as Chat);

describe('project names from chats', () => {
  it('names a CRM folder after the project the MyChatBot title names', () => {
    expect(crmFolderNameFromChat(chat({ title: 'AI(Greenforest школа англійської)MyChatBot', detectedProjectName: 'Greenforest школа англійської' }))).toBe('Greenforest школа англійської');
    expect(crmFolderNameFromChat(chat({ title: 'AI (Royale Chain) MyChatBot' }))).toBe('Royale Chain');
    expect(crmFolderNameFromChat(chat({ title: 'Олександр Чубай' }))).toBe('Олександр Чубай');
  });

  it('names an Agents folder exactly like the chat, made safe for a file system', () => {
    expect(agentFolderNameFromChat({ title: 'AI(OK health БАДи)MyChatBot' })).toBe('AI(OK health БАДи)MyChatBot');
    expect(agentFolderNameFromChat({ title: 'a/b: c' })).toBe('a-b- c');
  });

  it('finds chats by every word, newest first, and keeps the list short', () => {
    const list = [
      chat({ id: 'a', title: 'AI Hotel Natali', lastMessageAt: '2026-11-01T10:00:00Z' }),
      chat({ id: 'b', title: 'AI Hotel Royal', lastMessageAt: '2026-11-20T10:00:00Z' }),
      chat({ id: 'c', title: 'Dentist', username: 'hotelguy', lastMessageAt: '2026-11-10T10:00:00Z' }),
    ];
    expect(searchChats(list, 'hotel').map((item) => item.id)).toEqual(['b', 'c', 'a']);
    expect(searchChats(list, 'hotel natali').map((item) => item.id)).toEqual(['a']);
    expect(searchChats(list, '', 2)).toHaveLength(2);
  });

  it('starts a brief from what the CRM knows', () => {
    const text = briefFromChat(chat({ title: 'Клиент А', username: 'klient', tariffName: 'Pro', tariffPrice: '$99', mcp: 'palmy', note: 'Важный клиент', kind: 'whatsapp' }), 'Клиент А', ['Проекты']);
    expect(text).toContain('# Клиент А');
    expect(text).toContain('- Канал: WhatsApp');
    expect(text).toContain('- Telegram: @klient');
    expect(text).toContain('- Тариф: Pro · $99');
    expect(text).toContain('- MCP: palmy');
    expect(text).toContain('## Заметка из CRM');
  });
});
