'use client';

import { useState } from 'react';
import {
  Archive, ArrowLeft, ArrowUpRight, Bookmark, CircleSlash, Copy, Flag,
  Folder, FolderPlus, Hash, Pin, PinOff, Plus, SlidersHorizontal, Undo2,
} from 'lucide-react';
import { MenuHeading, MenuItem, MenuSeparator } from './ui/Menu';
import { PRIORITY_TITLES, statusChoices, folderTree, vocabularyTitle } from '@/lib/crm';
import type { Chat, CRMCatalog, CRMPriority, CRMVisibility } from '@/lib/types';

export type ChatActions = {
  patch: (chatID: string, patch: Record<string, unknown>) => Promise<void>;
  setVisibility: (chatIDs: string[], visibility: CRMVisibility) => Promise<void>;
  open: (chatID: string) => void;
};

type View = 'root' | 'status' | 'folder' | 'extraFolders' | 'tags' | 'labels' | 'priority';

/**
 * Everything a chat can be asked to do, in one list.
 *
 * The same component backs the row's `…` button, its right-click menu and the
 * conversation header, so a chat never offers different actions depending on
 * where it was clicked. Sub-lists replace this panel instead of opening a
 * second one, which keeps a long catalogue inside one predictable rectangle.
 */
export function ChatMenu({ chat, catalog, actions, onClose }: {
  chat: Chat;
  catalog: CRMCatalog;
  actions: ChatActions;
  onClose: () => void;
}) {
  const [view, setView] = useState<View>('root');

  const run = (patch: Record<string, unknown>, keepOpen = false) => {
    void actions.patch(chat.id, patch);
    if (!keepOpen) onClose();
  };

  if (view !== 'root') {
    return (
      <div className="menu-panel">
        <button type="button" className="menu-back" onClick={() => setView('root')}>
          <ArrowLeft size={13} /> Назад
        </button>
        {view === 'status' && (
          <>
            <MenuHeading>Статус</MenuHeading>
            {statusChoices(chat, catalog).map((status) => (
              <MenuItem
                key={status.id}
                label={status.title}
                icon={<span className={`dot tone-${status.color} ${chat.statusID === status.id ? 'chosen' : ''}`} />}
                onClick={() => run({ statusID: status.id })}
              />
            ))}
          </>
        )}
        {view === 'priority' && (
          <>
            <MenuHeading>Приоритет</MenuHeading>
            {(Object.keys(PRIORITY_TITLES) as CRMPriority[]).map((priority) => (
              <MenuItem
                key={priority}
                label={PRIORITY_TITLES[priority]}
                icon={<Flag size={13} className={chat.priority === priority ? 'chosen-icon' : ''} />}
                onClick={() => run({ priority })}
              />
            ))}
          </>
        )}
        {view === 'folder' && (
          <>
            <MenuHeading>Основная папка</MenuHeading>
            <MenuItem label="Без папки" icon={<CircleSlash size={13} />} onClick={() => run({ clearProject: true })} />
            {folderTree(catalog.folders, new Set()).map(({ folder, depth }) => (
              <MenuItem
                key={folder.id}
                label={`${'  '.repeat(depth)}${folder.title}`}
                icon={<Folder size={13} className={chat.projectID === folder.id ? 'chosen-icon' : ''} />}
                onClick={() => run({ projectID: folder.id })}
              />
            ))}
          </>
        )}
        {view === 'extraFolders' && (
          <>
            <MenuHeading>Дополнительные папки</MenuHeading>
            {folderTree(catalog.folders, new Set())
              .filter(({ folder }) => folder.id !== chat.projectID)
              .map(({ folder, depth }) => {
                const chosen = chat.additionalProjectIDs.includes(folder.id);
                return (
                  <MenuItem
                    key={folder.id}
                    label={`${'  '.repeat(depth)}${folder.title}`}
                    icon={<Folder size={13} className={chosen ? 'chosen-icon' : ''} />}
                    onClick={() => run({
                      additionalProjectIDs: chosen
                        ? chat.additionalProjectIDs.filter((id) => id !== folder.id)
                        : [...chat.additionalProjectIDs, folder.id],
                    }, true)}
                  />
                );
              })}
          </>
        )}
        {(view === 'tags' || view === 'labels') && (
          <VocabularyPicker
            kind={view}
            chat={chat}
            catalog={catalog}
            onToggle={(ids) => run(view === 'tags' ? { tagIDs: ids } : { labelIDs: ids }, true)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="menu-panel">
      <MenuItem label="Открыть диалог" icon={<ArrowUpRight size={13} />} onClick={() => { actions.open(chat.id); onClose(); }} />
      <MenuSeparator />
      <VisibilityItems chat={chat} actions={actions} onClose={onClose} />
      <MenuSeparator />
      <MenuItem
        label={chat.isFocusPinned ? 'Убрать из Фокуса' : 'Добавить в Фокус'}
        icon={chat.isFocusPinned ? <PinOff size={13} /> : <Pin size={13} />}
        onClick={() => run({ isFocusPinned: !chat.isFocusPinned })}
      />
      <MenuItem label="Статус…" icon={<SlidersHorizontal size={13} />} onClick={() => setView('status')} />
      <MenuItem label="Приоритет…" icon={<Flag size={13} />} onClick={() => setView('priority')} />
      <MenuItem label="Папка…" icon={<Folder size={13} />} onClick={() => setView('folder')} />
      <MenuItem label="Добавить в папку…" icon={<FolderPlus size={13} />} onClick={() => setView('extraFolders')} />
      <MenuItem label="Метки…" icon={<Hash size={13} />} onClick={() => setView('tags')} />
      <MenuItem label="Ярлыки…" icon={<Bookmark size={13} />} onClick={() => setView('labels')} />
      <MenuSeparator />
      {chat.username && (
        <MenuItem
          label="Скопировать ссылку"
          icon={<Copy size={13} />}
          onClick={() => { void navigator.clipboard?.writeText(`https://t.me/${chat.username}`); onClose(); }}
        />
      )}
      <MenuItem
        label={chat.isArchived ? 'Вернуть из архива CRM' : 'В архив CRM'}
        icon={chat.isArchived ? <Undo2 size={13} /> : <Archive size={13} />}
        onClick={() => run({ isArchived: !chat.isArchived })}
        hint="Архив MorganCRM. Сам чат в Telegram не трогаем."
      />
    </div>
  );
}

/**
 * Triage. Excluding a chat is a MorganCRM decision and nothing else: the
 * Telegram chat itself is never archived, muted or left.
 */
function VisibilityItems({ chat, actions, onClose }: { chat: Chat; actions: ChatActions; onClose: () => void }) {
  const set = (visibility: CRMVisibility) => { void actions.setVisibility([chat.id], visibility); onClose(); };
  if (chat.visibility === 'included') {
    return <MenuItem label="Убрать из MorganCRM" icon={<CircleSlash size={13} />} onClick={() => set('excluded')} />;
  }
  if (chat.visibility === 'excluded') {
    return <MenuItem label="Вернуть в MorganCRM" icon={<Undo2 size={13} />} onClick={() => set('included')} />;
  }
  return (
    <>
      <MenuItem label="Добавить в MorganCRM" icon={<Plus size={13} />} onClick={() => set('included')} />
      <MenuItem label="Исключить из MorganCRM" icon={<CircleSlash size={13} />} onClick={() => set('excluded')} />
    </>
  );
}

function VocabularyPicker({ kind, chat, catalog, onToggle }: {
  kind: 'tags' | 'labels';
  chat: Chat;
  catalog: CRMCatalog;
  onToggle: (ids: string[]) => void;
}) {
  const entries = kind === 'tags' ? catalog.tags : catalog.labels;
  const assigned = kind === 'tags' ? chat.tagIDs : chat.labelIDs;
  return (
    <>
      <MenuHeading>{kind === 'tags' ? 'Метки' : 'Ярлыки'}</MenuHeading>
      {entries.length === 0 && <div className="menu-empty">Пока ничего не создано</div>}
      {entries.map((entry) => {
        const chosen = assigned.includes(entry.id);
        return (
          <MenuItem
            key={entry.id}
            label={kind === 'tags' ? vocabularyTitle(entry.title) : entry.title}
            icon={<span className={`dot tone-${entry.color} ${chosen ? 'chosen' : ''}`} />}
            onClick={() => onToggle(chosen ? assigned.filter((id) => id !== entry.id) : [...assigned, entry.id])}
          />
        );
      })}
    </>
  );
}
