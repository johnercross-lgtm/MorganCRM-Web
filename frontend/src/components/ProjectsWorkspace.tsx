'use client';

import { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  MessageSquareText,
  MoreHorizontal,
  Move,
  Palette,
  Pencil,
  Pin,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';

import { ChatAvatar } from './ChatAvatar';
import { ChatRow } from './ChatRow';
import { ProjectAccesses } from './ProjectAccesses';
import type { ChatActions } from './ChatMenu';
import {
  FloatingPanel,
  InlineTextForm,
  MenuHeading,
  MenuItem,
  MenuSeparator,
  useAnchoredMenu,
} from './ui/Menu';

import { COLOR_TOKENS, folderTree } from '@/lib/crm';

import type {
  Chat,
  ColorToken,
  CRMCatalog,
  CRMFolder,
  DateValue,
} from '@/lib/types';

import type { CatalogActions } from './WorkspaceSidebar';

type Props = {
  catalog: CRMCatalog;
  chats: Chat[];
  lane: string;
  actions: CatalogActions;
  onOpenFolder: (folderID: string) => void;
  onOpenRoot: () => void;
  onOpenChat: (chatID: string) => void;
  /** Row menus and drag-to-folder; without them the list is read-only. */
  chatActions?: ChatActions;
  activeChatID?: string;
};

type ChatScope = 'branch' | 'direct' | 'archive';

/**
 * Every conversation filed in a project branch, newest first. `direct` keeps
 * only the chats filed in this folder itself; `archive` shows the archived
 * ones, which the branch view leaves out like the folder count does.
 */
export function projectChats(
  chats: Chat[],
  folderID: string,
  scope: Set<string>,
  mode: ChatScope,
  query = '',
): Chat[] {
  const needle = query.trim().toLowerCase();
  return chats
    .filter((chat) => {
      const folderIDs = [chat.projectID, ...chat.additionalProjectIDs].filter(Boolean) as string[];
      const inScope = mode === 'direct'
        ? folderIDs.includes(folderID)
        : folderIDs.some((id) => scope.has(id));
      if (!inScope) return false;
      if (mode === 'archive' ? !chat.isArchived : chat.isArchived) return false;
      return !needle
        || chat.title.toLowerCase().includes(needle)
        || (chat.username ?? '').toLowerCase().includes(needle);
    })
    .sort((left, right) => timestamp(right.lastMessageAt) - timestamp(left.lastMessageAt)
      || left.title.localeCompare(right.title, 'ru'));
}

type MenuMode = 'main' | 'move' | 'rename' | 'child';

function sortFolders(folders: CRMFolder[]): CRMFolder[] {
  return [...folders].sort((left, right) =>
    (left.sortOrder - right.sortOrder)
    || left.title.localeCompare(right.title, 'ru')
  );
}

function timestamp(value?: DateValue): number {
  if (value === undefined || value === null) return 0;

  if (typeof value === 'number') {
    return value < 10_000_000_000 ? value * 1000 : value;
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

  return new Date(time).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
  });
}

function buildBreadcrumbs(
  folder: CRMFolder | undefined,
  folders: CRMFolder[],
): CRMFolder[] {
  if (!folder) return [];

  const byID = new Map(folders.map((item) => [item.id, item]));
  const result: CRMFolder[] = [];
  const visited = new Set<string>();

  let current: CRMFolder | undefined = folder;

  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    result.unshift(current);

    current = current.parentID
      ? byID.get(current.parentID)
      : undefined;
  }

  return result;
}

function folderScope(
  folderID: string,
  folders: CRMFolder[],
): Set<string> {
  const children = new Map<string, string[]>();

  for (const folder of folders) {
    if (!folder.parentID) continue;

    const existing = children.get(folder.parentID);

    if (existing) existing.push(folder.id);
    else children.set(folder.parentID, [folder.id]);
  }

  const result = new Set<string>([folderID]);
  const queue = [folderID];

  while (queue.length) {
    const current = queue.shift()!;

    for (const child of children.get(current) ?? []) {
      if (result.has(child)) continue;

      result.add(child);
      queue.push(child);
    }
  }

  return result;
}

function descendantsOf(
  folderID: string,
  folders: CRMFolder[],
): Set<string> {
  const result = folderScope(folderID, folders);
  result.delete(folderID);
  return result;
}

function directChildrenOf(
  folderID: string,
  folders: CRMFolder[],
): CRMFolder[] {
  return folders.filter((folder) => folder.parentID === folderID);
}

function descendantCount(
  folderID: string,
  folders: CRMFolder[],
): number {
  return descendantsOf(folderID, folders).size;
}

export function ProjectsWorkspace({
  catalog,
  chats,
  lane,
  actions,
  onOpenFolder,
  onOpenRoot,
  onOpenChat,
  chatActions,
  activeChatID,
}: Props) {
  const menu = useAnchoredMenu();
  const [chatScope, setChatScope] = useState<ChatScope>('branch');
  const [chatQuery, setChatQuery] = useState('');
  const [chatDropTargetID, setChatDropTargetID] = useState<string>();

  const [menuFolderID, setMenuFolderID] = useState<string>();
  const [menuMode, setMenuMode] = useState<MenuMode>('main');
  const [creatingHere, setCreatingHere] = useState(false);
  const [dropTargetID, setDropTargetID] = useState<string>();
  const [rootDropping, setRootDropping] = useState(false);

  const selectedID = lane.startsWith('folder:')
    ? lane.slice('folder:'.length)
    : undefined;

  const selectedFolder = selectedID
    ? catalog.folders.find((folder) => folder.id === selectedID)
    : undefined;

  const directChildren = useMemo(
    () => sortFolders(
      catalog.folders.filter((folder) =>
        selectedFolder
          ? folder.parentID === selectedFolder.id
          : !folder.parentID
      )
    ),
    [catalog.folders, selectedFolder],
  );

  const breadcrumbs = useMemo(
    () => buildBreadcrumbs(selectedFolder, catalog.folders),
    [selectedFolder, catalog.folders],
  );

  const scope = useMemo(
    () => selectedFolder
      ? folderScope(selectedFolder.id, catalog.folders)
      : undefined,
    [selectedFolder, catalog.folders],
  );

  const scopedChats = useMemo(
    () => scope
      ? chats.filter((chat) => {
          const folderIDs = [
            chat.projectID,
            ...chat.additionalProjectIDs,
          ].filter(Boolean) as string[];

          return folderIDs.some((id) => scope.has(id));
        })
      : chats,
    [scope, chats],
  );

  const recentChats = useMemo(
    () => [...scopedChats]
      .filter((chat) => timestamp(chat.lastMessageAt) > 0)
      .sort((left, right) =>
        timestamp(right.lastMessageAt) - timestamp(left.lastMessageAt)
      )
      .slice(0, 8),
    [scopedChats],
  );

  const folderChats = useMemo(
    () => selectedFolder && scope
      ? projectChats(chats, selectedFolder.id, scope, chatScope, chatQuery)
      : [],
    [chats, selectedFolder, scope, chatScope, chatQuery],
  );

  const scopeCounts = useMemo(() => {
    if (!selectedFolder || !scope) return { branch: 0, direct: 0, archive: 0 };
    return {
      branch: projectChats(chats, selectedFolder.id, scope, 'branch').length,
      direct: projectChats(chats, selectedFolder.id, scope, 'direct').length,
      archive: projectChats(chats, selectedFolder.id, scope, 'archive').length,
    };
  }, [chats, selectedFolder, scope]);

  const dropChatOnFolder = (event: React.DragEvent, folderID: string) => {
    const chatID = event.dataTransfer.getData('application/morgancrm-chat');
    if (!chatID || !chatActions) return false;
    event.preventDefault();
    event.stopPropagation();
    setChatDropTargetID(undefined);
    void chatActions.patch(chatID, { projectID: folderID });
    return true;
  };

  const menuFolder = menuFolderID
    ? catalog.folders.find((folder) => folder.id === menuFolderID)
    : undefined;

  const moveTargets = useMemo(() => {
    if (!menuFolder) return [];

    const forbidden = descendantsOf(menuFolder.id, catalog.folders);
    forbidden.add(menuFolder.id);

    return folderTree(catalog.folders, new Set())
      .filter((node) => !forbidden.has(node.folder.id));
  }, [catalog.folders, menuFolder]);

  const openContextMenu = (
    event: React.MouseEvent,
    folder: CRMFolder,
  ) => {
    event.preventDefault();

    setMenuFolderID(folder.id);
    setMenuMode('main');
    menu.openFromEvent(event);
  };

  const moveFolder = async (
    folderID: string,
    parentID?: string,
  ) => {
    if (folderID === parentID) return;

    try {
      if (parentID) {
        await actions.updateFolder(folderID, { parentID });
      } else {
        await actions.updateFolder(folderID, { clearParent: true });
      }
    } catch {
      // Ошибка уже показывается глобально MorganCRM.
    }
  };

  const handleFolderDrop = async (
    event: React.DragEvent,
    targetFolderID: string,
  ) => {
    event.preventDefault();
    event.stopPropagation();

    setDropTargetID(undefined);

    const draggedID = event.dataTransfer.getData(
      'application/morgancrm-folder',
    );

    if (!draggedID || draggedID === targetFolderID) return;

    await moveFolder(draggedID, targetFolderID);
  };

  const handleRootDrop = async (
    event: React.DragEvent,
  ) => {
    event.preventDefault();
    event.stopPropagation();

    setRootDropping(false);

    const draggedID = event.dataTransfer.getData(
      'application/morgancrm-folder',
    );

    if (!draggedID) return;

    await moveFolder(draggedID);
  };

  const totalUnread = directChildren.reduce(
    (total, folder) => total + folder.unreadCount,
    0,
  );

  return (
    <div className="projects-workspace">
      <div className="projects-workspace-inner">

        <nav
          className={`projects-breadcrumbs ${
            rootDropping ? 'root-dropping' : ''
          }`}
          aria-label="Путь проекта"
        >
          <button
            type="button"
            className={!selectedFolder ? 'current' : ''}
            onClick={onOpenRoot}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes(
                'application/morgancrm-folder',
              )) return;

              event.preventDefault();
              setRootDropping(true);
            }}
            onDragLeave={() => setRootDropping(false)}
            onDrop={handleRootDrop}
            title="Также сюда можно перетащить папку, чтобы поднять её в корень"
          >
            Проекты
          </button>

          {breadcrumbs.map((folder) => (
            <span key={folder.id}>
              <ChevronRight size={13} />

              <button
                type="button"
                className={
                  folder.id === selectedFolder?.id
                    ? 'current'
                    : ''
                }
                onClick={() => onOpenFolder(folder.id)}
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes(
                    'application/morgancrm-folder',
                  )) return;

                  event.preventDefault();
                  setDropTargetID(folder.id);
                }}
                onDragLeave={() =>
                  setDropTargetID((current) =>
                    current === folder.id ? undefined : current
                  )
                }
                onDrop={(event) =>
                  void handleFolderDrop(event, folder.id)
                }
              >
                {folder.title}
              </button>
            </span>
          ))}
        </nav>

        <header className="projects-header">
          <div>
            <div className="projects-kicker">
              {selectedFolder
                ? <FolderOpen size={15} />
                : <Folder size={15} />
              }

              {selectedFolder ? 'PROJECT SPACE' : 'PROJECTS'}
            </div>

            <h1>
              {selectedFolder?.title ?? 'Проекты'}
            </h1>

            <p>
              {selectedFolder
                ? `${directChildren.length} внутри · ${selectedFolder.chatCount} диалогов · ${selectedFolder.unreadCount} непрочитанных`
                : `${directChildren.length} верхнего уровня · ${scopedChats.length} диалогов${totalUnread ? ` · ${totalUnread} непрочитанных` : ''}`
              }
            </p>
          </div>

          <div className="projects-header-actions">
            {selectedFolder?.isFocusPinned && (
              <div className="projects-focus-pin">
                <Pin size={13} />
                В Фокусе
              </div>
            )}

            <button
              type="button"
              className="projects-new-button"
              onClick={() => setCreatingHere((value) => !value)}
            >
              <Plus size={14} />
              {selectedFolder ? 'Новая папка' : 'Новая группа'}
            </button>
          </div>
        </header>

        {creatingHere && (
          <div className="projects-create-row">
            <FolderPlus size={16} />

            <InlineTextForm
              placeholder={
                selectedFolder
                  ? 'Название новой папки'
                  : 'Например: В работе'
              }
              submitLabel="Создать"
              onSubmit={async (value) => {
                await actions.createFolder(
                  value,
                  selectedFolder?.id,
                );

                setCreatingHere(false);
              }}
              onCancel={() => setCreatingHere(false)}
            />
          </div>
        )}

        <section className="projects-section">
          <div className="projects-section-head">
            <div>
              <h2>
                {selectedFolder ? 'Содержимое' : 'Структура'}
              </h2>

              <p>
                Перетаскивайте папки друг на друга или используйте правую кнопку мыши.
              </p>
            </div>

            {directChildren.length > 0 && (
              <span className="projects-section-count">
                {directChildren.length}
              </span>
            )}
          </div>

          {directChildren.length > 0 ? (
            <div className="project-folder-grid">
              {directChildren.map((folder) => {
                const directChildCount =
                  directChildrenOf(folder.id, catalog.folders).length;

                const allDescendants =
                  descendantCount(folder.id, catalog.folders);

                const isGroup = directChildCount > 0;

                return (
                  <button
                    type="button"
                    key={folder.id}
                    draggable
                    className={[
                      'project-folder-card',
                      `tone-${folder.color}`,
                      isGroup ? 'group' : '',
                      dropTargetID === folder.id || chatDropTargetID === folder.id ? 'dropping' : '',
                    ].filter(Boolean).join(' ')}
                    onClick={() => onOpenFolder(folder.id)}
                    onContextMenu={(event) =>
                      openContextMenu(event, folder)
                    }
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';

                      event.dataTransfer.setData(
                        'application/morgancrm-folder',
                        folder.id,
                      );
                    }}
                    onDragEnd={() => setDropTargetID(undefined)}
                    onDragOver={(event) => {
                      if (chatActions && event.dataTransfer.types.includes('application/morgancrm-chat')) {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        setChatDropTargetID(folder.id);
                        return;
                      }
                      if (!event.dataTransfer.types.includes(
                        'application/morgancrm-folder',
                      )) return;

                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';

                      setDropTargetID(folder.id);
                    }}
                    onDragLeave={() => {
                      setDropTargetID((current) =>
                        current === folder.id
                          ? undefined
                          : current
                      );
                      setChatDropTargetID((current) => (current === folder.id ? undefined : current));
                    }}
                    onDrop={(event) => {
                      if (dropChatOnFolder(event, folder.id)) return;
                      void handleFolderDrop(event, folder.id);
                    }}
                  >
                    <span className="project-card-accent" />

                    <div className="project-folder-card-top">
                      <span className="project-folder-icon">
                        {isGroup
                          ? <FolderOpen size={18} />
                          : <Folder size={18} />
                        }
                      </span>

                      <span className="project-card-top-right">
                        {isGroup && (
                          <span className="project-group-label">
                            ГРУППА
                          </span>
                        )}

                        <MoreHorizontal
                          size={15}
                          className="project-folder-more"
                        />
                      </span>
                    </div>

                    <strong>{folder.title}</strong>

                    <div className="project-folder-meta">
                      {isGroup && (
                        <span>
                          {allDescendants}
                          {' '}
                          {allDescendants === 1
                            ? 'проект'
                            : 'проектов'
                          }
                        </span>
                      )}

                      <span>
                        {folder.chatCount}
                        {' '}
                        {folder.chatCount === 1
                          ? 'диалог'
                          : 'диалогов'
                        }
                      </span>

                      {folder.unreadCount > 0 && (
                        <span className="project-folder-unread">
                          <i />
                          {folder.unreadCount}
                        </span>
                      )}
                    </div>

                    {isGroup && (
                      <div className="project-group-preview">
                        {sortFolders(
                          directChildrenOf(
                            folder.id,
                            catalog.folders,
                          )
                        )
                          .slice(0, 3)
                          .map((child) => (
                            <span key={child.id}>
                              <Folder size={10} />
                              {child.title}
                            </span>
                          ))
                        }

                        {directChildCount > 3 && (
                          <span>
                            +{directChildCount - 3}
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="projects-empty">
              <Folder size={22} />

              <strong>
                {selectedFolder
                  ? 'Здесь пока ничего нет'
                  : 'Проектов пока нет'
                }
              </strong>

              <span>
                Создайте папку или перетащите сюда существующий проект.
              </span>
            </div>
          )}
        </section>

        {selectedFolder && <ProjectAccesses projectID={selectedFolder.id} projectTitle={selectedFolder.title} />}

        {selectedFolder && (
          <section className="projects-section project-chats-section">
            <div className="projects-section-head">
              <div>
                <h2>Диалоги</h2>
                <p>
                  {chatActions
                    ? 'Все диалоги этой ветки. Перетащите диалог на папку выше, чтобы перенести его.'
                    : 'Все диалоги этой ветки'}
                </p>
              </div>
              <span className="projects-section-count">{folderChats.length}</span>
            </div>

            <div className="project-chat-toolbar">
              <div className="project-chat-scopes" role="tablist" aria-label="Какие диалоги показать">
                <button type="button" role="tab" aria-selected={chatScope === 'branch'} className={chatScope === 'branch' ? 'active' : ''} onClick={() => setChatScope('branch')}>
                  Вся ветка · {scopeCounts.branch}
                </button>
                {directChildren.length > 0 && (
                  <button type="button" role="tab" aria-selected={chatScope === 'direct'} className={chatScope === 'direct' ? 'active' : ''} onClick={() => setChatScope('direct')}>
                    Только в этой папке · {scopeCounts.direct}
                  </button>
                )}
                {scopeCounts.archive > 0 && (
                  <button type="button" role="tab" aria-selected={chatScope === 'archive'} className={chatScope === 'archive' ? 'active' : ''} onClick={() => setChatScope('archive')}>
                    Архив · {scopeCounts.archive}
                  </button>
                )}
              </div>
              <label className="project-chat-search">
                <Search size={13} />
                <input
                  value={chatQuery}
                  placeholder="Найти в проекте"
                  aria-label="Найти диалог в проекте"
                  onChange={(event) => setChatQuery(event.target.value)}
                />
              </label>
            </div>

            {folderChats.length > 0 ? (
              chatActions ? (
                <div className="project-chat-list chat-list" role="list">
                  {folderChats.map((chat) => (
                    <ChatRow
                      key={chat.id}
                      chat={chat}
                      catalog={catalog}
                      actions={chatActions}
                      active={chat.id === activeChatID}
                      onOpen={() => onOpenChat(chat.id)}
                    />
                  ))}
                </div>
              ) : (
                <div className="project-recent-list">
                  {folderChats.map((chat) => (
                    <button type="button" key={chat.id} className="project-recent-chat" onClick={() => onOpenChat(chat.id)}>
                      <ChatAvatar id={chat.id} title={chat.title} fileID={chat.avatarFileID} className="project-recent-avatar" />
                      <span className="project-recent-copy">
                        <strong>{chat.title}</strong>
                        <small>{chat.preview || 'Нет текста сообщения'}</small>
                      </span>
                      <span className="project-recent-side"><time>{relativeTime(chat.lastMessageAt)}</time></span>
                    </button>
                  ))}
                </div>
              )
            ) : (
              <div className="projects-empty compact">
                <MessageSquareText size={20} />
                <strong>{chatQuery ? 'Ничего не найдено' : 'Диалогов здесь пока нет'}</strong>
              </div>
            )}
          </section>
        )}

        {!selectedFolder && (
        <section className="projects-section">
          <div className="projects-section-head">
            <div>
              <h2>Недавние диалоги</h2>

              <p>
                {selectedFolder
                  ? 'Активность во всей ветке проекта'
                  : 'Последняя активность по проектам'
                }
              </p>
            </div>

            {recentChats.length > 0 && (
              <span className="projects-section-count">
                {recentChats.length}
              </span>
            )}
          </div>

          {recentChats.length > 0 ? (
            <div className="project-recent-list">
              {recentChats.map((chat) => (
                <button
                  type="button"
                  key={chat.id}
                  className="project-recent-chat"
                  onClick={() => onOpenChat(chat.id)}
                >
                  <ChatAvatar
                    id={chat.id}
                    title={chat.title}
                    fileID={chat.avatarFileID}
                    className="project-recent-avatar"
                  />

                  <span className="project-recent-copy">
                    <strong>{chat.title}</strong>

                    <small>
                      {chat.preview || 'Нет текста сообщения'}
                    </small>
                  </span>

                  <span className="project-recent-side">
                    {chat.unreadCount > 0 && (
                      <em>
                        {chat.unreadCount > 99
                          ? '99+'
                          : chat.unreadCount
                        }
                      </em>
                    )}

                    <time>
                      {relativeTime(chat.lastMessageAt)}
                    </time>
                  </span>

                  <ChevronRight
                    size={15}
                    className="project-recent-arrow"
                  />
                </button>
              ))}
            </div>
          ) : (
            <div className="projects-empty compact">
              <MessageSquareText size={20} />
              <strong>Активности пока нет</strong>
            </div>
          )}
        </section>
        )}

        {menu.at && menuFolder && (
          <FloatingPanel
            at={menu.at}
            onClose={() => {
              menu.close();
              setMenuMode('main');
            }}
            align="start"
            className="project-folder-menu"
          >
            <div className="menu-panel">
              {menuMode === 'main' && (
                <>
                  <MenuHeading>
                    {menuFolder.title}
                  </MenuHeading>

                  <MenuItem
                    label="Открыть"
                    icon={<FolderOpen size={13} />}
                    onClick={() => {
                      onOpenFolder(menuFolder.id);
                      menu.close();
                    }}
                  />

                  <MenuItem
                    label="Новая подпапка"
                    icon={<FolderPlus size={13} />}
                    onClick={() => setMenuMode('child')}
                  />

                  <MenuItem
                    label="Переименовать"
                    icon={<Pencil size={13} />}
                    onClick={() => setMenuMode('rename')}
                  />

                  <MenuItem
                    label="Переместить…"
                    icon={<Move size={13} />}
                    onClick={() => setMenuMode('move')}
                  />

                  <MenuSeparator />

                  <MenuItem
                    label={
                      menuFolder.isFocusPinned
                        ? 'Убрать из Фокуса'
                        : 'Закрепить в Фокусе'
                    }
                    icon={<Pin size={13} />}
                    onClick={() => {
                      void actions.updateFolder(
                        menuFolder.id,
                        {
                          isFocusPinned:
                            !menuFolder.isFocusPinned,
                        },
                      );

                      menu.close();
                    }}
                  />

                  <ProjectColorRow
                    current={menuFolder.color}
                    onPick={(color) => {
                      void actions.updateFolder(
                        menuFolder.id,
                        { color },
                      );

                      menu.close();
                    }}
                  />

                  <MenuSeparator />

                  <MenuItem
                    label="Удалить папку"
                    icon={<Trash2 size={13} />}
                    danger
                    hint="Диалоги не удаляются"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Удалить «${menuFolder.title}»?\n\nДиалоги останутся, а вложенные папки поднимутся на уровень выше.`
                        )
                      ) {
                        void actions.deleteFolder(menuFolder.id);
                      }

                      menu.close();
                    }}
                  />
                </>
              )}

              {menuMode === 'rename' && (
                <>
                  <MenuHeading>
                    Переименовать
                  </MenuHeading>

                  <div className="project-menu-form">
                    <InlineTextForm
                      initialValue={menuFolder.title}
                      placeholder="Название"
                      submitLabel="Сохранить"
                      onSubmit={async (value) => {
                        await actions.updateFolder(
                          menuFolder.id,
                          { title: value },
                        );

                        menu.close();
                        setMenuMode('main');
                      }}
                      onCancel={() =>
                        setMenuMode('main')
                      }
                    />
                  </div>
                </>
              )}

              {menuMode === 'child' && (
                <>
                  <MenuHeading>
                    Новая папка в {menuFolder.title}
                  </MenuHeading>

                  <div className="project-menu-form">
                    <InlineTextForm
                      placeholder="Название"
                      submitLabel="Создать"
                      onSubmit={async (value) => {
                        await actions.createFolder(
                          value,
                          menuFolder.id,
                        );

                        menu.close();
                        setMenuMode('main');
                      }}
                      onCancel={() =>
                        setMenuMode('main')
                      }
                    />
                  </div>
                </>
              )}

              {menuMode === 'move' && (
                <>
                  <div className="project-move-head">
                    <button
                      type="button"
                      onClick={() => setMenuMode('main')}
                    >
                      <ChevronLeft size={14} />
                    </button>

                    <span>Переместить в…</span>
                  </div>

                  <div className="project-move-list">
                    <button
                      type="button"
                      className={
                        !menuFolder.parentID
                          ? 'current'
                          : ''
                      }
                      disabled={!menuFolder.parentID}
                      onClick={() => {
                        void moveFolder(menuFolder.id);
                        menu.close();
                      }}
                    >
                      <FolderOpen size={13} />
                      <span>Проекты</span>
                      {!menuFolder.parentID && <small>сейчас</small>}
                    </button>

                    {moveTargets.map((node) => (
                      <button
                        type="button"
                        key={node.folder.id}
                        className={
                          menuFolder.parentID === node.folder.id
                            ? 'current'
                            : ''
                        }
                        disabled={
                          menuFolder.parentID === node.folder.id
                        }
                        style={{
                          paddingLeft:
                            10 + Math.min(node.depth, 6) * 14,
                        }}
                        onClick={() => {
                          void moveFolder(
                            menuFolder.id,
                            node.folder.id,
                          );

                          menu.close();
                        }}
                      >
                        <Folder size={13} />

                        <span>
                          {node.folder.title}
                        </span>

                        {menuFolder.parentID ===
                          node.folder.id && (
                          <small>сейчас</small>
                        )}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </FloatingPanel>
        )}
      </div>
    </div>
  );
}

function ProjectColorRow({
  current,
  onPick,
}: {
  current: ColorToken;
  onPick: (color: ColorToken) => void;
}) {
  return (
    <div className="project-color-row">
      <Palette size={13} />

      <span>Цвет</span>

      <div>
        {COLOR_TOKENS.map((color) => (
          <button
            key={color}
            type="button"
            className={[
              'project-color-dot',
              `tone-${color}`,
              current === color ? 'selected' : '',
            ].join(' ')}
            aria-label={color}
            onClick={() => onPick(color)}
          />
        ))}
      </div>
    </div>
  );
}
