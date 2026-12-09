'use client';

import { memo } from 'react';
import { ArrowUpRight, CheckSquare, Flag, Folder, FolderKanban, MoreHorizontal, NotebookPen, Pin } from 'lucide-react';
import { ChatMenu, type ChatActions } from './ChatMenu';
import { FloatingPanel, useAnchoredMenu } from './ui/Menu';
import { ChatAvatar } from './ChatAvatar';
import { chatFolders, formatListTime, lookup, previewText, statusOf, vocabularyTitle } from '@/lib/crm';
import type { Chat, CRMCatalog } from '@/lib/types';
import { useChatAiProjects } from '@/lib/aiproject-links';

/**
 * One conversation as the CRM reads it.
 *
 * The row carries what a glance down the list has to answer — who, when, what
 * state, where it is filed — and nothing else. Everything editable lives
 * behind the `…` button and the right-click menu, so the list stays a list
 * instead of becoming a toolbar.
 */
export const ChatRow = memo(function ChatRow({ chat, catalog, actions, active, onOpen }: {
  chat: Chat;
  catalog: CRMCatalog;
  actions: ChatActions;
  active: boolean;
  /** The click, so ⌘/Ctrl can mean "open beside". */
  onOpen: (event?: React.MouseEvent) => void;
}) {
  const menu = useAnchoredMenu();
  const aip = useChatAiProjects(chat, catalog.folders);
  const status = statusOf(chat, catalog.statuses);
  const folders = chatFolders(chat, catalog.folders);
  const tags = lookup(catalog.tags, chat.tagIDs);
  const labels = lookup(catalog.labels, chat.labelIDs);
  const draftPreview = chat.draftText
    ?.replace(/\s+/g, ' ')
    .trim();

  // «Без статуса» is the absence of one, so it is not worth a badge.
  const showStatus = status !== undefined && status.role !== 'none';
  const hasMeta = showStatus || folders.length > 0 || tags.length > 0 || labels.length > 0
    || chat.priority !== 'none' || chat.hasNote || chat.hasNextAction || chat.hasOpenTask
    || chat.hasScheduledMessages || chat.isFocusPinned;

  return (
    <div
      className={`chat-row ${active ? 'active' : ''} ${chat.kind === 'whatsapp' ? 'is-whatsapp' : ''} ${aip.length ? 'has-aip' : ''}`}
      role="listitem"
      data-forward-target={chat.id}
      data-forward-title={chat.title}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData('application/morgancrm-chat', chat.id);
        event.dataTransfer.effectAllowed = 'move';
      }}
      onContextMenu={menu.openFromEvent}
    >
      <button type="button" className="chat-row-hit" onClick={(event) => onOpen(event)} title={chat.title}>
        <ChatAvatar
          id={chat.id}
          title={chat.title}
          fileID={chat.avatarFileID}
          style={folders[0] ? { boxShadow: `0 0 0 2px var(--tone-${folders[0].color})` } : undefined}
        />
        <span className="chat-row-copy">
          <span className="chat-row-top">
            <span className="chat-title">{chat.kind === 'whatsapp' && <i className="channel-badge" title="WhatsApp" aria-label="WhatsApp" />}{chat.title}</span>
            {aip.length > 0 && <span className="aip-badge" title={`AI Project: ${aip.map((p) => (p.status ? `${p.name} · ${p.status}` : p.name)).join('\n')}`} aria-label={`Связан с AI Project: ${aip.map((p) => p.name).join(', ')}`}><FolderKanban size={11} /></span>}
            <time>{formatListTime(chat.lastMessageAt)}</time>
          </span>
          <span className="chat-row-bottom">
            <span className={`chat-preview ${draftPreview ? 'has-draft' : ''}`}>
              {draftPreview ? (
                <>
                  <strong className="chat-draft-label">Черновик:</strong>
                  {' '}
                  {draftPreview}
                </>
              ) : (
                previewText(chat)
              )}
            </span>
            {chat.unreadCount > 0 && <span className="unread-count">{chat.unreadCount > 99 ? '99+' : chat.unreadCount}</span>}
          </span>
          {hasMeta && (
            <span className="chat-row-meta">
              {chat.isFocusPinned && <Pin size={10} className="meta-icon focus" aria-label="В Фокусе" />}
              {chat.priority !== 'none' && (
                <Flag size={10} className={`meta-icon priority-${chat.priority}`} aria-label={`Приоритет: ${chat.priority}`} />
              )}
              {showStatus && <span className={`status-badge tone-${status.color}`}>{status.title}</span>}
              {folders[0] && (
                <span className={`row-chip tone-${folders[0].color}`} title={folders.map((f) => f.title).join(', ')}>
                  <Folder size={9} />{folders[0].title}
                </span>
              )}
              {labels.slice(0, 2).map((label) => (
                <span key={label.id} className={`row-chip tone-${label.color}`}>{label.title}</span>
              ))}
              {tags.slice(0, 2).map((tag) => (
                <span key={tag.id} className={`row-chip tone-${tag.color}`}>#{vocabularyTitle(tag.title)}</span>
              ))}
              {chat.hasScheduledMessages && (
                <span
                  className="meta-icon scheduled"
                  title="Есть отложенное сообщение"
                  aria-label="Есть отложенное сообщение"
                >
                  ✈
                </span>
              )}
              {chat.hasOpenTask && <CheckSquare size={10} className="meta-icon task" aria-label="Есть задача" />}
              {chat.hasNextAction && <ArrowUpRight size={10} className="meta-icon next" aria-label="Задано следующее действие" />}
              {chat.hasNote && <NotebookPen size={10} className="meta-icon note" aria-label="Есть заметка" />}
            </span>
          )}
        </span>
      </button>

      <button
        type="button"
        className="chat-row-more"
        aria-label={`Действия: ${chat.title}`}
        onClick={(event) => { event.stopPropagation(); menu.openBelow(event.currentTarget); }}
      >
        <MoreHorizontal size={15} />
      </button>

      {menu.at && (
        <FloatingPanel at={menu.at} onClose={menu.close}>
          <ChatMenu chat={chat} catalog={catalog} actions={actions} onClose={menu.close} />
        </FloatingPanel>
      )}
    </div>
  );
});
