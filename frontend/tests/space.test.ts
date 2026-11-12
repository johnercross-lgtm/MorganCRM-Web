import { describe, expect, it } from 'vitest';
import { activityByDay, attentionList, folderBreakdown, statusBreakdown, tabCounts, unfiledQueue } from '@/lib/space';
import { makeChat } from './factories';
import { EMPTY_CATALOG } from '@/lib/crm';
import type { Chat } from '@/lib/types';

const now = new Date(2026, 10, 9, 12, 0);
const at = (days: number) => new Date(2026, 10, 9 - days, 9, 0).toISOString();
const chat = (id: string, extra: Partial<Chat> = {}) =>
  makeChat({ id, visibility: 'included', isArchived: false, unreadCount: 0, lastMessageAt: at(0), ...extra });

describe('attentionList', () => {
  it('puts unread mentions first, then unread by recency, and skips archived and quiet chats', () => {
    const chats = [
      chat('quiet'),
      chat('old-unread', { unreadCount: 2, lastMessageAt: at(3) }),
      chat('new-unread', { unreadCount: 1, lastMessageAt: at(0) }),
      chat('mention', { lastMessageAt: at(5) }),
      chat('archived', { unreadCount: 9, isArchived: true }),
    ];
    expect(attentionList(chats, new Set(['mention'])).map((row) => row.chat.id)).toEqual(['mention', 'new-unread', 'old-unread']);
    expect(attentionList(chats, new Set(['mention']))[0]!.mention).toBe(true);
  });
});

describe('unfiledQueue', () => {
  it('counts every working chat without a folder and lists the newest', () => {
    const chats = [chat('a', { lastMessageAt: at(2) }), chat('b', { lastMessageAt: at(1) }), chat('c', { projectID: 'f' }), chat('d', { isArchived: true })];
    const queue = unfiledQueue(chats, 1);
    expect(queue.total).toBe(2);
    expect(queue.items.map((item) => item.id)).toEqual(['b']);
  });
});

describe('activityByDay', () => {
  it('buckets the latest message per chat into the last days, today last', () => {
    const days = activityByDay([chat('a'), chat('b'), chat('c', { lastMessageAt: at(2) }), chat('old', { lastMessageAt: at(40) })], now, 7);
    expect(days).toHaveLength(7);
    expect(days.at(-1)!.today).toBe(true);
    expect(days.at(-1)!.count).toBe(2);
    expect(days.at(-3)!.count).toBe(1);
    expect(days.reduce((sum, day) => sum + day.count, 0)).toBe(3);
  });
});

describe('breakdowns', () => {
  const catalog = {
    ...EMPTY_CATALOG,
    statuses: [
      { id: 's1', title: 'A', color: 'blue', sortOrder: 0, role: 'none', isSystem: false, isHidden: false, chatCount: 3 },
      { id: 's2', title: 'B', color: 'red', sortOrder: 1, role: 'none', isSystem: false, isHidden: false, chatCount: 1 },
      { id: 's3', title: 'Empty', color: 'gray', sortOrder: 2, role: 'none', isSystem: false, isHidden: false, chatCount: 0 },
    ],
    folders: [
      { id: 'f1', title: 'Малая', color: 'blue', sortOrder: 0, isFocusPinned: false, statusIDs: [], chatCount: 2, unreadCount: 0 },
      { id: 'f2', title: 'Большая', color: 'red', sortOrder: 1, isFocusPinned: false, statusIDs: [], chatCount: 10, unreadCount: 1 },
    ],
    lanes: { ...EMPTY_CATALOG.lanes, working: 12, waiting: 2, archived: 5 },
  } as typeof EMPTY_CATALOG;

  it('orders statuses by size with shares that add up to 1', () => {
    const rows = statusBreakdown(catalog);
    expect(rows.map((row) => row.entry.id)).toEqual(['s1', 's2']);
    expect(rows.reduce((sum, row) => sum + row.share, 0)).toBeCloseTo(1);
  });

  it('orders folders by size, relative to the biggest', () => {
    const rows = folderBreakdown(catalog);
    expect(rows.map((row) => row.entry.id)).toEqual(['f2', 'f1']);
    expect(rows[1]!.share).toBeCloseTo(0.2);
  });

  it('counts the Messages tabs', () => {
    const counts = tabCounts([chat('a', { unreadCount: 1 }), chat('b')], catalog, new Set(['b']));
    expect(counts).toEqual({ all: 12, unread: 1, mentions: 1, waiting: 2, archive: 5 });
  });
});
