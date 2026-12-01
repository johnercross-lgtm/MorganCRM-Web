import { folderNameFromTitle } from './agents';
import type { Chat } from './types';

/** A CRM folder's name for a chat: the project the MyChatBot title already names, else the title tidied. */
export function crmFolderNameFromChat(chat: Pick<Chat, 'title' | 'detectedProjectName'>): string {
  const detected = chat.detectedProjectName?.trim();
  if (detected) return detected;
  const tidy = chat.title
    .replace(/^\s*AI\s*[(\-–:]?\s*/i, '')
    .replace(/\)?\s*my\s*chat\s*bot\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return tidy || chat.title.trim();
}

/** The Agents project folder for a chat is named exactly like the chat. */
export function agentFolderNameFromChat(chat: Pick<Chat, 'title'>): string {
  return folderNameFromTitle(chat.title);
}

/** Chats matching a search (every word, any order), recent first; `limit` keeps a dropdown short. */
export function searchChats<T extends Pick<Chat, 'title' | 'username'> & { lastMessageAt?: string | number }>(chats: T[], query: string, limit = 8): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const when = (chat: T) => (chat.lastMessageAt === undefined ? 0 : new Date(typeof chat.lastMessageAt === 'number' ? chat.lastMessageAt * 1000 : chat.lastMessageAt).valueOf() || 0);
  return chats
    .filter((chat) => {
      const text = `${chat.title} ${chat.username ?? ''}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => when(b) - when(a))
    .slice(0, limit);
}

/** The CRM facts a brief starts from, so a new project folder does not begin empty. */
export function briefFromChat(chat: Chat, projectName: string, folderTitles: string[] = []): string {
  const line = (label: string, value?: string | null) => `- ${label}: ${value?.trim() ?? ''}`.trimEnd();
  const tariff = [chat.tariffName, chat.tariffPrice, chat.tariffPeriod].filter(Boolean).join(' · ');
  return [
    `# ${projectName}`,
    '',
    '## Бриф',
    '',
    line('Клиент', chat.title),
    line('Канал', chat.kind === 'whatsapp' ? 'WhatsApp' : 'Telegram'),
    line('Telegram', chat.username ? `@${chat.username}` : ''),
    line('Папки CRM', folderTitles.join(', ')),
    line('Тариф', tariff),
    line('MCP', chat.mcp),
    line('Цель', ''),
    line('Что должен делать агент', ''),
    ...(chat.note?.trim() ? ['', '## Заметка из CRM', '', chat.note.trim()] : []),
    '',
  ].join('\n');
}
