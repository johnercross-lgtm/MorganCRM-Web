import { describe, expect, it } from 'vitest';
import {
  chatFolders, folderTree, optimisticMessage, presenceText, statusChoices, upsertChat,
} from '@/lib/crm';
import { makeCatalog, makeChat, makeFolder, makeStatus } from './factories';

describe('folder tree', () => {
  const folders = [
    makeFolder({ id: 'clients', title: 'Клиенты', sortOrder: 0 }),
    makeFolder({ id: 'contracts', title: 'Договоры', parentID: 'clients', sortOrder: 0 }),
    makeFolder({ id: 'deep', title: 'Акты', parentID: 'contracts', sortOrder: 0 }),
    makeFolder({ id: 'partners', title: 'Партнёры', sortOrder: 1 }),
  ];

  it('flattens the whole tree in order with depths', () => {
    expect(folderTree(folders, new Set()).map((node) => [node.folder.id, node.depth]))
      .toEqual([['clients', 0], ['contracts', 1], ['deep', 2], ['partners', 0]]);
  });

  it('keeps a collapsed folder subtree out of the list entirely', () => {
    const rows = folderTree(folders, new Set(['contracts']));
    expect(rows.map((node) => node.folder.id)).toEqual(['clients', 'contracts', 'partners']);
    expect(rows.find((node) => node.folder.id === 'contracts')?.hasChildren).toBe(true);
  });

  it('never emits a folder twice even if the tree refers to itself', () => {
    const cyclic = [
      makeFolder({ id: 'a', parentID: 'b' }),
      makeFolder({ id: 'b', parentID: 'a' }),
      makeFolder({ id: 'root' }),
    ];
    expect(folderTree(cyclic, new Set()).map((node) => node.folder.id)).toEqual(['root']);
  });
});

describe('chat folders', () => {
  it('lists the primary folder first and drops unknown identifiers', () => {
    const folders = [makeFolder({ id: 'a', title: 'A' }), makeFolder({ id: 'b', title: 'B' })];
    const chat = makeChat({ id: '1', projectID: 'b', additionalProjectIDs: ['a', 'ghost'] });
    expect(chatFolders(chat, folders).map((folder) => folder.id)).toEqual(['b', 'a']);
  });
});

describe('status choices', () => {
  const statuses = [
    makeStatus({ id: 'needs-action', title: 'Требует действия', role: 'needsAction' }),
    makeStatus({ id: 'in-progress', title: 'В работе', role: 'inProgress' }),
    makeStatus({ id: 'hidden', title: 'Скрытый', isHidden: true }),
  ];

  it('offers every visible status when no folder has a shortlist', () => {
    const catalog = makeCatalog({ statuses, folders: [makeFolder({ id: 'f' })] });
    const chat = makeChat({ id: '1', projectID: 'f' });
    expect(statusChoices(chat, catalog).map((status) => status.id)).toEqual(['needs-action', 'in-progress']);
  });

  it("narrows to the folder's shortlist", () => {
    const catalog = makeCatalog({ statuses, folders: [makeFolder({ id: 'f', statusIDs: ['in-progress'] })] });
    const chat = makeChat({ id: '1', projectID: 'f' });
    expect(statusChoices(chat, catalog).map((status) => status.id)).toEqual(['in-progress']);
  });

  it('always keeps the status the chat already carries, even if hidden', () => {
    const catalog = makeCatalog({ statuses, folders: [] });
    const chat = makeChat({ id: '1', statusID: 'hidden' });
    expect(statusChoices(chat, catalog).map((status) => status.id)).toContain('hidden');
  });
});

describe('presence', () => {
  it('says only what Telegram reports', () => {
    expect(presenceText('online', undefined)).toBe('в сети');
    expect(presenceText('recently', undefined)).toBe('был(а) недавно');
    expect(presenceText(undefined, undefined)).toBeUndefined();
    expect(presenceText('lastSeen', undefined)).toBeUndefined();
  });

  it('prefers a member count for a group', () => {
    expect(presenceText(undefined, undefined, 5)).toBe('5 участников');
    expect(presenceText(undefined, undefined, 2, 1)).toBe('2 участника, 1 в сети');
  });
});

describe('optimistic message', () => {
  it('carries no numeric identifier, so it can never become a pagination cursor', () => {
    const draft = optimisticMessage('chat-1', 'привет');
    expect(Number.isFinite(Number(draft.id))).toBe(false);
    expect(draft.sendingState).toBe('sending');
    expect(draft.isOptimistic).toBe(true);
  });
});

describe('chat ordering', () => {
  it('keeps pinned chats on top and then sorts by last message', () => {
    const chats = [
      makeChat({ id: '1', lastMessageAt: 100 }),
      makeChat({ id: '2', lastMessageAt: 300 }),
      makeChat({ id: '3', lastMessageAt: 50, pinned: true }),
    ];
    expect(upsertChat(chats, makeChat({ id: '4', lastMessageAt: 200 })).map((chat) => chat.id))
      .toEqual(['3', '2', '4', '1']);
  });
});
