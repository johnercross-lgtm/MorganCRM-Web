'use client';

import { useMemo, useState } from 'react';
import { AtSign, Bell, Clock3, Folder, FolderInput, Hash, Bookmark, Inbox, Layers } from 'lucide-react';
import { ChatAvatar } from './ChatAvatar';
import { CatalogPicker, type PickerItem } from './CatalogPicker';
import { FloatingPanel, useAnchoredMenu } from './ui/Menu';
import { folderTree, toDate } from '@/lib/crm';
import {
  activityByDay, attentionList, folderBreakdown, recentList, statusBreakdown, tabCounts, unfiledQueue, vocabularyBreakdown,
} from '@/lib/space';
import type { Chat, CRMCatalog } from '@/lib/types';
import '../app/workspace-space.css';

export function relativeTime(value?: Chat['lastMessageAt']): string {
  const date = toDate(value);
  if (!date) return '';
  const diff = Math.max(0, Date.now() - date.valueOf());
  const minutes = Math.floor(diff / 60_000);
  const hours = Math.floor(diff / 3_600_000);
  const days = Math.floor(diff / 86_400_000);
  if (minutes < 1) return 'сейчас';
  if (minutes < 60) return `${minutes} мин`;
  if (hours < 24) return `${hours} ч`;
  if (days === 1) return 'вчера';
  if (days < 7) return `${days} дн`;
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

type Common = {
  catalog: CRMCatalog;
  chats: Chat[];
  mentionChatIDs: ReadonlySet<string>;
  onLane: (lane: string) => void;
  onOpenChat: (chatID: string) => void;
  onDragChat: (event: React.DragEvent, chatID: string) => void;
};

/** The numbers that ask for something. Each one opens the list behind it. */
export function SpaceKpis({ catalog, chats, mentionChatIDs, onLane, onToFile }: Pick<Common, 'catalog' | 'chats' | 'mentionChatIDs' | 'onLane'> & { onToFile: () => void }) {
  const counts = tabCounts(chats, catalog, mentionChatIDs);
  const unreadMessages = chats.filter((chat) => chat.visibility === 'included' && !chat.isArchived).reduce((sum, chat) => sum + chat.unreadCount, 0);
  const unfiled = unfiledQueue(chats, 0).total;
  const tiles = [
    { id: 'unread', icon: <Bell size={16} />, value: counts.unread, label: 'Новые', hint: unreadMessages ? `${unreadMessages} сообщ.` : 'всё прочитано', tone: 'blue', hot: counts.unread > 0, onClick: () => onLane('unread') },
    { id: 'mentions', icon: <AtSign size={16} />, value: counts.mentions, label: 'Упоминания', hint: counts.mentions ? 'вас ждут' : 'нет новых', tone: 'purple', hot: counts.mentions > 0, onClick: () => onLane('mentions') },
    { id: 'waiting', icon: <Clock3 size={16} />, value: counts.waiting, label: 'Ждут ответа', hint: 'статус «жду»', tone: 'orange', hot: false, onClick: () => onLane('waiting') },
    { id: 'unfiled', icon: <Folder size={16} />, value: unfiled, label: 'Без папки', hint: 'разложить ниже', tone: 'teal', hot: unfiled > 0, onClick: onToFile },
    { id: 'unsorted', icon: <Inbox size={16} />, value: catalog.lanes.unsorted, label: 'Не разобраны', hint: 'новые в разборе', tone: 'gray', hot: false, onClick: () => onLane('unsorted') },
  ];
  return (
    <div className="space-kpis">
      {tiles.map((tile) => (
        <button key={tile.id} type="button" className={`space-kpi tone-${tile.tone} ${tile.hot ? 'hot' : ''}`} onClick={tile.onClick}>
          <span className="space-kpi-icon">{tile.icon}</span>
          <strong>{tile.value}</strong>
          <span className="space-kpi-label">{tile.label}</span>
          <small>{tile.hint}</small>
        </button>
      ))}
    </div>
  );
}

function ChatLine({ chat, mention, onOpenChat, onDragChat, trailing }: { chat: Chat; mention?: boolean; onOpenChat: Common['onOpenChat']; onDragChat: Common['onDragChat']; trailing?: React.ReactNode }) {
  return (
    <div className="space-line" draggable onDragStart={(event) => onDragChat(event, chat.id)}>
      <button type="button" className="space-line-main" onClick={() => onOpenChat(chat.id)}>
        <ChatAvatar id={chat.id} title={chat.title} fileID={chat.avatarFileID} className="space-avatar" />
        <span className="space-line-text">
          <strong>{chat.title}</strong>
          <small>{chat.preview || 'Нет текста'}</small>
        </span>
        <span className="space-line-meta">
          <time>{relativeTime(chat.lastMessageAt)}</time>
          <span>
            {mention && <em className="mention" title="Вас упомянули"><AtSign size={11} /></em>}
            {chat.unreadCount > 0 && <em>{chat.unreadCount > 99 ? '99+' : chat.unreadCount}</em>}
          </span>
        </span>
      </button>
      {trailing}
    </div>
  );
}

/** Who is waiting for an answer, mentions first. */
export function SpaceAttention({ chats, mentionChatIDs, onOpenChat, onDragChat, onLane }: Pick<Common, 'chats' | 'mentionChatIDs' | 'onOpenChat' | 'onDragChat' | 'onLane'>) {
  const rows = useMemo(() => attentionList(chats, mentionChatIDs, 7), [chats, mentionChatIDs]);
  const recent = useMemo(() => (rows.length === 0 ? recentList(chats, 6) : []), [rows.length, chats]);
  return (
    <section className="space-card">
      <header className="space-card-head">
        <div><h2>Нужно ответить</h2><p>Упоминания и непрочитанные — сверху</p></div>
        <button type="button" className="space-link" onClick={() => onLane('unread')}>Все новые</button>
      </header>
      {rows.length === 0 ? (
        <>
          <div className="space-empty compact">Все прочитано. Тихо.</div>
          {recent.length > 0 && (
            <>
              <div className="space-subhead">Недавние</div>
              <div className="space-lines">
                {recent.map((chat) => <ChatLine key={chat.id} chat={chat} onOpenChat={onOpenChat} onDragChat={onDragChat} />)}
              </div>
            </>
          )}
        </>
      ) : (
        <div className="space-lines">
          {rows.map(({ chat, mention }) => <ChatLine key={chat.id} chat={chat} mention={mention} onOpenChat={onOpenChat} onDragChat={onDragChat} />)}
        </div>
      )}
    </section>
  );
}

/** Chats without a folder, each one a drag source — or one click from a folder. */
export function SpaceQueue({ chats, catalog, onOpenChat, onDragChat, onMove, anchor }: Pick<Common, 'chats' | 'catalog' | 'onOpenChat' | 'onDragChat'> & {
  onMove: (chatID: string, folderID: string) => void;
  anchor: React.RefObject<HTMLElement | null>;
}) {
  const queue = useMemo(() => unfiledQueue(chats, 7), [chats]);
  const items: PickerItem[] = useMemo(() => folderTree(catalog.folders, new Set()).map(({ folder, depth }) => ({ id: folder.id, title: folder.title, color: folder.color, depth, path: folder.title, count: folder.chatCount })), [catalog.folders]);
  return (
    <section className="space-card" ref={anchor}>
      <header className="space-card-head">
        <div><h2>Разложить по папкам</h2><p>{queue.total ? `${queue.total} без папки · перетащите на папку ниже или нажмите «В папку»` : 'Все диалоги разложены'}</p></div>
        <span className="space-count">{queue.total}</span>
      </header>
      {queue.items.length === 0 ? (
        <div className="space-empty">Нечего раскладывать.</div>
      ) : (
        <div className="space-lines">
          {queue.items.map((chat) => (
            <ChatLine key={chat.id} chat={chat} onOpenChat={onOpenChat} onDragChat={onDragChat}
              trailing={<FileButton items={items} onPick={(folderID) => onMove(chat.id, folderID)} />} />
          ))}
        </div>
      )}
    </section>
  );
}

function FileButton({ items, onPick }: { items: PickerItem[]; onPick: (folderID: string) => void }) {
  const menu = useAnchoredMenu();
  return (
    <>
      <button type="button" className="space-file" aria-haspopup="menu" onClick={(event) => menu.openBelow(event.currentTarget)}>
        <FolderInput size={13} /> В папку
      </button>
      {menu.at && (
        <FloatingPanel at={menu.at} onClose={menu.close} align="end">
          <CatalogPicker heading="Папка" mode="single" kind="folder" items={items} selected={[]} createNoun="папку" onToggle={onPick} onClose={menu.close} />
        </FloatingPanel>
      )}
    </>
  );
}

/** Activity, statuses, folders, tags: charts that are also doors into the lists. */
export function SpaceAnalytics({ catalog, chats, onLane }: Pick<Common, 'catalog' | 'chats' | 'onLane'>) {
  const days = useMemo(() => activityByDay(chats.filter((chat) => chat.visibility === 'included'), new Date(), 14), [chats]);
  const peak = Math.max(1, ...days.map((day) => day.count));
  const statuses = useMemo(() => statusBreakdown(catalog), [catalog]);
  const folders = useMemo(() => folderBreakdown(catalog, 7), [catalog]);
  const tags = useMemo(() => vocabularyBreakdown(catalog.tags, 10), [catalog.tags]);
  const labels = useMemo(() => vocabularyBreakdown(catalog.labels, 10), [catalog.labels]);
  const [hover, setHover] = useState<string>();
  const hovered = days.find((day) => day.key === hover);

  return (
    <div className="space-analytics">
      <section className="space-card">
        <header className="space-card-head">
          <div><h2>Активность</h2><p>{hovered ? `${hovered.label}: ${hovered.count} диалогов` : 'Диалоги с сообщениями по дням · 14 дней'}</p></div>
        </header>
        <div className="space-bars" role="img" aria-label="Активность за 14 дней">
          {days.map((day) => (
            <span key={day.key} className={`space-bar ${day.today ? 'today' : ''}`} onMouseEnter={() => setHover(day.key)} onMouseLeave={() => setHover(undefined)}>
              <i style={{ height: `${Math.max(day.count ? 8 : 3, (day.count / peak) * 100)}%` }} />
            </span>
          ))}
        </div>
      </section>

      <section className="space-card">
        <header className="space-card-head"><div><h2>Статусы</h2><p>Где сейчас диалоги</p></div></header>
        {statuses.length === 0 ? <div className="space-empty">Статусы пока не назначены.</div> : (
          <>
            <div className="space-stack" role="img" aria-label="Распределение по статусам">
              {statuses.map(({ entry, share }) => (
                <button key={entry.id} type="button" className={`tone-${entry.color}`} style={{ flexGrow: share }} title={`${entry.title}: ${entry.chatCount}`} onClick={() => onLane(`status:${entry.id}`)} />
              ))}
            </div>
            <ul className="space-legend">
              {statuses.slice(0, 6).map(({ entry, count }) => (
                <li key={entry.id}><button type="button" onClick={() => onLane(`status:${entry.id}`)}><i className={`tone-${entry.color}`} /><span>{entry.title}</span><b>{count}</b></button></li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="space-card">
        <header className="space-card-head"><div><h2>Папки</h2><p>Где больше всего диалогов</p></div></header>
        {folders.length === 0 ? <div className="space-empty">Папок с диалогами пока нет.</div> : (
          <ul className="space-hbars">
            {folders.map(({ entry, share, count }) => (
              <li key={entry.id}>
                <button type="button" className={`tone-${entry.color}`} onClick={() => onLane(`folder:${entry.id}`)}>
                  <span>{entry.title}</span>
                  <span className="space-hbar"><i style={{ width: `${Math.max(4, share * 100)}%` }} /></span>
                  <b>{count}</b>
                  {entry.unreadCount > 0 && <em>{entry.unreadCount}</em>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {(tags.length > 0 || labels.length > 0) && (
        <section className="space-card wide">
          <header className="space-card-head"><div><h2>Метки и ярлыки</h2><p>Нажмите — откроется список диалогов</p></div></header>
          <div className="space-cloud">
            {labels.map((entry) => (
              <button key={entry.id} type="button" className={`tone-${entry.color}`} onClick={() => onLane(`label:${entry.id}`)}><Bookmark size={11} />{entry.title}<b>{entry.chatCount}</b></button>
            ))}
            {tags.map((entry) => (
              <button key={entry.id} type="button" className={`tone-${entry.color}`} onClick={() => onLane(`tag:${entry.id}`)}><Hash size={11} />{entry.title.replace(/^#+\s*/, '')}<b>{entry.chatCount}</b></button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export const SpaceIcon = Layers;
