import type {
  Chat, ColorToken, CRMCatalog, CRMFolder, CRMStatus, CRMTask, CRMVocabulary, DateValue, Message,
} from './types';

/** One row of the folder tree, already flattened for rendering. */
export type FolderNode = {
  folder: CRMFolder;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
};

export const EMPTY_CATALOG: CRMCatalog = {
  folders: [], statuses: [], tags: [], labels: [],
  lanes: { working: 0, unread: 0, waiting: 0, archived: 0, unsorted: 0, excluded: 0, focusPinned: 0 },
};

/**
 * Every folder — root or nested — as its own row, in tree order.
 *
 * A collapsed folder keeps its whole subtree out of the list, so nothing below
 * it is built or laid out. A tree that somehow refers to itself cannot spin
 * this: each folder is emitted at most once.
 */
export function folderTree(folders: CRMFolder[], collapsed: ReadonlySet<string>): FolderNode[] {
  const byParent = new Map<string, CRMFolder[]>();
  for (const folder of folders) {
    const key = folder.parentID ?? '';
    const siblings = byParent.get(key);
    if (siblings) siblings.push(folder); else byParent.set(key, [folder]);
  }
  for (const siblings of byParent.values()) {
    siblings.sort((left, right) => (left.sortOrder - right.sortOrder) || left.title.localeCompare(right.title, 'ru'));
  }

  const rows: FolderNode[] = [];
  const visited = new Set<string>();
  const walk = (parentKey: string, depth: number) => {
    for (const folder of byParent.get(parentKey) ?? []) {
      if (visited.has(folder.id)) continue;
      visited.add(folder.id);
      const hasChildren = (byParent.get(folder.id) ?? []).length > 0;
      const isExpanded = !collapsed.has(folder.id);
      rows.push({ folder, depth, hasChildren, isExpanded });
      if (hasChildren && isExpanded) walk(folder.id, depth + 1);
    }
  };
  walk('', 0);
  return rows;
}

/** The folders a chat is filed in, primary first, unknown ids dropped. */
export function chatFolders(chat: Chat, folders: CRMFolder[]): CRMFolder[] {
  const byID = new Map(folders.map((folder) => [folder.id, folder]));
  const ids = [chat.projectID, ...chat.additionalProjectIDs].filter(Boolean) as string[];
  const seen = new Set<string>();
  return ids.filter((id) => !seen.has(id) && seen.add(id)).map((id) => byID.get(id)).filter(Boolean) as CRMFolder[];
}

export function lookup<T extends { id: string }>(entries: T[], ids: string[]): T[] {
  const byID = new Map(entries.map((entry) => [entry.id, entry]));
  return ids.map((id) => byID.get(id)).filter(Boolean) as T[];
}

/** A single presentation rule for vocabulary imported with legacy hashes. */
export function vocabularyTitle(value: string): string {
  return value.trim().replace(/^#+\s*/, '');
}

export function statusOf(chat: Chat, statuses: CRMStatus[]): CRMStatus | undefined {
  return statuses.find((status) => status.id === chat.statusID);
}

/**
 * The statuses offered for a chat: the shortlist of the folders it is filed
 * in, or the whole visible catalogue when none of them has one.
 */
export function statusChoices(chat: Chat, catalog: CRMCatalog): CRMStatus[] {
  const visible = catalog.statuses.filter((status) => !status.isHidden || status.id === chat.statusID);
  const filed = new Set([chat.projectID, ...chat.additionalProjectIDs].filter(Boolean) as string[]);
  const wanted = new Set(catalog.folders.filter((folder) => filed.has(folder.id)).flatMap((folder) => folder.statusIDs));
  if (wanted.size === 0) return visible;
  return visible.filter((status) => wanted.has(status.id) || status.id === chat.statusID);
}

export const PRIORITY_TITLES: Record<string, string> = {
  none: 'Нет', low: 'Низкий', normal: 'Обычный', high: 'Высокий', critical: 'Критический',
};

export const VISIBILITY_TITLES: Record<string, string> = {
  undecided: 'Не разобран', included: 'В MorganCRM', excluded: 'Исключён',
};

export const CHAT_KIND_TITLES: Record<string, string> = {
  privateChat: 'Личный чат', bot: 'Бот', basicGroup: 'Группа', supergroup: 'Супергруппа',
  channel: 'Канал', service: 'Служебный', unknown: 'Telegram', whatsapp: 'WhatsApp',
};

export const COLOR_TOKENS: ColorToken[] = [
  'gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink',
];

/** Telegram's own presence wording. Nothing is said that Telegram hides. */
export function presenceText(
  presence: string | undefined,
  lastSeenAt: DateValue | undefined,
  memberCount?: number,
  onlineMemberCount?: number,
): string | undefined {
  if (typeof memberCount === 'number' && memberCount > 0) {
    const members = `${memberCount} ${plural(memberCount, 'участник', 'участника', 'участников')}`;
    return onlineMemberCount ? `${members}, ${onlineMemberCount} в сети` : members;
  }
  switch (presence) {
    case 'online': return 'в сети';
    case 'recently': return 'был(а) недавно';
    case 'lastWeek': return 'был(а) на этой неделе';
    case 'lastMonth': return 'был(а) в этом месяце';
    case 'lastSeen': return lastSeenAt ? `был(а) ${formatDateTime(lastSeenAt)}` : undefined;
    default: return undefined;
  }
}

export function plural(count: number, one: string, few: string, many: string): string {
  const mod100 = count % 100;
  if (mod100 >= 11 && mod100 <= 14) return many;
  const mod10 = count % 10;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export function toDate(value?: DateValue): Date | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const date = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isNaN(date.valueOf()) ? undefined : date;
}

export function formatTime(value?: DateValue): string {
  const date = toDate(value);
  return date ? date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
}

export function formatDateTime(value?: DateValue): string {
  const date = toDate(value);
  if (!date) return '';
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) + ', ' + formatTime(value);
}

export function formatListTime(value?: DateValue): string {
  const date = toDate(value);
  if (!date) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return formatTime(value);
  if (date.getFullYear() === now.getFullYear()) return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

export function formatDueDate(value?: DateValue): string {
  const date = toDate(value);
  if (!date) return 'Без срока';
  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()).valueOf() - startOfToday.valueOf()) / 86_400_000);
  if (days === 0) return 'Сегодня';
  if (days === 1) return 'Завтра';
  if (days === -1) return 'Вчера';
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

export function isOverdue(value?: DateValue): boolean {
  const date = toDate(value);
  if (!date) return false;
  const today = new Date();
  return date.valueOf() < new Date(today.getFullYear(), today.getMonth(), today.getDate()).valueOf();
}

/** The value for an `<input type="date">`, in the viewer's own timezone. */
export function dateInputValue(value?: DateValue): string {
  const date = toDate(value);
  if (!date) return '';
  const local = new Date(date.valueOf() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

/**
 * A date the Swift backend can decode. Hummingbird uses Foundation's
 * `.iso8601` strategy: it rejects Unix numbers, and older Foundation
 * versions also reject fractional seconds, so those are dropped.
 */
export function toBackendDate(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** `YYYY-MM-DD` (+ optional `HH:MM`) from date/time inputs → backend date. */
export function deadlineFromInputs(day: string, time = ''): { dueDate: string; hasExplicitTime: boolean } | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const explicit = /^\d{2}:\d{2}$/.test(time);
  // A date-only deadline sits at local noon, so it never slips a day across time zones.
  const date = new Date(`${day}T${explicit ? time : '12:00'}:00`);
  if (Number.isNaN(date.valueOf())) return undefined;
  return { dueDate: toBackendDate(date), hasExplicitTime: explicit };
}

export function timeInputValue(value?: DateValue): string {
  const date = toDate(value);
  if (!date) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Local `YYYY-MM-DD` key of a date, for grouping by calendar day. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** A task with a time is late once that minute passes; a date-only one after its day. */
export function isTaskOverdue(task: Pick<CRMTask, 'dueDate' | 'hasExplicitTime' | 'isCompleted'>, now = new Date()): boolean {
  if (task.isCompleted) return false;
  const date = toDate(task.dueDate);
  if (!date) return false;
  if (task.hasExplicitTime) return date.valueOf() < now.valueOf();
  return date.valueOf() < new Date(now.getFullYear(), now.getMonth(), now.getDate()).valueOf();
}

export function formatTaskDue(task: Pick<CRMTask, 'dueDate' | 'hasExplicitTime'>): string {
  const label = formatDueDate(task.dueDate);
  return task.dueDate && task.hasExplicitTime ? `${label}, ${formatTime(task.dueDate)}` : label;
}

export function dateInputToSeconds(value: string): number | undefined {
  if (!value) return undefined;
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.valueOf()) ? undefined : Math.round(date.valueOf() / 1000);
}

export function initials(title: string): string {
  const clean = title.trim();
  return clean ? clean.slice(0, 1).toLocaleUpperCase('ru-RU') : '•';
}

/** Stable per-chat avatar tint, so a conversation keeps the same colour. */
export function avatarTone(id: string): number {
  let total = 0;
  for (const character of id) total = (total + character.charCodeAt(0)) % 5;
  return total + 1;
}

/**
 * A bubble that exists only until the server answers.
 *
 * It carries no Telegram identifier on purpose: the cursors that drive
 * pagination only ever read numeric ids, so a pending message can never become
 * one end of the loaded window.
 */
export function optimisticMessage(chatID: string, text: string, replyToMessageID?: string): Message {
  return {
    id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    chatID,
    text,
    date: Math.floor(Date.now() / 1000),
    isOutgoing: true,
    sendingState: 'sending',
    replyToMessageID,
    reactions: [],
    isOptimistic: true,
  };
}

export function isPendingID(id: string): boolean {
  return id.startsWith('pending-');
}

/** What a chat row shows when there is no message text: a file, or nothing. */
export function previewText(chat: Chat): string {
  const draft = chat.draftText
    ?.replace(/\s+/g, ' ')
    .trim();

  if (draft) return `Черновик: ${draft}`;
  if (chat.preview) return chat.preview;
  if (chat.username) return `@${chat.username}`;
  return 'Нет сообщений';
}

export function messagePreview(message: Message): string {
  if (message.serviceText) return message.serviceText;
  if (message.text) return message.text;
  return message.media?.name ?? 'Вложение';
}

export function sortChats(chats: Chat[]): Chat[] {
  return [...chats].sort((left, right) => {
    if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
    const leftDate = toDate(left.lastMessageAt)?.valueOf() ?? 0;
    const rightDate = toDate(right.lastMessageAt)?.valueOf() ?? 0;
    if (leftDate !== rightDate) return rightDate - leftDate;
    return left.title.localeCompare(right.title, 'ru');
  });
}

export function upsertChat(chats: Chat[], chat: Chat): Chat[] {
  const exists = chats.some((item) => item.id === chat.id);
  return sortChats(exists ? chats.map((item) => (item.id === chat.id ? { ...item, ...chat } : item)) : [...chats, chat]);
}

export type VocabularyKind = 'tags' | 'labels';

export function vocabularyOf(catalog: CRMCatalog, kind: VocabularyKind): CRMVocabulary[] {
  return kind === 'tags' ? catalog.tags : catalog.labels;
}
