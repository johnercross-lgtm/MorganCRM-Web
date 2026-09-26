import { describe, expect, it } from 'vitest';
import { mergeMessagePage, upsertLiveMessage } from '@/lib/history';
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
