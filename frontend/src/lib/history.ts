import type { Message, MessagePage } from './types';

const MAX_WINDOW = 500;

function messageOrder(left: Message, right: Message): number {
  const byDate = timestamp(left.date) - timestamp(right.date);
  if (byDate !== 0) return byDate;
  // Telegram's temporary outgoing ids are negative. At equal second
  // timestamps they otherwise sort before existing messages, hiding the new
  // bubble above the visible end of the conversation.
  const leftPending = left.isOutgoing && left.sendingState === 'sending';
  const rightPending = right.isOutgoing && right.sendingState === 'sending';
  if (leftPending !== rightPending) return leftPending ? 1 : -1;
  return compareIDs(left.id, right.id);
}

function timestamp(value: string | number): number {
  const date = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isNaN(date.valueOf()) ? 0 : date.valueOf();
}

function compareIDs(left: string, right: string): number {
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  return Number.isFinite(leftNumber) && Number.isFinite(rightNumber) ? leftNumber - rightNumber : left.localeCompare(right);
}

export function mergeMessagePage(current: MessagePage | undefined, incoming: MessagePage, direction: 'replace' | 'older' | 'newer'): MessagePage {
  if (!current || direction === 'replace') return { ...incoming, messages: uniqueSorted(incoming.messages).slice(-MAX_WINDOW) };

  const messages = uniqueSorted([...current.messages, ...incoming.messages]);
  const trimmedNewer = direction === 'older' && messages.length > MAX_WINDOW;
  const trimmedOlder = direction === 'newer' && messages.length > MAX_WINDOW;
  const bounded = direction === 'older' ? messages.slice(0, MAX_WINDOW) : messages.slice(-MAX_WINDOW);
  return {
    chatID: current.chatID,
    messages: bounded,
    hasOlder: direction === 'older' ? incoming.hasOlder : current.hasOlder || incoming.hasOlder || trimmedOlder,
    hasNewer: direction === 'newer' ? incoming.hasNewer : current.hasNewer || incoming.hasNewer || trimmedNewer,
    oldestID: bounded.find((message) => Number(message.id) > 0)?.id,
    newestID: [...bounded].reverse().find((message) => Number(message.id) > 0)?.id,
  };
}

export function upsertLiveMessage(page: MessagePage | undefined, message: Message): MessagePage {
  const current = page ?? { chatID: message.chatID, messages: [], hasOlder: true, hasNewer: false };
  const isBeyondLoadedWindow = current.hasNewer
    && current.newestID !== undefined
    && Number(message.id) > Number(current.newestID);
  if (isBeyondLoadedWindow && !message.isOutgoing) return current;
  const byID = new Map(current.messages.map((item) => [item.id, item]));
  byID.set(message.id, message);
  const all = [...byID.values()].sort(messageOrder);
  const droppedOldest = all.length > MAX_WINDOW;
  const messages = all.slice(-MAX_WINDOW);
  return {
    ...current,
    messages,
    hasOlder: current.hasOlder || droppedOldest,
    oldestID: messages.find((item) => Number(item.id) > 0)?.id,
    // A sent message can sit beyond this window while `hasNewer` is true.
    // Keep the pagination cursor at the loaded boundary until that gap is fetched.
    newestID: isBeyondLoadedWindow
      ? current.newestID
      : [...messages].reverse().find((item) => Number(item.id) > 0)?.id,
  };
}

export function isLateTemporaryMessage(
  message: Message,
  eventType: string,
  finalizedIDs: ReadonlySet<string> | undefined,
): boolean {
  return eventType === 'message.created'
    && message.isOutgoing
    && message.sendingState === 'sending'
    && (finalizedIDs?.has(message.id) ?? false);
}

/** Replaces transient identities before upserting one canonical live message. */
export function reconcileLiveMessage(page: MessagePage | undefined, message: Message, replacedIDs: Iterable<string> = []): MessagePage {
  const ids = new Set([...replacedIDs].filter((id) => id !== message.id));
  return upsertLiveMessage(removeMessages(page, ids), message);
}

/** Keeps a rejected local send visible so it can be retried in place. */
export function markMessageFailed(page: MessagePage | undefined, messageID: string, reason: string): MessagePage | undefined {
  const message = page?.messages.find((item) => item.id === messageID);
  if (!page || !message) return page;
  return reconcileLiveMessage(page, {
    ...message,
    sendingState: `failed:${reason}`,
    isOptimistic: true,
  });
}

export function removeMessages(page: MessagePage | undefined, ids: Set<string>): MessagePage | undefined {
  if (!page || ids.size === 0) return page;
  const messages = page.messages.filter((message) => !ids.has(message.id));
  if (messages.length === page.messages.length) return page;
  return {
    ...page,
    messages,
    oldestID: messages.find((item) => Number(item.id) > 0)?.id,
    newestID: [...messages].reverse().find((item) => Number(item.id) > 0)?.id,
  };
}

function uniqueSorted(messages: Message[]): Message[] {
  const byID = new Map<string, Message>();
  for (const message of messages) byID.set(message.id, message);
  return [...byID.values()].sort(messageOrder);
}
