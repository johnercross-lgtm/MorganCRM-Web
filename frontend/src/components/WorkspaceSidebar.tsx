'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, Bookmark, ChevronDown, ChevronRight, CircleSlash, Clock3, Crosshair,
  Folder, FolderPlus, Hash, Inbox, MessagesSquare, MoreHorizontal, Palette,
  Pencil, Pin, Plus, Search, SlidersHorizontal, Trash2,
} from 'lucide-react';
import { ChatRow } from './ChatRow';
import { FloatingPanel, InlineTextForm, MenuHeading, MenuItem, MenuSeparator, useAnchoredMenu } from './ui/Menu';
import type { ChatActions } from './ChatMenu';
import { COLOR_TOKENS, folderTree } from '@/lib/crm';
import type { Chat, ColorToken, CRMCatalog, CRMFolder, CRMStatus, CRMVocabulary } from '@/lib/types';

export type CatalogActions = {
  createFolder: (title: string, parentID?: string) => Promise<void>;
  updateFolder: (folderID: string, body: Record<string, unknown>) => Promise<void>;
  deleteFolder: (folderID: string) => Promise<void>;
  createStatus: (title: string) => Promise<void>;
  updateStatus: (statusID: string, body: Record<string, unknown>) => Promise<void>;
  deleteStatus: (statusID: string) => Promise<void>;
  createVocabulary: (kind: 'tags' | 'labels', title: string) => Promise<void>;
  updateVocabulary: (kind: 'tags' | 'labels', entryID: string, body: Record<string, unknown>) => Promise<void>;
  deleteVocabulary: (kind: 'tags' | 'labels', entryID: string) => Promise<void>;
};

type Props = {
  chats: Chat[];
  catalog: CRMCatalog;
  activeChatID?: string;
  lane: string;
  search: string;
  connected: boolean;
  chatsLoading: boolean;
  accountName?: string;
  chatActions: ChatActions;
  catalogActions: CatalogActions;
  onLane: (lane: string) => void;
  onSearch: (value: string) => void;
  onOpenChat: (chat: Chat) => void;
};

const COLLAPSED_KEY = 'morgancrm.sidebar.collapsedFolders';
const SECTIONS_KEY = 'morgancrm.sidebar.sections';

type SectionKey = 'folders' | 'statuses' | 'tags' | 'labels' | 'triage';

export function WorkspaceSidebar(props: Props) {
  const { chats, catalog, lane, search, connected, chatsLoading, onLane, onSearch } = props;
  const searchInput = useRef<HTMLInputElement>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [sections, setSections] = useState<Record<SectionKey, boolean>>({
    folders: true, statuses: true, tags: true, labels: false, triage: true,
  });
  const [creating, setCreating] = useState<{ kind: 'folder' | 'status' | 'tags' | 'labels'; parentID?: string }>();

  // Collapsed rather than expanded is stored, so a folder created later starts open.
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(COLLAPSED_KEY);
      if (stored) setCollapsed(new Set(JSON.parse(stored) as string[]));
      const storedSections = window.localStorage.getItem(SECTIONS_KEY);
      if (storedSections) setSections((current) => ({ ...current, ...JSON.parse(storedSections) }));
    } catch { /* A blocked or cleared store just means default expansion. */ }
  }, []);

  const persistCollapsed = useCallback((next: Set<string>) => {
    setCollapsed(next);
    try { window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next])); } catch { /* not essential */ }
  }, []);

  const toggleSection = useCallback((key: SectionKey) => {
    setSections((current) => {
      const next = { ...current, [key]: !current[key] };
      try { window.localStorage.setItem(SECTIONS_KEY, JSON.stringify(next)); } catch { /* not essential */ }
      return next;
    });
  }, []);

  const tree = useMemo(() => folderTree(catalog.folders, collapsed), [catalog.folders, collapsed]);
  const visibleStatuses = useMemo(() => catalog.statuses.filter((status) => !status.isHidden), [catalog.statuses]);
  const lanes = catalog.lanes;

  const laneTitle = laneHeading(lane, catalog);

  return (
    <aside className="workspace-sidebar">
      <div className="brand-row">
        <div className="wordmark">MORGAN <span>CRM</span></div>
        <button
          className="icon-button muted"
          aria-label="Создать папку"
          title="Создать папку"
          onClick={() => { setCreating({ kind: 'folder' }); setSections((c) => ({ ...c, folders: true })); }}
        >
          <FolderPlus size={16} />
        </button>
      </div>

      <nav className="crm-nav" aria-label="Разделы MorganCRM">
        <div className="lane-list">
          <LaneButton title="Фокус" icon={<Crosshair size={16} />} active={lane === 'focus'} count={lanes.focusPinned} onClick={() => onLane('focus')} />
          <LaneButton title="Все рабочие" icon={<MessagesSquare size={16} />} active={lane === 'all'} count={lanes.working} badge={lanes.unread} onClick={() => onLane('all')} />
          <LaneButton title="Ожидание" icon={<Clock3 size={16} />} active={lane === 'waiting'} count={lanes.waiting} onClick={() => onLane('waiting')} />
          <LaneButton title="Архив" icon={<Archive size={16} />} active={lane === 'archive'} count={lanes.archived} onClick={() => onLane('archive')} />
        </div>

        <SectionHeader
          title="Папки"
          expanded={sections.folders}
          onToggle={() => toggleSection('folders')}
          onAdd={() => setCreating({ kind: 'folder' })}
          addHint="Новая папка"
        />
        {sections.folders && (
          <div className="tree">
            {creating?.kind === 'folder' && !creating.parentID && (
              <InlineTextForm
                placeholder="Название папки"
                submitLabel="Создать"
                onSubmit={(value) => { void props.catalogActions.createFolder(value); setCreating(undefined); }}
                onCancel={() => setCreating(undefined)}
              />
            )}
            {tree.map((node) => (
              <FolderRow
                key={node.folder.id}
                node={node}
                lane={lane}
                actions={props.catalogActions}
                chatActions={props.chatActions}
                onLane={onLane}
                onToggleExpanded={() => {
                  const next = new Set(collapsed);
                  if (next.has(node.folder.id)) next.delete(node.folder.id); else next.add(node.folder.id);
                  persistCollapsed(next);
                }}
                creatingChildOf={creating?.kind === 'folder' ? creating.parentID : undefined}
                onCreateChild={(parentID) => setCreating({ kind: 'folder', parentID })}
                onCancelCreate={() => setCreating(undefined)}
              />
            ))}
            {tree.length === 0 && !creating && <div className="tree-empty">Папок пока нет</div>}
          </div>
        )}

        <SectionHeader
          title="Статусы"
          expanded={sections.statuses}
          onToggle={() => toggleSection('statuses')}
          onAdd={() => setCreating({ kind: 'status' })}
          addHint="Новый статус"
        />
        {sections.statuses && (
          <div className="tree">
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
        )}

        <SectionHeader
          title="Метки"
          expanded={sections.tags}
          onToggle={() => toggleSection('tags')}
          onAdd={() => setCreating({ kind: 'tags' })}
          addHint="Новая метка"
        />
        {sections.tags && (
          <VocabularySection
            kind="tags"
            entries={catalog.tags}
            lane={lane}
            creating={creating?.kind === 'tags'}
            actions={props.catalogActions}
            onLane={onLane}
            onCancelCreate={() => setCreating(undefined)}
          />
        )}

        <SectionHeader
          title="Ярлыки"
          expanded={sections.labels}
          onToggle={() => toggleSection('labels')}
          onAdd={() => setCreating({ kind: 'labels' })}
          addHint="Новый ярлык"
        />
        {sections.labels && (
          <VocabularySection
            kind="labels"
            entries={catalog.labels}
            lane={lane}
            creating={creating?.kind === 'labels'}
            actions={props.catalogActions}
            onLane={onLane}
            onCancelCreate={() => setCreating(undefined)}
          />
        )}

        <SectionHeader title="Разбор" expanded={sections.triage} onToggle={() => toggleSection('triage')} />
        {sections.triage && (
          <div className="lane-list">
            <LaneButton title="Не разобраны" icon={<Inbox size={16} />} active={lane === 'unsorted'} count={lanes.unsorted} onClick={() => onLane('unsorted')} />
            <LaneButton title="Исключённые" icon={<CircleSlash size={16} />} active={lane === 'excluded'} count={lanes.excluded} onClick={() => onLane('excluded')} />
          </div>
        )}
      </nav>

      <div className="chat-pane">
        <div className="chat-pane-head">
          <span className="chat-pane-title">{laneTitle}</span>
          <label className="search-field">
            <Search size={14} />
            <input
              ref={searchInput}
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              placeholder="Поиск"
              aria-label="Поиск по чатам"
            />
          </label>
        </div>
        <div className="chat-list" role="list">
          {chats.length === 0 ? (
            <div className="sidebar-empty">
              {chatsLoading ? 'Загрузка чатов…'
                : search ? 'По этому запросу ничего не найдено.'
                : connected ? emptyLaneCopy(lane)
                : 'Подключите Telegram, чтобы увидеть диалоги.'}
            </div>
          ) : chats.map((chat) => (
            <ChatRow
              key={chat.id}
              chat={chat}
              catalog={catalog}
              actions={props.chatActions}
              active={chat.id === props.activeChatID}
              onOpen={() => props.onOpenChat(chat)}
            />
          ))}
        </div>
        <div className="connection-indicator">
          <span className={connected ? 'status-dot green' : 'status-dot'} />
          {connected ? (props.accountName ? `Telegram · ${props.accountName}` : 'Telegram подключён') : 'Нет подключения'}
        </div>
      </div>
    </aside>
  );
}

function laneHeading(lane: string, catalog: CRMCatalog): string {
  if (lane.startsWith('folder:')) return catalog.folders.find((f) => f.id === lane.slice(7))?.title ?? 'Папка';
  if (lane.startsWith('status:')) return catalog.statuses.find((s) => s.id === lane.slice(7))?.title ?? 'Статус';
  if (lane.startsWith('tag:')) return catalog.tags.find((t) => t.id === lane.slice(4))?.title ?? 'Метка';
  if (lane.startsWith('label:')) return catalog.labels.find((l) => l.id === lane.slice(6))?.title ?? 'Ярлык';
  return ({
    all: 'Все рабочие', waiting: 'Ожидание', archive: 'Архив',
    unsorted: 'Не разобраны', excluded: 'Исключённые', focus: 'Фокус',
  } as Record<string, string>)[lane] ?? 'Чаты';
}

function emptyLaneCopy(lane: string): string {
  if (lane === 'unsorted') return 'Все чаты разобраны.';
  if (lane === 'excluded') return 'Ничего не исключено.';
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
  node, lane, actions, chatActions, onLane, onToggleExpanded, creatingChildOf, onCreateChild, onCancelCreate,
}: {
  node: { folder: CRMFolder; depth: number; hasChildren: boolean; isExpanded: boolean };
  lane: string;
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
          <InlineTextForm
            placeholder="Название подпапки"
            submitLabel="Создать"
            onSubmit={(value) => { void actions.createFolder(value, folder.id); onCancelCreate(); }}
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
          initialValue={entry.title}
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
          <span className="tree-title">{entry.title}</span>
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
            <MenuHeading>{entry.title}</MenuHeading>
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
