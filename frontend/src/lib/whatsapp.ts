export type WhatsAppStatus = {
  phase: 'idle' | 'connecting' | 'qr' | 'open';
  qr?: string;
  me?: { id?: string; name?: string };
  error?: string;
};

export type WhatsAppChat = { id: string; name: string; isGroup: boolean; lastAt: number; preview: string; unread: number };

export type WhatsAppMessage = {
  id: string; chatID: string; fromMe: boolean; sender?: string; senderName?: string;
  kind: string; text: string; ts: number; status: 'pending' | 'sent' | 'delivered' | 'read' | 'received' | 'error';
  media?: { kind: string; mime: string; name: string; size: number; seconds: number; width?: number; height?: number };
};

/** Two lists of messages as one, oldest first, one copy of each. */
export function mergeMessages(base: WhatsAppMessage[], incoming: WhatsAppMessage[]): WhatsAppMessage[] {
  const byKey = new Map<string, WhatsAppMessage>();
  for (const message of [...base, ...incoming]) byKey.set(`${message.chatID}:${message.id}`, message);
  return [...byKey.values()].sort((a, b) => a.ts - b.ts);
}

/** The chat list with one chat replaced or added, newest first. */
export function upsertChat(chats: WhatsAppChat[], chat: WhatsAppChat): WhatsAppChat[] {
  return [chat, ...chats.filter((item) => item.id !== chat.id)].sort((a, b) => b.lastAt - a.lastAt);
}

export function shortTime(ts: number): string {
  return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts));
}

/** «Сегодня», «Вчера», or the date; with `compact` a time for today, for the chat list. */
export function dayTitle(ts: number, compact = false, now = new Date()): string {
  const date = new Date(ts);
  const startOf = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(date)) / 86_400_000);
  if (days === 0) return compact ? shortTime(ts) : 'Сегодня';
  if (days === 1) return 'Вчера';
  return new Intl.DateTimeFormat('ru-RU', compact ? { day: '2-digit', month: '2-digit' } : { day: 'numeric', month: 'long', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' }).format(date);
}
