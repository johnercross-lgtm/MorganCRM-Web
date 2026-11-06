'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Forward, LoaderCircle, Search, X } from 'lucide-react';
import { api } from '@/lib/api';
import { messagePreview, toDate } from '@/lib/crm';
import { ChatAvatar } from './ChatAvatar';
import type { Chat, Message } from '@/lib/types';
import '../app/forward-dialog.css';

const RECENT_KEY = 'morgancrm.forward.recent';
const RECENT_LIMIT = 8;
const LIST_LIMIT = 120;

const LATIN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const CYRILLIC = 'йцукенгшщзхъфывапролджэячсмитьбюё';

/** `dbrnjh` → `виктор` and back: a name typed in the wrong keyboard layout still finds the chat. */
export function switchLayout(text: string): string {
  return [...text.toLowerCase()].map((char) => {
    const latin = LATIN.indexOf(char);
    if (latin >= 0) return CYRILLIC[latin];
    const cyrillic = CYRILLIC.indexOf(char);
    return cyrillic >= 0 ? LATIN[cyrillic] : char;
  }).join('');
}

export function readRecentForwardTargets(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberForwardTargets(chatIDs: string[]) {
  try {
    const next = [...chatIDs, ...readRecentForwardTargets().filter((id) => !chatIDs.includes(id))].slice(0, RECENT_LIMIT);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* Recents are a convenience only. */ }
}

function matchScore(chat: Chat, needles: string[]): number {
  const title = chat.title.toLowerCase();
  const username = (chat.username ?? '').toLowerCase();
  const project = (chat.projectTitle ?? '').toLowerCase();
  let best = 0;
  for (const needle of needles) {
    if (!needle) continue;
    if (title.startsWith(needle)) best = Math.max(best, 100);
    else if (title.split(/[\s·,.()-]+/).some((word) => word.startsWith(needle))) best = Math.max(best, 80);
    else if (title.includes(needle)) best = Math.max(best, 60);
    if (username.startsWith(needle.replace(/^@/, ''))) best = Math.max(best, 70);
    if (project.includes(needle)) best = Math.max(best, 40);
  }
  return best;
}

/**
 * Who to offer, in order. Without a query: the chats forwarded to lately,
 * then pinned, then by last activity — archived chats last. With a query:
 * best name match first, in either keyboard layout.
 */
export function rankForwardTargets(chats: Chat[], query: string, recentIDs: string[], excludeID?: string): Chat[] {
  const pool = chats.filter((chat) => chat.id !== excludeID);
  const activity = (chat: Chat) => toDate(chat.lastMessageAt)?.valueOf() ?? 0;
  const needle = query.trim().toLowerCase();
  if (needle) {
    const needles = [needle, switchLayout(needle)];
    return pool
      .map((chat) => ({ chat, score: matchScore(chat, needles) }))
      .filter((row) => row.score > 0)
      .sort((left, right) => right.score - left.score || activity(right.chat) - activity(left.chat))
      .map((row) => row.chat);
  }
  const recent = new Map(recentIDs.map((id, index) => [id, index]));
  const archived = (chat: Chat) => chat.telegramArchived || chat.isArchived;
  return [...pool].sort((left, right) => {
    const leftRecent = recent.get(left.id) ?? Infinity;
    const rightRecent = recent.get(right.id) ?? Infinity;
    if (leftRecent !== rightRecent) return leftRecent - rightRecent;
    if (archived(left) !== archived(right)) return archived(left) ? 1 : -1;
    if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
    return activity(right) - activity(left);
  });
}

function messagesLabel(count: number): string {
  const tail = count % 10;
  const teen = count % 100 >= 11 && count % 100 <= 14;
  if (tail === 1 && !teen) return `${count} сообщение`;
  if (tail >= 2 && tail <= 4 && !teen) return `${count} сообщения`;
  return `${count} сообщений`;
}

export function chatsLabel(count: number): string {
  const tail = count % 10;
  const teen = count % 100 >= 11 && count % 100 <= 14;
  if (tail === 1 && !teen) return `${count} чат`;
  if (tail >= 2 && tail <= 4 && !teen) return `${count} чата`;
  return `${count} чатов`;
}

type Props = {
  sourceChat: Chat;
  messages: Message[];
  chatChoices: Chat[];
  onClose: () => void;
  /** Called once everything reached its destinations. */
  onForwarded: (destinations: Chat[]) => void;
};

/**
 * Forward in two keystrokes: type a name, Enter picks the chat, Enter again
 * sends. Several chats can be picked (click or Enter on each), with an
 * optional comment and Telegram's "hide the author" option.
 */
export function ForwardDialog({ sourceChat, messages, chatChoices, onClose, onForwarded }: Props) {
  const [chats, setChats] = useState(chatChoices);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [highlight, setHighlight] = useState(0);
  const [navigated, setNavigated] = useState(false);
  const [comment, setComment] = useState('');
  const [hideAuthor, setHideAuthor] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recentIDs] = useState(readRecentForwardTargets);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  // The workspace list can be a filtered lane; ask for every chat once.
  useEffect(() => {
    let alive = true;
    void api.chats('all').then((all) => {
      if (!alive) return;
      setChats((current) => {
        const byID = new Map(current.map((chat) => [chat.id, chat]));
        for (const chat of all) byID.set(chat.id, chat);
        return [...byID.values()];
      });
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => { search.current?.focus(); }, []);

  const byID = useMemo(() => new Map(chats.map((chat) => [chat.id, chat])), [chats]);
  const ranked = useMemo(
    () => rankForwardTargets(chats, query, recentIDs, sourceChat.id).slice(0, LIST_LIMIT),
    [chats, query, recentIDs, sourceChat.id],
  );
  const recents = useMemo(
    () => recentIDs.map((id) => byID.get(id)).filter((chat): chat is Chat => Boolean(chat) && chat!.id !== sourceChat.id).slice(0, 7),
    [byID, recentIDs, sourceChat.id],
  );
  const selectedChats = selected.map((id) => byID.get(id)).filter((chat): chat is Chat => Boolean(chat));

  useEffect(() => { setHighlight(0); }, [query]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${highlight}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [highlight]);

  const toggle = (chatID: string, on?: boolean) => {
    setError('');
    setSelected((current) => {
      const has = current.includes(chatID);
      const want = on ?? !has;
      if (want === has) return current;
      return want ? [...current, chatID] : current.filter((id) => id !== chatID);
    });
  };

  const pickHighlighted = () => {
    const chat = ranked[highlight];
    if (!chat) return;
    toggle(chat.id, query ? true : undefined);
    setQuery('');
    setNavigated(false);
    search.current?.focus();
  };

  const send = async () => {
    if (busy || selectedChats.length === 0) return;
    setBusy(true);
    setError('');
    const messageIDs = [...messages].map((message) => message.id).sort((left, right) => Number(left) - Number(right));
    const done: Chat[] = [];
    const failed: { chat: Chat; reason: string }[] = [];
    for (const chat of selectedChats) {
      try {
        await api.forwardMessages(sourceChat.id, chat.id, messageIDs, {
          comment: comment.trim() || undefined,
          hideAuthor: hideAuthor || undefined,
        });
        done.push(chat);
      } catch (reason) {
        failed.push({ chat, reason: reason instanceof Error ? reason.message : 'Telegram не принял пересылку.' });
      }
    }
    if (done.length) rememberForwardTargets(done.map((chat) => chat.id));
    setBusy(false);
    if (!failed.length) {
      onForwarded(done);
      return;
    }
    // Keep only what still has to go, so a retry does not send twice.
    setSelected(failed.map((row) => row.chat.id));
    if (done.length) setComment('');
    setError(`${done.length ? `Отправлено: ${done.map((chat) => chat.title).join(', ')}. ` : ''}Не ушло в ${failed.map((row) => `«${row.chat.title}»: ${row.reason}`).join('; ')}`);
  };

  const onSearchKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setNavigated(true);
      setHighlight((index) => Math.min(index + 1, Math.max(ranked.length - 1, 0)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setNavigated(true);
      setHighlight((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (event.metaKey || event.ctrlKey) { void send(); return; }
      if (query.trim() || navigated || selected.length === 0) pickHighlighted();
      else void send();
    } else if (event.key === 'Backspace' && !query && selected.length) {
      setSelected((current) => current.slice(0, -1));
    }
  };

  const first = messages[0];
  const firstSender = first ? (first.isOutgoing ? 'Вы' : first.senderName || sourceChat.title) : '';
  const destinationLabel = selectedChats.length === 1 ? `в «${selectedChats[0].title}»` : selectedChats.length > 1 ? `в ${chatsLabel(selectedChats.length)}` : '';

  return (
    <div
      className="forward-backdrop"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        // Esc closes this dialog only, not the quick chat underneath.
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopImmediatePropagation();
        if (!busy) onClose();
      }}
    >
      <section className="forward-dialog" role="dialog" aria-modal="true" aria-labelledby="forward-dialog-title" data-expand="off">
        <header className="forward-head">
          <div>
            <h2 id="forward-dialog-title">Переслать {messagesLabel(messages.length)}</h2>
            <small>из «{sourceChat.title}»</small>
          </div>
          <button type="button" className="forward-close" onClick={onClose} disabled={busy} aria-label="Закрыть"><X size={17} /></button>
        </header>

        {first && (
          <blockquote className="forward-preview">
            <strong>{firstSender}</strong>
            <span>{messagePreview(first)}</span>
            {messages.length > 1 && <em>и ещё {messagesLabel(messages.length - 1)}</em>}
          </blockquote>
        )}

        <label className="forward-search">
          <Search size={15} aria-hidden="true" />
          {selectedChats.map((chat) => (
            <span key={chat.id} className="forward-token">
              {chat.title}
              <button type="button" aria-label={`Убрать ${chat.title}`} onClick={() => toggle(chat.id, false)}><X size={11} /></button>
            </span>
          ))}
          <input
            ref={search}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setNavigated(false); }}
            onKeyDown={onSearchKey}
            placeholder={selectedChats.length ? 'Ещё кому-то…' : 'Кому переслать — начните вводить имя'}
            aria-label="Поиск получателя"
            aria-controls="forward-results"
            aria-activedescendant={ranked[highlight] ? `forward-option-${ranked[highlight].id}` : undefined}
            disabled={busy}
          />
        </label>

        {!query && recents.length > 0 && (
          <div className="forward-recents" aria-label="Недавние получатели">
            {recents.map((chat) => (
              <button
                key={chat.id}
                type="button"
                className={selected.includes(chat.id) ? 'selected' : ''}
                onClick={() => { toggle(chat.id); search.current?.focus(); }}
                title={chat.title}
                disabled={busy}
              >
                <span className="forward-recent-avatar">
                  <ChatAvatar id={chat.id} title={chat.title} fileID={chat.avatarFileID} />
                  {selected.includes(chat.id) && <span className="forward-check"><Check size={10} strokeWidth={3} /></span>}
                </span>
                <span>{chat.title.split(' ')[0]}</span>
              </button>
            ))}
          </div>
        )}

        <ul className="forward-list" id="forward-results" role="listbox" aria-multiselectable="true" ref={list}>
          {ranked.length === 0 ? (
            <li className="forward-empty">Никого не нашёл по «{query}»</li>
          ) : ranked.map((chat, index) => {
            const isSelected = selected.includes(chat.id);
            const meta = [chat.projectTitle, chat.username ? `@${chat.username}` : undefined, chat.telegramArchived || chat.isArchived ? 'в архиве' : undefined].filter(Boolean).join(' · ');
            return (
              <li
                key={chat.id}
                id={`forward-option-${chat.id}`}
                data-index={index}
                role="option"
                aria-selected={isSelected}
                className={`forward-row ${index === highlight ? 'highlighted' : ''} ${isSelected ? 'selected' : ''}`}
                onMouseMove={() => { if (index !== highlight) setHighlight(index); }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => { if (!busy) { toggle(chat.id); search.current?.focus(); } }}
              >
                <ChatAvatar id={chat.id} title={chat.title} fileID={chat.avatarFileID} />
                <span className="forward-row-copy">
                  <strong>{chat.title}</strong>
                  {meta && <small>{meta}</small>}
                </span>
                <span className="forward-row-check" aria-hidden="true">{isSelected && <Check size={12} strokeWidth={3} />}</span>
              </li>
            );
          })}
        </ul>

        <footer className="forward-foot">
          {selectedChats.length > 0 && (
            <input
              className="forward-comment"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void send(); } }}
              placeholder="Комментарий — уйдёт перед пересланным (необязательно)"
              aria-label="Комментарий к пересылке"
              disabled={busy}
            />
          )}
          {error && <p className="forward-error" role="alert">{error}</p>}
          <div className="forward-actions">
            <label className="forward-option" title="Получатель увидит сообщение как ваше, без строки «Переслано от»">
              <input type="checkbox" checked={hideAuthor} onChange={(event) => setHideAuthor(event.target.checked)} disabled={busy} />
              Без автора
            </label>
            <span className="forward-hint">
              {selectedChats.length ? 'Enter — переслать' : 'Enter — выбрать · можно несколько'}
            </span>
            <button type="button" className="forward-send" onClick={() => void send()} disabled={busy || selectedChats.length === 0}>
              {busy ? <LoaderCircle size={15} className="spin" /> : <Forward size={15} />}
              {selectedChats.length ? `Переслать ${destinationLabel}` : 'Выберите получателя'}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
