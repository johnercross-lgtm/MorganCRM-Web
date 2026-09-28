'use client';

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Hash, MessageSquareText, Search, SquarePen, X } from 'lucide-react';
import { formatDateTime, initials } from '@/lib/crm';
import type { Chat, MessagePage } from '@/lib/types';

type Result =
  | { key: string; kind: 'chat'; chat: Chat }
  | { key: string; kind: 'message'; chat: Chat; messageID: string; text: string; sender: string; date: string | number };

export function WorkspaceCommandOverlay({
  mode, chats, pages, onClose, onOpenChat,
}: {
  mode: 'search' | 'new-chat';
  chats: Chat[];
  pages: Record<string, MessagePage>;
  onClose: () => void;
  onOpenChat: (chatID: string, messageID?: string) => void;
}) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query.trim().toLocaleLowerCase());
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo<Result[]>(() => {
    const needle = deferredQuery;
    const matchingChats = chats
      .filter((chat) => !needle || [chat.title, chat.username, chat.preview, chat.projectTitle]
        .some((value) => value?.toLocaleLowerCase().includes(needle)))
      .slice(0, mode === 'new-chat' ? 12 : 8)
      .map((chat): Result => ({ key: `chat:${chat.id}`, kind: 'chat', chat }));

    if (mode === 'new-chat' || needle.length < 2) return matchingChats;
    const byID = new Map(chats.map((chat) => [chat.id, chat]));
    const matchingMessages: Result[] = [];
    for (const [chatID, page] of Object.entries(pages)) {
      const chat = byID.get(chatID);
      if (!chat || !page) continue;
      for (const message of page.messages) {
        if (!message.text.toLocaleLowerCase().includes(needle)) continue;
        matchingMessages.push({
          key: `message:${chatID}:${message.id}`,
          kind: 'message',
          chat,
          messageID: message.id,
          text: message.text,
          sender: message.senderName || (message.isOutgoing ? 'Вы' : chat.title),
          date: message.date,
        });
        if (matchingMessages.length === 10) break;
      }
      if (matchingMessages.length === 10) break;
    }
    return [...matchingChats, ...matchingMessages];
  }, [chats, deferredQuery, mode, pages]);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => { setActiveIndex(0); }, [deferredQuery]);

  const open = (result?: Result) => {
    if (!result) return;
    onOpenChat(result.chat.id, result.kind === 'message' ? result.messageID : undefined);
    onClose();
  };

  return (
    <div className="workspace-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-labelledby="command-palette-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
          if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex((index) => Math.min(index + 1, results.length - 1)); }
          if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((index) => Math.max(index - 1, 0)); }
          if (event.key === 'Enter') { event.preventDefault(); open(results[activeIndex]); }
        }}
      >
        <header>
          <span className="command-icon">{mode === 'search' ? <Search size={18} /> : <SquarePen size={18} />}</span>
          <div>
            <h2 id="command-palette-title">{mode === 'search' ? 'Поиск по Morgan CRM' : 'Новый диалог'}</h2>
            <p>{mode === 'search' ? 'Клиенты, проекты, чаты и загруженные сообщения' : 'Найдите контакт среди доступных Telegram-диалогов'}</p>
          </div>
          <button type="button" className="overlay-close" onClick={onClose} aria-label="Закрыть"><X size={17} /></button>
        </header>
        <label className="command-input">
          <Search size={17} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={mode === 'search' ? 'Введите запрос…' : 'Имя, username или название чата…'}
            aria-label={mode === 'search' ? 'Глобальный поиск' : 'Поиск адресата'}
          />
          <kbd>esc</kbd>
        </label>
        <div className="command-results" role="listbox" aria-label="Результаты">
          {results.length === 0 ? <div className="command-empty">Ничего не найдено</div> : results.map((result, index) => (
            <button
              key={result.key}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              className={`command-result ${index === activeIndex ? 'active' : ''}`}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => open(result)}
            >
              <span className="command-avatar">{result.kind === 'chat' ? initials(result.chat.title) : <MessageSquareText size={15} />}</span>
              <span className="command-copy">
                <strong>{result.kind === 'chat' ? result.chat.title : result.sender}</strong>
                <small>{result.kind === 'chat' ? (result.chat.projectTitle || result.chat.preview || 'Telegram') : result.text}</small>
              </span>
              <span className="command-meta">
                {result.kind === 'message' ? formatDateTime(result.date) : result.chat.username ? `@${result.chat.username}` : <Hash size={12} />}
              </span>
            </button>
          ))}
        </div>
        <footer><span><kbd>↑</kbd><kbd>↓</kbd> выбор</span><span><kbd>enter</kbd> открыть</span></footer>
      </section>
    </div>
  );
}
