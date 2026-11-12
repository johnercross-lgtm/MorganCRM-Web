'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';

import {
  ChevronDown,
  ChevronRight,
  CircleDot,
  Clock3,
  Folder,
  FolderOpen,
  Inbox,
  MessageCircle,
  MessagesSquare,
  MoveRight,
  Sparkles,
  X,
} from 'lucide-react';

import { SpaceAnalytics, SpaceAttention, SpaceKpis, SpaceQueue } from './SpaceSections';
import type { ChatActions } from './ChatMenu';

import type {
  Chat,
  CRMCatalog,
  CRMFolder,
  DateValue,
} from '@/lib/types';

type Props = {
  catalog: CRMCatalog;
  chats: Chat[];
  lane: string;
  actions: ChatActions;
  onOpenChat: (chatID: string) => void;
  onLane: (lane: string) => void;
  mentionChatIDs?: ReadonlySet<string>;
};

const NO_MENTIONS: ReadonlySet<string> = new Set();

function timestamp(value?: DateValue): number {
  if (value === undefined || value === null) return 0;

  if (typeof value === 'number') {
    return value < 10_000_000_000
      ? value * 1000
      : value;
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function relativeTime(value?: DateValue): string {
  const time = timestamp(value);

  if (!time) return '';

  const diff = Math.max(0, Date.now() - time);
  const minutes = Math.floor(diff / 60_000);
  const hours = Math.floor(diff / 3_600_000);
  const days = Math.floor(diff / 86_400_000);

  if (minutes < 1) return 'сейчас';
  if (minutes < 60) return `${minutes} мин`;
  if (hours < 24) return `${hours} ч`;
  if (days === 1) return 'вчера';
  if (days < 7) return `${days} дн`;

  return new Date(time).toLocaleDateString(
    'ru-RU',
    {
      day: 'numeric',
      month: 'short',
    },
  );
}

function sortFolders(
  folders: CRMFolder[],
): CRMFolder[] {
  return [...folders].sort(
    (left, right) =>
      (left.sortOrder - right.sortOrder)
      || left.title.localeCompare(
        right.title,
        'ru',
      ),
  );
}

function childrenMap(
  folders: CRMFolder[],
): Map<string, CRMFolder[]> {
  const result = new Map<string, CRMFolder[]>();

  for (const folder of folders) {
    const key = folder.parentID ?? '';

    const existing = result.get(key);

    if (existing) {
      existing.push(folder);
    } else {
      result.set(key, [folder]);
    }
  }

  for (const items of result.values()) {
    items.sort(
      (left, right) =>
        (left.sortOrder - right.sortOrder)
        || left.title.localeCompare(
          right.title,
          'ru',
        ),
    );
  }

  return result;
}

function directFolderTitle(
  chat: Chat,
  catalog: CRMCatalog,
): string {
  if (chat.projectTitle) {
    return chat.projectTitle;
  }

  if (!chat.projectID) {
    return 'Без проекта';
  }

  return catalog.folders.find(
    (folder) => folder.id === chat.projectID,
  )?.title ?? 'Проект';
}

export function ChatHub({
  catalog,
  chats,
  lane,
  actions,
  onOpenChat,
  onLane,
  mentionChatIDs = NO_MENTIONS,
}: Props) {
  const queueRef = useRef<HTMLElement>(null);
  const [openDockID, setOpenDockID] =
    useState<string>();

  const [expanded, setExpanded] =
    useState<Set<string>>(new Set());

  const [dropTargetID, setDropTargetID] =
    useState<string>();

  const [draggingChat, setDraggingChat] =
    useState(false);

  const [unassignedDropping, setUnassignedDropping] =
    useState(false);

  const hoverTimer =
    useRef<number | undefined>(undefined);

  const children = useMemo(
    () => childrenMap(catalog.folders),
    [catalog.folders],
  );

  const roots = useMemo(
    () => sortFolders(
      catalog.folders.filter(
        (folder) => !folder.parentID,
      ),
    ),
    [catalog.folders],
  );

  const recentChats = useMemo(
    () => [...chats]
      .filter(
        (chat) => timestamp(chat.lastMessageAt) > 0,
      )
      .sort(
        (left, right) =>
          timestamp(right.lastMessageAt)
          - timestamp(left.lastMessageAt),
      )
      .slice(0, 7),
    [chats],
  );

  const heroChats = recentChats.slice(0, 3);
  const compactChats = recentChats.slice(3, 7);

  const unassignedCount = useMemo(
    () => chats.filter(
      (chat) => !chat.projectID,
    ).length,
    [chats],
  );

  useEffect(() => {
    const stopDragging = () => {
      setDraggingChat(false);
      setDropTargetID(undefined);
      setUnassignedDropping(false);

      if (hoverTimer.current !== undefined) {
        window.clearTimeout(hoverTimer.current);
        hoverTimer.current = undefined;
      }
    };

    window.addEventListener(
      'dragend',
      stopDragging,
    );

    window.addEventListener(
      'drop',
      stopDragging,
    );

    return () => {
      window.removeEventListener(
        'dragend',
        stopDragging,
      );

      window.removeEventListener(
        'drop',
        stopDragging,
      );
    };
  }, []);

  const stats = [
    {
      id: 'working',
      title: 'Рабочие',
      value: catalog.lanes.working,
      icon: <MessagesSquare size={13} />,
      lane: 'all',
    },
    {
      id: 'unread',
      title: 'Непрочитанные',
      value: catalog.lanes.unread,
      icon: <CircleDot size={13} />,
    },
    {
      id: 'waiting',
      title: 'Ожидание',
      value: catalog.lanes.waiting,
      icon: <Clock3 size={13} />,
      lane: 'waiting',
    },
    {
      id: 'unsorted',
      title: 'Не разобраны',
      value: catalog.lanes.unsorted,
      icon: <Inbox size={13} />,
      lane: 'unsorted',
    },
  ];

  const scheduleDockOpen = (
    folder: CRMFolder,
  ) => {
    const hasChildren =
      (children.get(folder.id) ?? []).length > 0;

    if (!hasChildren) return;

    if (hoverTimer.current !== undefined) {
      window.clearTimeout(hoverTimer.current);
    }

    hoverTimer.current =
      window.setTimeout(() => {
        setOpenDockID(folder.id);

        setExpanded((current) => {
          const next = new Set(current);
          next.add(folder.id);
          return next;
        });
      }, 420);
  };

  const toggleExpanded = (
    folderID: string,
  ) => {
    setExpanded((current) => {
      const next = new Set(current);

      if (next.has(folderID)) {
        next.delete(folderID);
      } else {
        next.add(folderID);
      }

      return next;
    });
  };

  const moveChat = async (
    chatID: string,
    projectID?: string,
  ) => {
    try {
      if (projectID) {
        await actions.patch(
          chatID,
          { projectID },
        );
      } else {
        await actions.patch(
          chatID,
          { clearProject: true },
        );
      }
    } catch {
      // Workspace показывает глобальную ошибку.
    }
  };

  const dropOnFolder = (
    event: DragEvent,
    folderID: string,
  ) => {
    event.preventDefault();
    event.stopPropagation();

    const chatID =
      event.dataTransfer.getData(
        'application/morgancrm-chat',
      );

    setDropTargetID(undefined);
    setDraggingChat(false);

    if (!chatID) return;

    void moveChat(chatID, folderID);
  };

  const dropUnassigned = (
    event: DragEvent,
  ) => {
    event.preventDefault();
    event.stopPropagation();

    const chatID =
      event.dataTransfer.getData(
        'application/morgancrm-chat',
      );

    setUnassignedDropping(false);
    setDraggingChat(false);

    if (!chatID) return;

    void moveChat(chatID);
  };

  const beginChatDrag = (
    event: DragEvent,
    chatID: string,
  ) => {
    event.dataTransfer.effectAllowed = 'move';

    event.dataTransfer.setData(
      'application/morgancrm-chat',
      chatID,
    );

    setDraggingChat(true);
  };

  return (
    <div
      className={[
        'chat-hub-v2',
        draggingChat
          ? 'is-routing'
          : '',
      ].filter(Boolean).join(' ')}
      onDragEnter={(event) => {
        if (
          event.dataTransfer.types.includes(
            'application/morgancrm-chat',
          )
        ) {
          setDraggingChat(true);
        }
      }}
    >
      <div className="chat-hub-v2-inner">

        <header className="space-header">
          <div className="chat-hub-v2-kicker">
            <Sparkles size={12} />
            ПРОСТРАНСТВО
          </div>
          <h1>Рабочее пространство</h1>
          <p>Что требует ответа, где лежат диалоги и куда их разложить.</p>
          {draggingChat && (
            <div className="chat-hub-routing-toast">
              <MoveRight size={14} />
              Отпустите диалог на нужную папку
            </div>
          )}
        </header>

        <SpaceKpis
          catalog={catalog}
          chats={chats}
          mentionChatIDs={mentionChatIDs}
          onLane={onLane}
          onToFile={() => queueRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        />

        <div className="space-columns">
          <SpaceAttention
            chats={chats}
            mentionChatIDs={mentionChatIDs}
            onOpenChat={onOpenChat}
            onDragChat={beginChatDrag}
            onLane={onLane}
          />
          <SpaceQueue
            chats={chats}
            catalog={catalog}
            anchor={queueRef}
            onOpenChat={onOpenChat}
            onDragChat={beginChatDrag}
            onMove={(chatID, folderID) => void moveChat(chatID, folderID)}
          />
        </div>

        <SpaceAnalytics catalog={catalog} chats={chats} onLane={onLane} />

        <section className="chat-hub-v2-section routing">
          <div className="chat-hub-v2-section-head">
            <div>
              <h2>Папки</h2>

              <p>
                Нажмите — откроется список.
                Перетащите диалог — он ляжет в папку
              </p>
            </div>

            <span>
              {catalog.folders.length}
            </span>
          </div>

          <div className="routing-dock">

            <button
              type="button"
              className={[
                'routing-dock-card',
                'unassigned',
                unassignedDropping
                  ? 'dropping'
                  : '',
              ].filter(Boolean).join(' ')}
              onDragOver={(event) => {
                if (
                  !event.dataTransfer.types.includes(
                    'application/morgancrm-chat',
                  )
                ) return;

                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';

                setUnassignedDropping(true);
              }}
              onDragLeave={() =>
                setUnassignedDropping(false)
              }
              onDrop={dropUnassigned}
            >
              <div className="routing-dock-card-top">
                <span className="routing-dock-icon">
                  <Inbox size={18} />
                </span>
              </div>

              <strong>
                Без проекта
              </strong>

              <p>
                {unassignedCount}
                {' '}
                {unassignedCount === 1
                  ? 'диалог'
                  : 'диалогов'}
              </p>

              <small>
                Бросьте сюда, чтобы убрать
                основную папку
              </small>
            </button>

            {roots.map((folder) => {
              const direct =
                children.get(folder.id) ?? [];

              const isOpen =
                openDockID === folder.id;

              return (
                <article
                  key={folder.id}
                  className={[
                    'routing-dock-shell',
                    isOpen ? 'open' : '',
                  ].filter(Boolean).join(' ')}
                >
                  <button
                    type="button"
                    className={[
                      'routing-dock-card',
                      `tone-${folder.color}`,
                      dropTargetID === folder.id
                        ? 'dropping'
                        : '',
                    ].filter(Boolean).join(' ')}
                    onClick={() => {
                      if (direct.length === 0) {
                        return;
                      }

                      setOpenDockID(
                        isOpen
                          ? undefined
                          : folder.id,
                      );

                      setExpanded((current) => {
                        const next =
                          new Set(current);

                        next.add(folder.id);

                        return next;
                      });
                    }}
                    onDragOver={(event) => {
                      if (
                        !event.dataTransfer.types.includes(
                          'application/morgancrm-chat',
                        )
                      ) return;

                      event.preventDefault();
                      event.dataTransfer.dropEffect =
                        'move';

                      setDropTargetID(folder.id);

                      scheduleDockOpen(folder);
                    }}
                    onDragLeave={(event) => {
                      const next =
                        event.relatedTarget as Node | null;

                      if (
                        next
                        && event.currentTarget
                          .parentElement
                          ?.contains(next)
                      ) {
                        return;
                      }

                      setDropTargetID((current) =>
                        current === folder.id
                          ? undefined
                          : current,
                      );
                    }}
                    onDrop={(event) =>
                      dropOnFolder(
                        event,
                        folder.id,
                      )
                    }
                  >
                    <span className="routing-dock-accent" />

                    <div className="routing-dock-card-top">
                      <span className="routing-dock-icon">
                        {direct.length > 0
                          ? <FolderOpen size={18} />
                          : <Folder size={18} />
                        }
                      </span>

                      <span
                        role="link"
                        tabIndex={0}
                        className="routing-dock-open"
                        title="Открыть диалоги папки"
                        onClick={(event) => { event.stopPropagation(); onLane(`folder:${folder.id}`); }}
                        onKeyDown={(event) => { if (event.key === 'Enter') { event.stopPropagation(); onLane(`folder:${folder.id}`); } }}
                      >
                        Открыть
                      </span>

                      {folder.unreadCount > 0 && (
                        <span className="routing-dock-unread">
                          <i />
                          {folder.unreadCount}
                        </span>
                      )}
                    </div>

                    <strong>
                      {folder.title}
                    </strong>

                    <p>
                      {folder.chatCount}
                      {' '}
                      {folder.chatCount === 1
                        ? 'диалог'
                        : 'диалогов'}
                    </p>

                    <div className="routing-dock-preview">
                      {direct
                        .slice(0, 3)
                        .map((child) => (
                          <span key={child.id}>
                            {child.title}
                          </span>
                        ))
                      }

                      {direct.length > 3 && (
                        <span>
                          +{direct.length - 3}
                        </span>
                      )}
                    </div>

                    {direct.length > 0 && (
                      <ChevronDown
                        size={13}
                        className="routing-dock-chevron"
                      />
                    )}
                  </button>

                  {isOpen && (
                    <RoutingDrawer
                      root={folder}
                      children={children}
                      expanded={expanded}
                      dropTargetID={dropTargetID}
                      onToggle={toggleExpanded}
                      onScheduleOpen={
                        scheduleDockOpen
                      }
                      onDropTarget={
                        setDropTargetID
                      }
                      onDrop={dropOnFolder}
                      onClose={() =>
                        setOpenDockID(undefined)
                      }
                    />
                  )}
                </article>
              );
            })}
          </div>

          <div className="routing-dock-hint">
            <span>
              <i />
              Перетащите диалог из списка слева
            </span>

            <span>
              Задержите над группой —
              откроются вложенные папки
            </span>
          </div>
        </section>

      </div>
    </div>
  );
}


function RoutingDrawer({
  root,
  children,
  expanded,
  dropTargetID,
  onToggle,
  onScheduleOpen,
  onDropTarget,
  onDrop,
  onClose,
}: {
  root: CRMFolder;
  children: Map<string, CRMFolder[]>;
  expanded: Set<string>;
  dropTargetID?: string;
  onToggle: (folderID: string) => void;
  onScheduleOpen: (folder: CRMFolder) => void;
  onDropTarget: (folderID?: string) => void;
  onDrop: (
    event: DragEvent,
    folderID: string,
  ) => void;
  onClose: () => void;
}) {
  const items =
    children.get(root.id) ?? [];

  return (
    <div
      className={[
        'routing-drawer',
        `tone-${root.color}`,
      ].join(' ')}
    >
      <header>
        <div>
          <FolderOpen size={15} />

          <span>
            <strong>
              {root.title}
            </strong>

            <small>
              {root.chatCount} диалогов
            </small>
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
        >
          <X size={14} />
        </button>
      </header>

      <div className="routing-drawer-tree">
        {items.map((folder) => (
          <RoutingDrawerRow
            key={folder.id}
            folder={folder}
            depth={0}
            children={children}
            expanded={expanded}
            dropTargetID={dropTargetID}
            onToggle={onToggle}
            onScheduleOpen={onScheduleOpen}
            onDropTarget={onDropTarget}
            onDrop={onDrop}
          />
        ))}
      </div>
    </div>
  );
}


function RoutingDrawerRow({
  folder,
  depth,
  children,
  expanded,
  dropTargetID,
  onToggle,
  onScheduleOpen,
  onDropTarget,
  onDrop,
}: {
  folder: CRMFolder;
  depth: number;
  children: Map<string, CRMFolder[]>;
  expanded: Set<string>;
  dropTargetID?: string;
  onToggle: (folderID: string) => void;
  onScheduleOpen: (folder: CRMFolder) => void;
  onDropTarget: (folderID?: string) => void;
  onDrop: (
    event: DragEvent,
    folderID: string,
  ) => void;
}) {
  const items =
    children.get(folder.id) ?? [];

  const hasChildren =
    items.length > 0;

  const open =
    expanded.has(folder.id);

  const dropping =
    dropTargetID === folder.id;

  return (
    <>
      <div
        className={[
          'routing-drawer-row',
          `tone-${folder.color}`,
          dropping
            ? 'dropping'
            : '',
        ].filter(Boolean).join(' ')}
        style={{
          paddingLeft:
            8 + Math.min(depth, 5) * 14,
        }}
        onDragOver={(event) => {
          if (
            !event.dataTransfer.types.includes(
              'application/morgancrm-chat',
            )
          ) return;

          event.preventDefault();
          event.stopPropagation();

          event.dataTransfer.dropEffect = 'move';

          onDropTarget(folder.id);
          onScheduleOpen(folder);
        }}
        onDragLeave={(event) => {
          const next =
            event.relatedTarget as Node | null;

          if (
            next
            && event.currentTarget.contains(next)
          ) {
            return;
          }

          if (dropping) {
            onDropTarget(undefined);
          }
        }}
        onDrop={(event) =>
          onDrop(event, folder.id)
        }
      >
        <button
          type="button"
          className="routing-drawer-toggle"
          onClick={() => {
            if (hasChildren) {
              onToggle(folder.id);
            }
          }}
        >
          {hasChildren
            ? open
              ? <ChevronDown size={11} />
              : <ChevronRight size={11} />
            : <span />
          }
        </button>

        <Folder size={13} />

        <span>
          {folder.title}
        </span>

        {folder.unreadCount > 0 && (
          <em>
            {folder.unreadCount}
          </em>
        )}

        <small>
          {folder.chatCount}
        </small>
      </div>

      {hasChildren && open && (
        <div>
          {items.map((child) => (
            <RoutingDrawerRow
              key={child.id}
              folder={child}
              depth={depth + 1}
              children={children}
              expanded={expanded}
              dropTargetID={dropTargetID}
              onToggle={onToggle}
              onScheduleOpen={onScheduleOpen}
              onDropTarget={onDropTarget}
              onDrop={onDrop}
            />
          ))}
        </div>
      )}
    </>
  );
}
