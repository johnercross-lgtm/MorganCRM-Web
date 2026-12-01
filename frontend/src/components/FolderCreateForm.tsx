'use client';

import { useEffect, useMemo, useState } from 'react';
import { MessageSquareText, X } from 'lucide-react';

import { api } from '@/lib/api';
import { createAgentProjectForChat, createCrmFolderForChat } from '@/lib/project-flow';
import { crmFolderNameFromChat, searchChats } from '@/lib/project-names';
import type { Chat, CRMCatalog } from '@/lib/types';
import '../app/folder-create.css';

type Props = {
  chats: Chat[];
  parentID?: string;
  placeholder: string;
  createFolder: (title: string, parentID?: string) => Promise<CRMCatalog>;
  /** Without it the form is the plain «name → create» one. */
  patchChat?: (chatID: string, patch: Record<string, unknown>) => Promise<void>;
  folderTitles?: string[];
  onDone: () => void;
  onCancel: () => void;
};

/**
 * New folder: type a name, or pick a dialog and the folder takes its name. The dialog can be filed
 * into the folder at once, and an Agents project folder can be made for it in the same step.
 */
export function FolderCreateForm({ chats, parentID, placeholder, createFolder, patchChat, folderTitles, onDone, onCancel }: Props) {
  const [title, setTitle] = useState('');
  const [chat, setChat] = useState<Chat>();
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [fileChat, setFileChat] = useState(true);
  const [withAgents, setWithAgents] = useState(false);
  const [agentsAvailable, setAgentsAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    // The Agents folder is only reachable from the local window; elsewhere the option is not offered.
    api.agentsOverview().then(() => { if (active) setAgentsAvailable(true); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  const found = useMemo(() => searchChats(chats.filter((item) => !item.isArchived), query, 7), [chats, query]);
  const choose = (next: Chat) => { setChat(next); setTitle(crmFolderNameFromChat(next)); setPicking(false); setQuery(''); };

  const submit = async () => {
    const name = title.trim();
    if (!name || busy) return;
    setBusy(true); setError('');
    try {
      if (chat && patchChat && fileChat) await createCrmFolderForChat(chat, name, parentID, createFolder, patchChat);
      else if (parentID) await createFolder(name, parentID);
      else await createFolder(name);
      if (chat && patchChat && withAgents) await createAgentProjectForChat(chat, patchChat, [...(folderTitles ?? []), name]);
      onDone();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось создать папку.');
      setBusy(false);
    }
  };

  return (
    <form className="fcf" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className="fcf-row">
        <input autoFocus value={title} placeholder={placeholder} aria-label={placeholder} onChange={(event) => setTitle(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') onCancel(); }} />
        {patchChat && <button type="button" className={`fcf-pick ${picking ? 'on' : ''}`} onClick={() => setPicking((value) => !value)} title="Взять название из диалога" aria-label="Из диалога"><MessageSquareText size={14} /></button>}
        <button type="submit" disabled={!title.trim() || busy}>{busy ? '…' : 'Создать'}</button>
        <button type="button" className="ghost" onClick={onCancel}>Отмена</button>
      </div>

      {picking && patchChat && (
        <div className="fcf-picker" role="listbox" aria-label="Диалоги">
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти диалог…" aria-label="Найти диалог" autoFocus />
          {found.map((item) => (
            <button type="button" role="option" aria-selected={chat?.id === item.id} key={item.id} onClick={() => choose(item)}>
              <b>{item.title}</b>
              <small>{item.projectTitle ? `в папке ${item.projectTitle}` : 'без папки'}{item.agentProject ? ' · есть проект агентов' : ''}</small>
            </button>
          ))}
          {found.length === 0 && <p>Ничего не найдено.</p>}
        </div>
      )}

      {chat && patchChat && (
        <div className="fcf-chat">
          <span><MessageSquareText size={12} /> {chat.title}</span>
          <button type="button" onClick={() => setChat(undefined)} aria-label="Убрать диалог"><X size={12} /></button>
          <label><input type="checkbox" checked={fileChat} onChange={(event) => setFileChat(event.target.checked)} />Добавить диалог в эту папку</label>
          {agentsAvailable && <label><input type="checkbox" checked={withAgents} onChange={(event) => setWithAgents(event.target.checked)} />Создать и папку проекта агентов</label>}
        </div>
      )}
      {error && <p className="fcf-error" role="alert">{error}</p>}
    </form>
  );
}
