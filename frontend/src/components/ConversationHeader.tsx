'use client';

import { Bookmark, Flag, Folder, Hash, MoreHorizontal, Pin } from 'lucide-react';
import { ChatMenu, type ChatActions } from './ChatMenu';
import { FloatingPanel, useAnchoredMenu } from './ui/Menu';
import {
  avatarTone, chatFolders, CHAT_KIND_TITLES, initials, lookup, PRIORITY_TITLES, presenceText, statusOf,
} from '@/lib/crm';
import type { Chat, ChatDetails, CRMCatalog } from '@/lib/types';

/**
 * The conversation's own title bar: who this is according to Telegram, and
 * where it sits in the CRM. Kept to two lines — the full card is the
 * inspector's job, and a header that grows is a header nobody reads.
 */
export function ConversationHeader({ chat, catalog, details, typing, actions }: {
  chat: Chat;
  catalog: CRMCatalog;
  details?: ChatDetails;
  typing?: string;
  actions: ChatActions;
}) {
  const menu = useAnchoredMenu();
  const status = statusOf(chat, catalog.statuses);
  const folders = chatFolders(chat, catalog.folders);
  const tags = lookup(catalog.tags, chat.tagIDs);
  const labels = lookup(catalog.labels, chat.labelIDs);

  const presence = presenceText(details?.presence, details?.lastSeenAt, details?.memberCount, details?.onlineMemberCount);
  const subtitle = typing
    ? `${typing} печатает…`
    : presence ?? (chat.username ? `@${chat.username}` : CHAT_KIND_TITLES[chat.kind] ?? 'Telegram');

  return (
    <header className="conversation-header">
      <div className="conversation-person">
        <span className={`chat-avatar avatar-${avatarTone(chat.id)}`}>{initials(chat.title)}</span>
        <div className="conversation-identity">
          <strong>{chat.title}</strong>
          <small className={typing ? 'typing' : details?.presence === 'online' ? 'online' : undefined}>{subtitle}</small>
        </div>
      </div>

      <div className="conversation-crm">
        {chat.isFocusPinned && <span className="header-chip focus"><Pin size={11} /> В Фокусе</span>}
        {chat.priority !== 'none' && (
          <span className={`header-chip priority-${chat.priority}`}><Flag size={11} /> {PRIORITY_TITLES[chat.priority]}</span>
        )}
        {status && status.role !== 'none' && <span className={`status-badge tone-${status.color}`}>{status.title}</span>}
        {folders[0] && (
          <span className={`row-chip tone-${folders[0].color}`} title={folders.map((f) => f.title).join(', ')}>
            <Folder size={10} />{folders[0].title}{folders.length > 1 ? ` +${folders.length - 1}` : ''}
          </span>
        )}
        {labels.slice(0, 2).map((label) => (
          <span key={label.id} className={`row-chip tone-${label.color}`}><Bookmark size={10} />{label.title}</span>
        ))}
        {tags.slice(0, 3).map((tag) => (
          <span key={tag.id} className={`row-chip tone-${tag.color}`}><Hash size={10} />{tag.title}</span>
        ))}
        {chat.visibility !== 'included' && (
          <span className="header-chip warn">
            {chat.visibility === 'excluded' ? 'Исключён из CRM' : 'Не разобран'}
          </span>
        )}
        <button
          type="button"
          className="icon-button conversation-menu-button"
          aria-label="Действия с чатом"
          onClick={(event) => menu.openBelow(event.currentTarget)}
        >
          <MoreHorizontal size={17} />
        </button>
      </div>

      {menu.at && (
        <FloatingPanel at={menu.at} onClose={menu.close} align="end">
          <ChatMenu chat={chat} catalog={catalog} actions={actions} onClose={menu.close} />
        </FloatingPanel>
      )}
    </header>
  );
}
