import type { BotInfo, ChatDetails, FileProgress, Message, MessagePage } from './types';
import type { WhatsAppMessage } from './whatsapp';

/** WhatsApp chats are numbered at 5e15 and up by the bridge; no Telegram chat ever reaches that far. */
const FLOOR = 5_000_000_000_000_000;

export function isWhatsAppChat(chatID?: string): boolean {
  return Boolean(chatID) && /^\d{16}$/.test(chatID as string) && Number(chatID) >= FLOOR && Number(chatID) < FLOOR * 2;
}

/** A WhatsApp attachment has no Telegram file id; its «file id» says where to fetch it from. */
export const whatsappFileID = (chatID: string, messageID: string) => `wa:${chatID}:${messageID}`;

export function whatsappMediaURL(fileID: string): string | undefined {
  const match = /^wa:(\d{16}):(\d+)$/.exec(fileID);
  return match ? `/api/whatsapp/chats/${match[1]}/media/${match[2]}` : undefined;
}

/** A bridge message in the shape the Telegram timeline draws. */
export function toMessage(message: WhatsAppMessage): Message {
  const media = message.media;
  const isImage = media?.kind === 'image' || media?.kind === 'sticker';
  return {
    id: message.id,
    chatID: message.chatID,
    text: message.text,
    date: new Date(message.ts).toISOString(),
    isOutgoing: message.fromMe,
    // WhatsApp's own «pending» only means the server has not acknowledged yet; the bubble is not a spinner.
    sendingState: message.status === 'error' ? 'failed:Не отправлено' : 'sent',
    senderID: message.sender,
    senderName: message.fromMe ? undefined : message.senderName,
    reactions: [],
    media: media ? {
      kind: media.kind === 'image' || media.kind === 'sticker' ? 'photo' : media.kind === 'audio' ? 'document' : media.kind,
      fileID: whatsappFileID(message.chatID, message.id),
      fullFileID: isImage ? whatsappFileID(message.chatID, message.id) : undefined,
      name: media.name || (media.kind === 'audio' ? 'audio' : undefined),
      mimeType: media.mime || undefined,
      width: media.width, height: media.height, duration: media.seconds || undefined, size: media.size || undefined,
    } : undefined,
  } as Message;
}

export function toPage(chatID: string, messages: WhatsAppMessage[], hasMore: boolean): MessagePage {
  const mapped = messages.map(toMessage);
  return { chatID, messages: mapped, hasOlder: hasMore, hasNewer: false, oldestID: mapped[0]?.id, newestID: mapped[mapped.length - 1]?.id };
}

const NOT_A_BOT: BotInfo = { isBot: false, commands: [], hasMainWebApp: false };
const READY: Omit<FileProgress, 'fileID'> = { size: 0, downloadedSize: 0, isDownloading: false, isDownloaded: true, canBeDownloaded: true };

async function bridge<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/whatsapp${path}`, { ...init, headers: init?.body ? { 'content-type': 'application/json' } : undefined, cache: 'no-store' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: string }).error ?? `Ошибка ${response.status}`);
  return body as T;
}

const unsupported = (what: string) => () => Promise.reject(new Error(`${what} в WhatsApp пока недоступно.`));

/** The calls a WhatsApp chat answers itself; everything else goes to the Telegram server as before. */
const overrides: Record<string, (...args: never[]) => unknown> = {
  openChat: async (chatID: string) => {
    const page = await bridge<{ messages: WhatsAppMessage[]; hasMore: boolean }>(`/chats/${chatID}/messages?limit=60`);
    void bridge(`/chats/${chatID}/read`, { method: 'POST' }).catch(() => undefined);
    return toPage(chatID, page.messages, page.hasMore);
  },
  closeChat: async () => ({ status: 'ok' }),
  history: async (chatID: string, cursor: string, direction: 'older' | 'newer') => {
    if (direction === 'newer') return { chatID, messages: [], hasOlder: false, hasNewer: false } satisfies MessagePage;
    const page = await bridge<{ messages: WhatsAppMessage[]; hasMore: boolean }>(`/chats/${chatID}/messages?limit=60&before=${encodeURIComponent(cursor)}`);
    return toPage(chatID, page.messages, page.hasMore);
  },
  sendMessage: async (chatID: string, text: string) => toMessage(await bridge<WhatsAppMessage>(`/chats/${chatID}/messages`, { method: 'POST', body: JSON.stringify({ text }) })),
  details: async (chatID: string): Promise<ChatDetails> => ({ chatID, isVerified: false, canSendMessages: true, canReactToMessages: false, availableReactions: [] }),
  participants: async () => [],
  scheduledMessages: async () => [],
  readMentions: async () => ({ status: 'ok' }),
  setDraft: async () => ({ status: 'ok' }),
  pinnedMessages: async () => ({ messages: [] }),
  sharedMessages: async (chatID: string, kind: string, cursor?: string) => {
    const page = await bridge<{ messages: WhatsAppMessage[]; nextCursor?: string; total: number }>(`/chats/${chatID}/shared?kind=${kind}&limit=30${cursor ? `&from=${encodeURIComponent(cursor)}` : ''}`);
    return { messages: page.messages.map(toMessage), nextCursor: page.nextCursor, total: page.total };
  },
  sharedCounts: async (chatID: string) => bridge(`/chats/${chatID}/shared/counts`),
  commonGroups: async () => ({ groups: [] }),
  botInfo: async () => NOT_A_BOT,
  availableReactions: async () => [],
  messageActions: unsupported('Меню сообщения'),
  messageContext: unsupported('Переход к сообщению'),
  editMessage: unsupported('Редактирование'),
  deleteMessage: unsupported('Удаление'),
  deleteMessages: unsupported('Удаление'),
  forwardMessages: unsupported('Пересылка'),
  reaction: unsupported('Реакции'),
  pinMessage: unsupported('Закрепление'),
  startExport: unsupported('Экспорт истории'),
  sendMedia: unsupported('Отправка файлов'),
  sendAlbum: unsupported('Отправка файлов'),
};

/**
 * Wraps the Telegram `api` in place: a call about a WhatsApp chat goes to the WhatsApp bridge (or
 * gets a neutral answer), every other call is untouched. CRM calls (status, folders, tasks,
 * accesses, links, notes) are not overridden: they work on WhatsApp chats as on any client.
 */
export function withWhatsApp<T extends object>(base: T): T {
  const target = base as Record<string, unknown>;
  for (const [name, override] of Object.entries(overrides)) {
    const original = target[name];
    if (typeof original !== 'function') continue;
    target[name] = (chatID: string, ...rest: unknown[]) => (
      isWhatsAppChat(chatID)
        ? (override as (...a: unknown[]) => unknown)(chatID, ...rest)
        : (original as (...a: unknown[]) => unknown).call(target, chatID, ...rest)
    );
  }
  for (const name of ['mediaURL', 'fileStatus', 'startDownload', 'cancelDownload']) {
    const original = target[name];
    if (typeof original !== 'function') continue;
    target[name] = (fileID: string, ...rest: unknown[]) => {
      if (!fileID.startsWith('wa:')) return (original as (...a: unknown[]) => unknown).call(target, fileID, ...rest);
      if (name === 'mediaURL') return whatsappMediaURL(fileID) ?? '';
      return Promise.resolve({ fileID, ...READY });
    };
  }
  return base;
}
