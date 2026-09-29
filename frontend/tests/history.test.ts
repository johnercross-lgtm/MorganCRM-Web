import { describe, expect, it } from 'vitest';
import { isLateTemporaryMessage, markMessageFailed, mergeMessagePage, reconcileLiveMessage, upsertLiveMessage } from '@/lib/history';
import type { Message, MessagePage } from '@/lib/types';

function message(id: string, second: number, text = id): Message {
  return { id, chatID: 'chat-1', text, date: 1_800_000_000 + second, isOutgoing: false, sendingState: 'sent', reactions: [] };
}

function page(messages: Message[], hasOlder = true, hasNewer = false): MessagePage {
  return { chatID: 'chat-1', messages, hasOlder, hasNewer, oldestID: messages[0]?.id, newestID: messages.at(-1)?.id };
}

describe('chat history window', () => {
  it('keeps a complete initial page of one hundred mixed messages', () => {
    const messages = Array.from({ length: 100 }, (_, index) => ({
      ...message(String(index + 1), index),
      text: index % 4 === 1 ? '' : `text-${index}`,
      media: index % 4 === 1 ? { kind: index % 8 === 1 ? 'photo' : 'document' } : undefined,
    }));
    const result = mergeMessagePage(undefined, page(messages), 'replace');

    expect(result.messages).toHaveLength(100);
    expect(result.messages.filter((item) => item.text.length > 0)).toHaveLength(75);
    expect(result.messages.filter((item) => item.media)).toHaveLength(25);
  });

  it('merges overlapping pages by message identity and keeps chronological order', () => {
    const initial = page([message('204', 4), message('209', 9)]);
    const older = page([message('199', -1), message('204', 4, 'updated'), message('190', -10)]);
    const result = mergeMessagePage(initial, older, 'older');

    expect(result.messages.map((item) => item.id)).toEqual(['190', '199', '204', '209']);
    expect(result.messages.find((item) => item.id === '204')?.text).toBe('updated');
    expect(result.oldestID).toBe('190');
  });

  it('upserts a live change without treating non-adjacent Telegram IDs as missing history', () => {
    const current = page([message('13', 0), message('1007', 3)]);
    const result = upsertLiveMessage(current, message('9012', 7));

    expect(result.messages.map((item) => item.id)).toEqual(['13', '1007', '9012']);
    expect(result.hasOlder).toBe(true);
  });

  it('keeps the loaded initial history when a live message arrives', () => {
    const initial = page(Array.from({ length: 100 }, (_, index) => message(String(index + 1), index)));
    const result = upsertLiveMessage(initial, message('1001', 101));

    expect(result.messages).toHaveLength(101);
    expect(result.messages[0]?.id).toBe('1');
    expect(result.messages.at(-1)?.id).toBe('1001');
  });

  it('inserts an optimistic outgoing bubble immediately without replacing loaded history', () => {
    const current = page(Array.from({ length: 100 }, (_, index) => message(String(index + 1), index)));
    const draft = { ...message('pending-send', 101), isOutgoing: true, sendingState: 'sending', isOptimistic: true };
    const result = upsertLiveMessage(current, draft);

    expect(result.messages).toHaveLength(101);
    expect(result.messages.at(-1)).toMatchObject({ id: 'pending-send', sendingState: 'sending' });
  });

  it('confirms the same message ID without creating a second bubble', () => {
    const sending = { ...message('telegram-temp', 101), isOutgoing: true, sendingState: 'sending', isOptimistic: true };
    const current = page([message('1', 0), sending]);
    const sent = { ...sending, sendingState: 'sent', isOptimistic: false };
    const result = reconcileLiveMessage(current, sent);

    expect(result.messages).toHaveLength(2);
    expect(result.messages.filter((item) => item.id === 'telegram-temp')).toHaveLength(1);
    expect(result.messages.at(-1)?.sendingState).toBe('sent');
  });

  it('reconciles a temporary ID to a final ID without changing the bubble count', () => {
    const temporary = { ...message('temp-A', 101), isOutgoing: true, sendingState: 'sending' };
    const current = page([message('1', 0), temporary]);
    const final = { ...message('final-B', 101), isOutgoing: true, sendingState: 'sent' };
    const result = reconcileLiveMessage(current, final, [temporary.id]);

    expect(result.messages).toHaveLength(2);
    expect(result.messages.some((item) => item.id === 'temp-A')).toBe(false);
    expect(result.messages.filter((item) => item.id === 'final-B')).toHaveLength(1);
  });

  it('upserts an own outgoing WebSocket update into the active history', () => {
    const current = page(Array.from({ length: 100 }, (_, index) => message(String(index + 1), index)));
    const outgoing = { ...message('ws-outgoing', 101), isOutgoing: true };
    const result = reconcileLiveMessage(current, outgoing);

    expect(result.messages).toHaveLength(101);
    expect(result.messages.filter((item) => item.id === 'ws-outgoing')).toHaveLength(1);
    expect(result.messages.at(-1)?.isOutgoing).toBe(true);
  });

  it('preserves an optimistic outgoing bubble when a stale history page completes', () => {
    const olderMessages = Array.from({ length: 100 }, (_, index) => message(String(index + 1), index));
    const optimistic = { ...message('pending-send', 101), isOutgoing: true, sendingState: 'sending', isOptimistic: true };
    const current = page([...olderMessages, optimistic]);
    const staleResponse = page(olderMessages.slice(0, 25));
    const result = mergeMessagePage(current, staleResponse, 'older');

    expect(result.messages).toHaveLength(101);
    expect(result.messages.some((item) => item.id === 'pending-send' && item.sendingState === 'sending')).toBe(true);
  });

  it('keeps a failed outgoing bubble visible and lets retry reuse its identity', () => {
    const sending = { ...message('pending-send', 101), isOutgoing: true, sendingState: 'sending', isOptimistic: true };
    const failed = markMessageFailed(page([sending]), sending.id, 'Нет сети');
    const retried = upsertLiveMessage(failed, { ...sending, sendingState: 'sending' });

    expect(failed?.messages).toHaveLength(1);
    expect(failed?.messages[0]).toMatchObject({ id: 'pending-send', sendingState: 'failed:Нет сети', isOptimistic: true });
    expect(retried.messages).toHaveLength(1);
    expect(retried.messages[0]).toMatchObject({ id: 'pending-send', sendingState: 'sending' });
  });

  it('matches realtime reconciliation with the canonical message returned by history', () => {
    const existing = [message('1', 0), message('2', 1)];
    const temporary = { ...message('-3', 2), isOutgoing: true, sendingState: 'sending' };
    const canonical = { ...message('3', 2), isOutgoing: true, sendingState: 'sent' };
    const realtime = reconcileLiveMessage(page([...existing, temporary]), canonical, [temporary.id]);
    const afterReload = mergeMessagePage(undefined, page([...existing, canonical]), 'replace');

    expect(realtime.messages).toEqual(afterReload.messages);
    expect(realtime.newestID).toBe(afterReload.newestID);
  });

  it('does not append newer live updates to a window that has been bounded away from the newest edge', () => {
    const current = page([message('100', 0), message('112', 2)], true, true);
    const result = upsertLiveMessage(current, message('150', 8));
    expect(result).toBe(current);
  });

  it('merges a newer page and advances its continuation flag', () => {
    const current = page([message('201', 1), message('202', 2)], true, true);
    const newer = page([message('202', 2), message('207', 7)], false, false);
    const result = mergeMessagePage(current, newer, 'newer');

    expect(result.messages.map((item) => item.id)).toEqual(['201', '202', '207']);
    expect(result.hasOlder).toBe(true);
    expect(result.hasNewer).toBe(false);
    expect(result.newestID).toBe('207');
  });
});

describe('late Telegram send events', () => {
  it('ignores an old temporary ID after successful sending', () => {
    const temp = { ...message('-321', 2), isOutgoing: true, sendingState: 'sending' };
    const sent = { ...message('789', 2), isOutgoing: true, sendingState: 'sent' };
    const finalized = new Set([temp.id]);

    let current = reconcileLiveMessage(page([temp]), sent, [temp.id]);
    if (!isLateTemporaryMessage(temp, 'message.created', finalized)) {
      current = upsertLiveMessage(current, temp);
    }

    expect(current.messages.map(item => item.id)).toEqual(['789']);
  });

  it('allows a different pending message with identical text', () => {
    const other = { ...message('-322', 2), isOutgoing: true, sendingState: 'sending' };
    expect(isLateTemporaryMessage(other, 'message.created', new Set(['-321']))).toBe(false);
  });
});
