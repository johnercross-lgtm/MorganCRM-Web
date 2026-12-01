'use client';

import { FolderCreateForm } from './FolderCreateForm';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell, Bookmark, ChevronDown, ChevronRight, CircleSlash, Crosshair,
  Folder, FolderPlus, Hash, Inbox, MoreHorizontal, Palette,
  Pencil, Pin, Plus, Search, SquarePen, SlidersHorizontal, Trash2,
} from 'lucide-react';
import { ChatRow } from './ChatRow';
import { SystemPulse } from './SystemPulse';
import { FocusLinks } from './FocusLinks';
import { FloatingPanel, InlineTextForm, MenuHeading, MenuItem, MenuSeparator, useAnchoredMenu } from './ui/Menu';
import type { ChatActions } from './ChatMenu';
import { COLOR_TOKENS, folderTree, vocabularyTitle } from '@/lib/crm';
import { isMessageLane, MESSAGE_TABS, tabCounts } from '@/lib/space';
import type { Chat, ColorToken, CRMCatalog, CRMFolder, CRMStatus, CRMVocabulary } from '@/lib/types';

export type CatalogActions = {
  createFolder: (title: string, parentID?: string) => Promise<CRMCatalog>;
  updateFolder: (folderID: string, body: Record<string, unknown>) => Promise<CRMCatalog>;
  deleteFolder: (folderID: string) => Promise<CRMCatalog>;
  createStatus: (title: string) => Promise<CRMCatalog>;
  updateStatus: (statusID: string, body: Record<string, unknown>) => Promise<CRMCatalog>;
  deleteStatus: (statusID: string) => Promise<CRMCatalog>;
  createVocabulary: (kind: 'tags' | 'labels', title: string) => Promise<CRMCatalog>;
  updateVocabulary: (kind: 'tags' | 'labels', entryID: string, body: Record<string, unknown>) => Promise<CRMCatalog>;
  deleteVocabulary: (kind: 'tags' | 'labels', entryID: string) => Promise<CRMCatalog>;
};

export type SidebarAspect = 'space' | 'focus' | 'chats' | 'projects' | 'statuses' | 'triage';

type Props = {
  chats: Chat[];
  allChats?: Chat[];
  catalog: CRMCatalog;
  activeChatID?: string;
  lane: string;
  aspect?: SidebarAspect;
  search: string;
  connected: boolean;
  chatsLoading: boolean;
  accountName?: string;
  chatActions: ChatActions;
  catalogActions: CatalogActions;
  onLane: (lane: string) => void;
  onAspect?: (aspect: SidebarAspect) => void;
  onSearch: (value: string) => void;
  onOpenChat: (chat: Chat, event?: React.MouseEvent) => void;
  onOpenGlobalSearch?: () => void;
  onNewChat?: () => void;
  /** Chats with an unread @-mention of you, for the Messages tabs. */
  mentionChatIDs?: ReadonlySet<string>;
};

const NO_MENTIONS: ReadonlySet<string> = new Set();
const COLLAPSED_KEY = 'morgancrm.sidebar.collapsedFolders';

export function WorkspaceSidebar(props: Props) {
  const { chats, catalog, lane, search, connected, chatsLoading, onLane, onSearch } = props;
  const aspect = props.aspect ?? 'chats';
  const messagesAspect = aspect === 'chats' || aspect === 'space';
  const searchInput = useRef<HTMLInputElement>(null);
  const notifications = useAnchoredMenu();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState<{ kind: 'folder' | 'status' | 'tags' | 'labels'; parentID?: string }>();

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(COLLAPSED_KEY);
      if (stored) setCollapsed(new Set(JSON.parse(stored) as string[]));
    } catch { /* A blocked or cleared store just means default expansion. */ }
  }, []);

  const persistCollapsed = useCallback((next: Set<string>) => {
    setCollapsed(next);
    try { window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next])); } catch { /* not essential */ }
  }, []);

  const tree = useMemo(() => folderTree(catalog.folders, collapsed), [catalog.folders, collapsed]);
  const visibleStatuses = useMemo(() => catalog.statuses.filter((status) => !status.isHidden), [catalog.statuses]);
  const lanes = catalog.lanes;
  const unreadChats = useMemo(() => (props.allChats ?? chats).filter((chat) => chat.unreadCount > 0), [props.allChats, chats]);
  const unreadTotal = unreadChats.reduce((total, chat) => total + chat.unreadCount, 0);
  const isScopedLane = /^(folder|status|tag|label):/.test(lane) || lane === 'unsorted' || lane === 'excluded';
  const goToAspect = (next: SidebarAspect) => props.onAspect?.(next);

  return (
    <aside className="workspace-sidebar">
      <div className="brand-row">
        <div className="wordmark">MORGAN <span>CRM</span></div>
        <div className="brand-actions">
          <button
            className="icon-button muted notification-button"
            aria-label={`Уведомления${unreadTotal ? `: ${unreadTotal}` : ''}`}
            title="Непрочитанные сообщения"
            onClick={(event) => notifications.openBelow(event.currentTarget)}
          ><Bell size={16} />{unreadTotal > 0 && <span>{unreadTotal > 99 ? '99+' : unreadTotal}</span>}</button>
          <button
            className="icon-button muted"
            aria-label="Глобальный поиск"
            title="Глобальный поиск"
            onClick={() => props.onOpenGlobalSearch?.()}
          ><Search size={16} /></button>
        </div>
        {notifications.at && (
          <FloatingPanel at={notifications.at} onClose={notifications.close} align="end" className="notifications-panel">
            <div className="menu-panel">
              <MenuHeading>{unreadTotal ? `Непрочитанные · ${unreadTotal}` : 'Уведомления'}</MenuHeading>
              {unreadChats.length === 0 ? <div className="menu-empty">Новых сообщений нет</div> : unreadChats.slice(0, 12).map((chat) => (
                <MenuItem
                  key={chat.id}
                  label={`${chat.title} · ${chat.unreadCount}`}
                  icon={<span className="notification-dot" />}
                  hint={chat.preview}
                  onClick={() => { props.onOpenChat(chat); notifications.close(); }}
                />
              ))}
            </div>
          </FloatingPanel>
        )}
      </div>

      <div className="workspace-context">
        {aspect === 'focus' && (
          <section className="context-panel focus-context">
            <div className="context-kicker"><Crosshair size={15} /> Фокус</div>
            <h2>Ближайшие действия</h2>
            <p>Фокус открыт в центральной области. Здесь остаются только быстрые ориентиры.</p>
            <button type="button" className="context-link" onClick={() => onLane('focus')}>
              Открыть Фокус <ChevronRight size={15} />
            </button>
            <div className="focus-context-stat"><Pin size={14} /> Закреплено: {lanes.focusPinned}</div>
            <FocusLinks />
            <SystemPulse />
          </section>
        )}

        {messagesAspect && (
          <ChatPane
            {...props}
            searchInput={searchInput}
            title={laneHeading(lane, catalog)}
            onNewChat={props.onNewChat}
          />
        )}

        {aspect === 'projects' && (
          <section className="context-panel context-tree-panel">
            <ContextHeading
              title="Проекты"
              icon={<Folder size={15} />}
              onAdd={() => setCreating({ kind: 'folder' })}
              addHint="Новая папка"
            />

            <p className="context-description">
              Структура проектов и подпапок.
            </p>

            <div className="tree context-tree">
              {creating?.kind === 'folder' && !creating.parentID && (
                <FolderCreateForm
                  chats={props.allChats ?? props.chats}
                  placeholder="Название папки"
                  createFolder={props.catalogActions.createFolder}
                  patchChat={props.chatActions.patch}
                  onDone={() => setCreating(undefined)}
                  onCancel={() => setCreating(undefined)}
                />
              )}

              {tree.map((node) => (
                <FolderRow
                  key={node.folder.id}
                  node={node}
                  lane={lane}
                  chats={props.allChats ?? props.chats}
                  actions={props.catalogActions}
                  chatActions={props.chatActions}
                  onLane={onLane}
                  onToggleExpanded={() => {
                    const next = new Set(collapsed);

                    if (next.has(node.folder.id)) {
                      next.delete(node.folder.id);
                    } else {
                      next.add(node.folder.id);
                    }

                    persistCollapsed(next);
                  }}
                  creatingChildOf={
                    creating?.kind === 'folder'
                      ? creating.parentID
                      : undefined
                  }
                  onCreateChild={(parentID) =>
                    setCreating({
                      kind: 'folder',
                      parentID,
                    })
                  }
                  onCancelCreate={() => setCreating(undefined)}
                />
              ))}

              {tree.length === 0 && !creating && (
                <div className="tree-empty">
                  Папок пока нет
                </div>
              )}
            </div>
          </section>
        )}

        {aspect === 'statuses' && (isScopedLane && /^(status|tag|label):/.test(lane) ? (
          <ChatPane
            {...props}
            searchInput={searchInput}
            title={laneHeading(lane, catalog)}
            backLabel="Статусы и метки"
            onBack={() => goToAspect('statuses')}
          />
        ) : (
          <section className="context-panel context-tree-panel">
            <ContextHeading title="Статусы" icon={<CircleSlash size={15} />} onAdd={() => setCreating({ kind: 'status' })} addHint="Новый статус" />
            <div className="tree context-tree">
              {creating?.kind === 'status' && (
                <InlineTextForm
                  placeholder="Название статуса"
                  submitLabel="Создать"
                  onSubmit={(value) => { void props.catalogActions.createStatus(value); setCreating(undefined); }}
                  onCancel={() => setCreating(undefined)}
                />
              )}
              {visibleStatuses.map((status) => (
                <StatusRow key={status.id} status={status} lane={lane} actions={props.catalogActions} onLane={onLane} />
              ))}
            </div>
            <ContextHeading title="Метки" icon={<Hash size={14} />} onAdd={() => setCreating({ kind: 'tags' })} addHint="Новая метка" />
            <VocabularySection
              kind="tags"
              entries={catalog.tags}
              lane={lane}
              creating={creating?.kind === 'tags'}
              actions={props.catalogActions}
              onLane={onLane}
              onCancelCreate={() => setCreating(undefined)}
            />
            <ContextHeading title="Ярлыки" icon={<Bookmark size={14} />} onAdd={() => setCreating({ kind: 'labels' })} addHint="Новый ярлык" />
            <VocabularySection
              kind="labels"
              entries={catalog.labels}
              lane={lane}
              creating={creating?.kind === 'labels'}
              actions={props.catalogActions}
              onLane={onLane}
              onCancelCreate={() => setCreating(undefined)}
            />
          </section>
        ))}

        {aspect === 'triage' && ((lane === 'unsorted' || lane === 'excluded') ? (
          <ChatPane
            {...props}
            searchInput={searchInput}
            title={laneHeading(lane, catalog)}
            backLabel="Разбор"
            onBack={() => goToAspect('triage')}
          />
        ) : (
          <section className="context-panel triage-context">
            <div className="context-kicker"><Inbox size={15} /> Разбор</div>
            <h2>Разложите новые диалоги</h2>
            <p>Здесь остаются только чаты, которым ещё нужен проект, статус или исключение.</p>
            <div className="lane-list">
              <LaneButton title="Не разобраны" icon={<Inbox size={16} />} active={false} count={lanes.unsorted} onClick={() => onLane('unsorted')} />
              <LaneButton title="Исключённые" icon={<CircleSlash size={16} />} active={false} count={lanes.excluded} onClick={() => onLane('excluded')} />
            </div>
          </section>
        ))}
      </div>
    </aside>
  );
}

function ContextHeading({ title, icon, onAdd, addHint }: { title: string; icon: React.ReactNode; onAdd?: () => void; addHint?: string }) {
  return (
    <div className="context-heading">
      <span>{icon}{title}</span>
      {onAdd && <button type="button" className="section-add" onClick={onAdd} aria-label={addHint} title={addHint}><Plus size={14} /></button>}
    </div>
  );
}

function ChatPane({
  chats: laneChats, catalog, activeChatID, lane, search, connected, chatsLoading, accountName, chatActions,
  onSearch, onOpenChat, onLane, searchInput, title, backLabel, onBack, onNewChat, mentionChatIDs, allChats,
}: Props & { searchInput: React.RefObject<HTMLInputElement | null>; title: string; backLabel?: string; onBack?: () => void; onNewChat?: () => void }) {
  const mentioned = mentionChatIDs ?? NO_MENTIONS;
  // «Новые» and «Упоминания» are views of the working set, not lanes the server knows.
  const chats = lane === 'unread' ? laneChats.filter((chat) => chat.unreadCount > 0)
    : lane === 'mentions' ? laneChats.filter((chat) => mentioned.has(chat.id))
    : laneChats;
  const counts = useMemo(() => tabCounts(allChats ?? laneChats, catalog, mentioned), [allChats, laneChats, catalog, mentioned]);
  const sorted = lane === 'all' || lane === 'unread' || lane === 'mentions';
  return (
    <div className="chat-pane chat-pane-full">
      <div className="chat-pane-head">
        {backLabel ? (
          <button type="button" className="context-back" onClick={onBack}><ChevronRight size={14} /> {backLabel}</button>
        ) : onNewChat ? (
          <button type="button" className="new-chat-button" onClick={onNewChat}><SquarePen size={16} /> Новый чат</button>
        ) : null}
        <span className="chat-pane-title">{title}</span>
        <label className="search-field">
          <Search size={14} />
          <input ref={searchInput} value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Поиск" aria-label="Поиск по чатам" />
        </label>
      </div>
      {!backLabel && isMessageLane(lane) && (
        <div className="message-tabs" role="tablist" aria-label="Сообщения">
          {MESSAGE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={lane === tab.id}
              aria-label={tab.hint}
              title={tab.hint}
              className={`message-tab ${lane === tab.id ? 'active' : ''}`}
              onClick={() => onLane(tab.id)}
            >
              {tab.title}
              {counts[tab.id] > 0 && <span className={tab.id === 'unread' || tab.id === 'mentions' ? 'hot' : ''}>{counts[tab.id] > 999 ? '999+' : counts[tab.id]}</span>}
            </button>
          ))}
        </div>
      )}
      <div className="chat-list" role="list">
        {chats.length === 0 ? (
          <div className="sidebar-empty">
            {chatsLoading ? 'Загрузка чатов…'
              : search ? 'По этому запросу ничего не найдено.'
              : connected ? emptyLaneCopy(lane)
              : 'Подключите Telegram, чтобы увидеть диалоги.'}
          </div>
        ) : (
          sorted
            ? [...chats].sort((left, right) => {
                const leftTime = left.lastMessageAt ? new Date(left.lastMessageAt).valueOf() : 0;
                const rightTime = right.lastMessageAt ? new Date(right.lastMessageAt).valueOf() : 0;
                return rightTime - leftTime;
              })
            : chats
        ).map((chat) => (
          <ChatRow key={chat.id} chat={chat} catalog={catalog} actions={chatActions} active={chat.id === activeChatID} onOpen={(event) => onOpenChat(chat, event)} />
        ))}
      </div>
      <div className="connection-indicator">
        <span className={connected ? 'status-dot green' : 'status-dot'} />
        {connected ? (accountName ? `Telegram · ${accountName}` : 'Telegram подключён') : 'Нет подключения'}
      </div>
    </div>
  );
}

function laneHeading(lane: string, catalog: CRMCatalog): string {
  if (lane.startsWith('folder:')) return catalog.folders.find((f) => f.id === lane.slice(7))?.title ?? 'Папка';
  if (lane.startsWith('status:')) return catalog.statuses.find((s) => s.id === lane.slice(7))?.title ?? 'Статус';
  if (lane.startsWith('tag:')) return catalog.tags.find((t) => t.id === lane.slice(4))?.title ?? 'Метка';
  if (lane.startsWith('label:')) return catalog.labels.find((l) => l.id === lane.slice(6))?.title ?? 'Ярлык';
  return ({
    all: 'Сообщения', unread: 'Новые', mentions: 'Упоминания', waiting: 'Ждут ответа', archive: 'Архив',
    unsorted: 'Не разобраны', excluded: 'Исключённые', focus: 'Фокус',
  } as Record<string, string>)[lane] ?? 'Чаты';
}

function emptyLaneCopy(lane: string): string {
  if (lane === 'unsorted') return 'Все чаты разобраны.';
  if (lane === 'excluded') return 'Ничего не исключено.';
  if (lane === 'unread') return 'Всё прочитано.';
  if (lane === 'mentions') return 'Новых упоминаний нет.';
  if (lane === 'all') return 'Ни один чат ещё не добавлен в MorganCRM. Откройте «Не разобраны».';
  return 'В этом разделе пока нет чатов.';
}

function SectionHeader({ title, expanded, onToggle, onAdd, addHint }: {
  title: string;
  expanded: boolean;
  onToggle: () => void;
  onAdd?: () => void;
  addHint?: string;
}) {
  return (
    <div className="section-header">
      <button type="button" className="section-toggle" onClick={onToggle} aria-expanded={expanded}>
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span>{title}</span>
      </button>
      {onAdd && (
        <button type="button" className="section-add" onClick={onAdd} aria-label={addHint} title={addHint}>
          <Plus size={13} />
        </button>
      )}
    </div>
  );
}

function LaneButton({ title, icon, active, count, badge, onClick }: {
  title: string;
  icon: React.ReactNode;
  active: boolean;
  count?: number;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button type="button" className={`lane-button ${active ? 'active' : ''}`} onClick={onClick}>
      {icon}
      <span>{title}</span>
      {badge ? <em className="lane-badge">{badge > 99 ? '99+' : badge}</em> : null}
      {typeof count === 'number' && count > 0 ? <small>{count}</small> : null}
    </button>
  );
}

function FolderRow({
  node, lane, chats, actions, chatActions, onLane, onToggleExpanded, creatingChildOf, onCreateChild, onCancelCreate,
}: {
  node: { folder: CRMFolder; depth: number; hasChildren: boolean; isExpanded: boolean };
  lane: string;
  chats: Chat[];
  actions: CatalogActions;
  chatActions: ChatActions;
  onLane: (lane: string) => void;
  onToggleExpanded: () => void;
  creatingChildOf?: string;
  onCreateChild: (parentID: string) => void;
  onCancelCreate: () => void;
}) {
  const { folder, depth, hasChildren, isExpanded } = node;
  const menu = useAnchoredMenu();
  const [renaming, setRenaming] = useState(false);
  const [dropping, setDropping] = useState(false);
  const active = lane === `folder:${folder.id}`;

  if (renaming) {
    return (
      <div className="tree-row-editing" style={{ paddingLeft: 8 + depth * 13 }}>
        <InlineTextForm
          initialValue={folder.title}
          placeholder="Название папки"
          submitLabel="Сохранить"
          onSubmit={(value) => { void actions.updateFolder(folder.id, { title: value }); setRenaming(false); }}
          onCancel={() => setRenaming(false)}
        />
      </div>
    );
  }

  return (
    <>
      <div
        className={`tree-row ${active ? 'active' : ''} ${dropping ? 'dropping' : ''}`}
        style={{ paddingLeft: 4 + depth * 13 }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('application/morgancrm-chat')) return;
          event.preventDefault();
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDropping(false);
          const chatID = event.dataTransfer.getData('application/morgancrm-chat');
          if (chatID) void chatActions.patch(chatID, { projectID: folder.id });
        }}
      >
        <button
          type="button"
          className="tree-twisty"
          onClick={onToggleExpanded}
          aria-label={isExpanded ? 'Свернуть' : 'Развернуть'}
          style={{ visibility: hasChildren ? 'visible' : 'hidden' }}
        >
          {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        <button
          type="button"
          className="tree-main"
          onClick={() => onLane(`folder:${folder.id}`)}
          onContextMenu={menu.openFromEvent}
          title={folder.title}
        >
          <Folder size={14} className={`tone-text-${folder.color}`} />
          <span className="tree-title">{folder.title}</span>
          {folder.unreadCount > 0 && <em className="lane-badge">{folder.unreadCount > 99 ? '99+' : folder.unreadCount}</em>}
          {folder.chatCount > 0 && <small>{folder.chatCount}</small>}
        </button>
        <button
          type="button"
          className="tree-more"
          aria-label={`Действия с папкой ${folder.title}`}
          onClick={(event) => { event.stopPropagation(); menu.openBelow(event.currentTarget); }}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>

      {creatingChildOf === folder.id && (
        <div className="tree-row-editing" style={{ paddingLeft: 8 + (depth + 1) * 13 }}>
          <FolderCreateForm
            chats={chats}
            parentID={folder.id}
            placeholder="Название подпапки"
            createFolder={actions.createFolder}
            patchChat={chatActions.patch}
            onDone={onCancelCreate}
            onCancel={onCancelCreate}
          />
        </div>
      )}

      {menu.at && (
        <FloatingPanel at={menu.at} onClose={menu.close}>
          <div className="menu-panel">
            <MenuHeading>{folder.title}</MenuHeading>
            <MenuItem label="Переименовать" icon={<Pencil size={13} />} onClick={() => { setRenaming(true); menu.close(); }} />
            <MenuItem label="Новая подпапка" icon={<FolderPlus size={13} />} onClick={() => { onCreateChild(folder.id); menu.close(); }} />
            <MenuItem
              label={folder.isFocusPinned ? 'Убрать из Фокуса' : 'Закрепить в Фокусе'}
              icon={<Pin size={13} />}
              onClick={() => { void actions.updateFolder(folder.id, { isFocusPinned: !folder.isFocusPinned }); menu.close(); }}
            />
            {folder.parentID && (
              <MenuItem
                label="Поднять на верхний уровень"
                icon={<FolderPlus size={13} />}
                onClick={() => { void actions.updateFolder(folder.id, { clearParent: true }); menu.close(); }}
              />
            )}
            <MenuSeparator />
            <ColorRow current={folder.color} onPick={(color) => { void actions.updateFolder(folder.id, { color }); menu.close(); }} />
            <MenuSeparator />
            <MenuItem
              label="Удалить папку"
              icon={<Trash2 size={13} />}
              danger
              hint="Чаты и подпапки сохраняются: подпапки поднимаются выше, чаты просто теряют ссылку."
              onClick={() => {
                if (window.confirm(`Удалить папку «${folder.title}»?\n\nЧаты останутся в MorganCRM, подпапки поднимутся на уровень выше.`)) {
                  void actions.deleteFolder(folder.id);
                }
                menu.close();
              }}
            />
          </div>
        </FloatingPanel>
      )}
    </>
  );
}

function StatusRow({ status, lane, actions, onLane }: {
  status: CRMStatus;
  lane: string;
  actions: CatalogActions;
  onLane: (lane: string) => void;
}) {
  const menu = useAnchoredMenu();
  const [renaming, setRenaming] = useState(false);

  if (renaming) {
    return (
      <div className="tree-row-editing">
        <InlineTextForm
          initialValue={status.title}
          placeholder="Название статуса"
          submitLabel="Сохранить"
          onSubmit={(value) => { void actions.updateStatus(status.id, { title: value }); setRenaming(false); }}
          onCancel={() => setRenaming(false)}
        />
      </div>
    );
  }

  return (
    <>
      <div className={`tree-row ${lane === `status:${status.id}` ? 'active' : ''}`}>
        <span className="tree-twisty" />
        <button type="button" className="tree-main" onClick={() => onLane(`status:${status.id}`)} onContextMenu={menu.openFromEvent}>
          <span className={`dot tone-${status.color}`} />
          <span className="tree-title">{status.title}</span>
          {status.chatCount > 0 && <small>{status.chatCount}</small>}
        </button>
        <button type="button" className="tree-more" aria-label={`Действия со статусом ${status.title}`}
          onClick={(event) => { event.stopPropagation(); menu.openBelow(event.currentTarget); }}>
          <MoreHorizontal size={14} />
        </button>
      </div>
      {menu.at && (
        <FloatingPanel at={menu.at} onClose={menu.close}>
          <div className="menu-panel">
            <MenuHeading>{status.title}</MenuHeading>
            <MenuItem label="Переименовать" icon={<Pencil size={13} />} onClick={() => { setRenaming(true); menu.close(); }} />
            <MenuItem label="Скрыть из списков" icon={<SlidersHorizontal size={13} />}
              hint="Чаты сохраняют статус, он просто исчезает из выбора."
              onClick={() => { void actions.updateStatus(status.id, { isHidden: true }); menu.close(); }} />
            <MenuSeparator />
            <ColorRow current={status.color} onPick={(color) => { void actions.updateStatus(status.id, { color }); menu.close(); }} />
            <MenuSeparator />
            {status.isSystem ? (
              <div className="menu-empty">Встроенный статус можно переименовать или скрыть, но не удалить.</div>
            ) : (
              <MenuItem label="Удалить статус" icon={<Trash2 size={13} />} danger
                onClick={() => {
                  if (window.confirm(`Удалить статус «${status.title}»?\n\nЧаты с этим статусом перейдут в «Без статуса».`)) {
                    void actions.deleteStatus(status.id);
                  }
                  menu.close();
                }} />
            )}
          </div>
        </FloatingPanel>
      )}
    </>
  );
}

function VocabularySection({ kind, entries, lane, creating, actions, onLane, onCancelCreate }: {
  kind: 'tags' | 'labels';
  entries: CRMVocabulary[];
  lane: string;
  creating: boolean;
  actions: CatalogActions;
  onLane: (lane: string) => void;
  onCancelCreate: () => void;
}) {
  return (
    <div className="tree">
      {creating && (
        <InlineTextForm
          placeholder={kind === 'tags' ? 'Название метки' : 'Название ярлыка'}
          submitLabel="Создать"
          onSubmit={(value) => { void actions.createVocabulary(kind, value); onCancelCreate(); }}
          onCancel={onCancelCreate}
        />
      )}
      {entries.map((entry) => (
        <VocabularyRow key={entry.id} kind={kind} entry={entry} lane={lane} actions={actions} onLane={onLane} />
      ))}
      {entries.length === 0 && !creating && (
        <div className="tree-empty">{kind === 'tags' ? 'Меток пока нет' : 'Ярлыков пока нет'}</div>
      )}
    </div>
  );
}

function VocabularyRow({ kind, entry, lane, actions, onLane }: {
  kind: 'tags' | 'labels';
  entry: CRMVocabulary;
  lane: string;
  actions: CatalogActions;
  onLane: (lane: string) => void;
}) {
  const menu = useAnchoredMenu();
  const [renaming, setRenaming] = useState(false);
  const laneID = `${kind === 'tags' ? 'tag' : 'label'}:${entry.id}`;

  if (renaming) {
    return (
      <div className="tree-row-editing">
        <InlineTextForm
          initialValue={kind === 'tags' ? vocabularyTitle(entry.title) : entry.title}
          placeholder="Название"
          submitLabel="Сохранить"
          onSubmit={(value) => { void actions.updateVocabulary(kind, entry.id, { title: value }); setRenaming(false); }}
          onCancel={() => setRenaming(false)}
        />
      </div>
    );
  }

  return (
    <>
      <div className={`tree-row ${lane === laneID ? 'active' : ''}`}>
        <span className="tree-twisty" />
        <button type="button" className="tree-main" onClick={() => onLane(laneID)} onContextMenu={menu.openFromEvent}>
          {kind === 'tags' ? <Hash size={13} className={`tone-text-${entry.color}`} /> : <Bookmark size={13} className={`tone-text-${entry.color}`} />}
          <span className="tree-title">{kind === 'tags' ? vocabularyTitle(entry.title) : entry.title}</span>
          {entry.chatCount > 0 && <small>{entry.chatCount}</small>}
        </button>
        <button type="button" className="tree-more" aria-label={`Действия: ${entry.title}`}
          onClick={(event) => { event.stopPropagation(); menu.openBelow(event.currentTarget); }}>
          <MoreHorizontal size={14} />
        </button>
      </div>
      {menu.at && (
        <FloatingPanel at={menu.at} onClose={menu.close}>
          <div className="menu-panel">
            <MenuHeading>{kind === 'tags' ? vocabularyTitle(entry.title) : entry.title}</MenuHeading>
            <MenuItem label="Переименовать" icon={<Pencil size={13} />} onClick={() => { setRenaming(true); menu.close(); }} />
            <MenuSeparator />
            <ColorRow current={entry.color} onPick={(color) => { void actions.updateVocabulary(kind, entry.id, { color }); menu.close(); }} />
            <MenuSeparator />
            <MenuItem label="Удалить" icon={<Trash2 size={13} />} danger
              onClick={() => {
                if (window.confirm(`Удалить «${entry.title}»?\n\nЧаты сохранятся — просто потеряют эту пометку.`)) {
                  void actions.deleteVocabulary(kind, entry.id);
                }
                menu.close();
              }} />
          </div>
        </FloatingPanel>
      )}
    </>
  );
}

export function ColorRow({ current, onPick }: { current: ColorToken; onPick: (color: ColorToken) => void }) {
  return (
    <div className="color-row" role="group" aria-label="Цвет">
      <Palette size={13} className="color-row-icon" />
      {COLOR_TOKENS.map((color) => (
        <button
          key={color}
          type="button"
          className={`swatch tone-${color} ${current === color ? 'chosen' : ''}`}
          aria-label={color}
          onClick={() => onPick(color)}
        />
      ))}
    </div>
  );
}
