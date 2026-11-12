import { toDate } from './crm';
import type { Chat, CRMCatalog, CRMFolder, CRMStatus, CRMVocabulary } from './types';

/** The working set: filed-in, not archived — what "all chats" means. */
export function isWorking(chat: Chat): boolean {
  return chat.visibility === 'included' && !chat.isArchived;
}

export type Attention = { chat: Chat; mention: boolean };

/**
 * Chats that want an answer: an unread @-mention first, then plain unread,
 * newest first inside each group.
 */
export function attentionList(chats: Chat[], mentionChatIDs: ReadonlySet<string>, limit = 6): Attention[] {
  const time = (chat: Chat) => toDate(chat.lastMessageAt)?.valueOf() ?? 0;
  return chats
    .filter((chat) => isWorking(chat) && (chat.unreadCount > 0 || mentionChatIDs.has(chat.id)))
    .map((chat) => ({ chat, mention: mentionChatIDs.has(chat.id) }))
    .sort((left, right) => Number(right.mention) - Number(left.mention) || time(right.chat) - time(left.chat))
    .slice(0, limit);
}

/** Working chats with no folder — the queue to be sorted out. Newest first. */
export function unfiledQueue(chats: Chat[], limit = 6): { total: number; items: Chat[] } {
  const time = (chat: Chat) => toDate(chat.lastMessageAt)?.valueOf() ?? 0;
  const pool = chats.filter((chat) => isWorking(chat) && !chat.projectID);
  return { total: pool.length, items: [...pool].sort((left, right) => time(right) - time(left)).slice(0, limit) };
}

export type Day = { key: string; label: string; count: number; today: boolean };

/** Chats that had their latest message on each of the last `days` days, oldest first. */
export function activityByDay(chats: Chat[], now: Date, days = 14): Day[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  const result: Day[] = [];
  const index = new Map<string, Day>();
  for (let offset = 0; offset < days; offset += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    const day = { key, label: date.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' }), count: 0, today: offset === days - 1 };
    result.push(day);
    index.set(key, day);
  }
  for (const chat of chats) {
    const date = toDate(chat.lastMessageAt);
    if (!date) continue;
    const day = index.get(`${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`);
    if (day) day.count += 1;
  }
  return result;
}

export type Slice<T> = { entry: T; count: number; share: number };

/** Statuses that hold chats, biggest first, with their share of all of them. */
export function statusBreakdown(catalog: CRMCatalog): Slice<CRMStatus>[] {
  const rows = catalog.statuses.filter((status) => status.chatCount > 0);
  const total = rows.reduce((sum, status) => sum + status.chatCount, 0);
  return rows
    .map((entry) => ({ entry, count: entry.chatCount, share: total ? entry.chatCount / total : 0 }))
    .sort((left, right) => right.count - left.count);
}

/** Folders that hold chats, biggest first; the share is relative to the biggest one. */
export function folderBreakdown(catalog: CRMCatalog, limit = 8): Slice<CRMFolder>[] {
  const rows = catalog.folders.filter((folder) => folder.chatCount > 0);
  const peak = rows.reduce((max, folder) => Math.max(max, folder.chatCount), 0);
  return rows
    .map((entry) => ({ entry, count: entry.chatCount, share: peak ? entry.chatCount / peak : 0 }))
    .sort((left, right) => right.count - left.count || right.entry.unreadCount - left.entry.unreadCount)
    .slice(0, limit);
}

/** Tags or labels in use, most used first. */
export function vocabularyBreakdown(entries: CRMVocabulary[], limit = 12): CRMVocabulary[] {
  return entries.filter((entry) => entry.chatCount > 0).sort((left, right) => right.chatCount - left.chatCount).slice(0, limit);
}

export type MessageTab = 'all' | 'unread' | 'mentions' | 'waiting' | 'archive';
export const MESSAGE_TABS: { id: MessageTab; title: string; hint: string }[] = [
  { id: 'all', title: 'Все', hint: 'Все рабочие диалоги' },
  { id: 'unread', title: 'Новые', hint: 'Непрочитанные' },
  { id: 'mentions', title: '@', hint: 'Вас упомянули' },
  { id: 'waiting', title: 'Ждут', hint: 'Ждут ответа' },
  { id: 'archive', title: 'Архив', hint: 'Архив' },
];

export function isMessageLane(lane: string): lane is MessageTab {
  return MESSAGE_TABS.some((tab) => tab.id === lane);
}

/** How many chats each Messages tab holds, from what the app already knows. */
export function tabCounts(chats: Chat[], catalog: CRMCatalog, mentionChatIDs: ReadonlySet<string>): Record<MessageTab, number> {
  const working = chats.filter(isWorking);
  return {
    all: catalog.lanes.working,
    unread: working.filter((chat) => chat.unreadCount > 0).length,
    mentions: working.filter((chat) => mentionChatIDs.has(chat.id)).length,
    waiting: catalog.lanes.waiting,
    archive: catalog.lanes.archived,
  };
}

/** The most recently active working chats — what to show when nothing is waiting. */
export function recentList(chats: Chat[], limit = 5): Chat[] {
  const time = (chat: Chat) => toDate(chat.lastMessageAt)?.valueOf() ?? 0;
  return chats.filter(isWorking).sort((left, right) => time(right) - time(left)).slice(0, limit);
}
