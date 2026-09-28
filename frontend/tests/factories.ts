import { vi } from 'vitest';
import type { ChatActions } from '@/components/ChatMenu';
import type { CatalogActions } from '@/components/WorkspaceSidebar';
import type { Chat, CRMCatalog, CRMFolder, CRMStatus, CRMVocabulary, Message } from '@/lib/types';

export function makeStatus(partial: Partial<CRMStatus> & { id: string }): CRMStatus {
  return {
    title: partial.id, color: 'gray', sortOrder: 0, role: 'custom',
    isSystem: false, isHidden: false, chatCount: 0, ...partial,
  };
}

export function makeFolder(partial: Partial<CRMFolder> & { id: string }): CRMFolder {
  return {
    title: partial.id, color: 'blue', sortOrder: 0, isFocusPinned: false,
    statusIDs: [], chatCount: 0, unreadCount: 0, ...partial,
  };
}

export function makeVocabulary(partial: Partial<CRMVocabulary> & { id: string }): CRMVocabulary {
  return { title: partial.id, color: 'blue', sortOrder: 0, chatCount: 0, ...partial };
}

export function makeCatalog(partial: Partial<CRMCatalog> = {}): CRMCatalog {
  return {
    folders: [], statuses: [], tags: [], labels: [],
    lanes: { working: 0, unread: 0, waiting: 0, archived: 0, unsorted: 0, excluded: 0, focusPinned: 0 },
    ...partial,
  };
}

export function makeChat(partial: Partial<Chat> & { id: string }): Chat {
  return {
    title: `Чат ${partial.id}`, preview: 'последнее сообщение', unreadCount: 0, pinned: false,
    telegramArchived: false, kind: 'privateChat', visibility: 'included', visibilitySource: 'default',
    statusID: 'in-progress', additionalProjectIDs: [], priority: 'none', isArchived: false,
    note: '', nextAction: '', tagIDs: [], labelIDs: [], tagNames: [], labelNames: [],
    isFocusPinned: false, isNoteFocusPinned: false, hasNote: false, hasNextAction: false,
    hasOpenTask: false, hasScheduledMessages: false, lastMessageAt: 1_800_000_000, ...partial,
  };
}

export function makeMessage(partial: Partial<Message> & { id: string }): Message {
  return {
    chatID: 'chat-1', text: `Сообщение ${partial.id}`, date: 1_800_000_000,
    isOutgoing: false, sendingState: 'sent', reactions: [], ...partial,
  };
}

export function makeChatActions(): ChatActions {
  return { patch: vi.fn().mockResolvedValue(undefined), setVisibility: vi.fn().mockResolvedValue(undefined), open: vi.fn() };
}

export function makeCatalogActions(): CatalogActions {
  const resolved = () => vi.fn().mockResolvedValue(undefined);
  return {
    createFolder: resolved(), updateFolder: resolved(), deleteFolder: resolved(),
    createStatus: resolved(), updateStatus: resolved(), deleteStatus: resolved(),
    createVocabulary: resolved(), updateVocabulary: resolved(), deleteVocabulary: resolved(),
  };
}
