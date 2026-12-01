'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft, ChevronRight, CornerUpLeft, Download, ExternalLink, FileText, Film, LoaderCircle, Mic, Music, Search, Users, X, Link2,
} from 'lucide-react';

import { ChatAvatar } from './ChatAvatar';
import { api } from '@/lib/api';
import { formatSize } from '@/lib/agents';
import { formatDateTime } from '@/lib/crm';
import { extractLinks, hostOf, MATERIAL_TABS, type MaterialTab } from '@/lib/materials';
import type { CommonGroup, Message, SharedCounts, SharedKind } from '@/lib/types';
import '../app/materials.css';

type Loaded = { items: Message[]; cursor?: string; done: boolean; loading: boolean; error?: string };
const EMPTY: Loaded = { items: [], done: false, loading: false };

/**
 * What a chat has been sending, by kind: media, files, music, voice notes, links, and the groups the
 * two of you share. Like the «info» sheet of Telegram, so none of it has to be scrolled for in the chat.
 */
export function ChatMaterials({ chatID, title, canHaveGroups, onClose, onJump, onOpenChat }: {
  chatID: string;
  title: string;
  canHaveGroups: boolean;
  onClose: () => void;
  onJump: (messageID: string) => void;
  onOpenChat: (chatID: string) => void;
}) {
  const [tab, setTab] = useState<MaterialTab>('media');
  const [counts, setCounts] = useState<SharedCounts>();
  const [lists, setLists] = useState<Partial<Record<SharedKind, Loaded>>>({});
  const [groups, setGroups] = useState<{ items: CommonGroup[]; loading: boolean; error?: string }>();
  const [query, setQuery] = useState('');
  const [viewer, setViewer] = useState<number>();
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => api.sharedCounts(chatID)).then((next) => { if (active) setCounts(next); }).catch(() => undefined);
    return () => { active = false; };
  }, [chatID]);

  const load = useCallback(async (kind: SharedKind) => {
    let cursor: string | undefined;
    let skip = false;
    setLists((current) => {
      const existing = current[kind] ?? EMPTY;
      if (existing.loading || existing.done) { skip = true; return current; }
      cursor = existing.cursor;
      return { ...current, [kind]: { ...existing, loading: true, error: undefined } };
    });
    await Promise.resolve();
    if (skip) return;
    try {
      const page = await api.sharedMessages(chatID, kind, cursor);
      setLists((current) => {
        const existing = current[kind] ?? EMPTY;
        const seen = new Set(existing.items.map((item) => item.id));
        return { ...current, [kind]: { items: [...existing.items, ...page.messages.filter((item) => !seen.has(item.id))], cursor: page.nextCursor, done: !page.nextCursor || page.messages.length === 0, loading: false } };
      });
    } catch (reason) {
      setLists((current) => ({ ...current, [kind]: { ...(current[kind] ?? EMPTY), loading: false, error: reason instanceof Error ? reason.message : 'Не удалось загрузить.' } }));
    }
  }, [chatID]);

  useEffect(() => {
    setQuery(''); setViewer(undefined);
    if (tab === 'groups') {
      if (groups) return;
      setGroups({ items: [], loading: true });
      void Promise.resolve().then(() => api.commonGroups(chatID))
        .then((result) => setGroups({ items: result.groups, loading: false }))
        .catch((reason) => setGroups({ items: [], loading: false, error: reason instanceof Error ? reason.message : 'Не удалось загрузить.' }));
      return;
    }
    if (!lists[tab]) void load(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { if (viewer !== undefined) setViewer(undefined); else onClose(); } };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose, viewer]);

  const current = tab === 'groups' ? undefined : (lists[tab] ?? EMPTY);
  const needle = query.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!current) return [];
    if (!needle) return current.items;
    return current.items.filter((message) => `${message.media?.name ?? ''} ${message.text}`.toLowerCase().includes(needle));
  }, [current, needle]);
  const viewable = useMemo(() => (tab === 'media' ? visible.filter((message) => message.media?.fileID) : []), [tab, visible]);

  const tabCount = (id: MaterialTab): number | undefined => {
    if (!counts) return undefined;
    return id === 'groups' ? counts.groups : counts[id];
  };
  const tabs = MATERIAL_TABS.filter((entry) => {
    if (entry.id === 'groups') return canHaveGroups && (counts?.groups ?? 0) > 0;
    if (entry.id === 'gifs') return (counts?.gifs ?? 0) > 0;
    return true;
  });

  // A short first page may not fill the panel, and then there is nothing to scroll to ask for more.
  useEffect(() => {
    const holder = scroller.current;
    if (!holder || tab === 'groups' || !current || current.done || current.loading || current.error || current.items.length === 0) return;
    if (holder.scrollHeight <= holder.clientHeight + 24) void load(tab);
  }, [tab, current, load]);

  const onScroll = () => {
    const holder = scroller.current;
    if (!holder || !current || current.done || current.loading || tab === 'groups') return;
    if (holder.scrollHeight - holder.scrollTop - holder.clientHeight < 240) void load(tab);
  };

  const jump = (message: Message) => { onJump(message.id); };

  return (
    <aside className="materials" role="dialog" aria-label="Материалы чата">
      <header>
        <div><small>МАТЕРИАЛЫ</small><b title={title}>{title}</b></div>
        <button type="button" onClick={onClose} aria-label="Закрыть"><X size={16} /></button>
      </header>

      <div className="materials-tabs" role="tablist" aria-label="Тип материалов">
        {tabs.map((entry) => {
          const count = tabCount(entry.id);
          return (
            <button type="button" role="tab" aria-selected={tab === entry.id} key={entry.id} className={tab === entry.id ? 'on' : ''} onClick={() => setTab(entry.id)}>
              {entry.title}{count !== undefined && count > 0 && <em>{count}</em>}
            </button>
          );
        })}
      </div>

      {tab !== 'media' && tab !== 'groups' && (
        <label className="materials-search"><Search size={13} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tab === 'links' ? 'Найти ссылку' : 'Найти по названию'} aria-label="Поиск" /></label>
      )}

      <div className="materials-body" ref={scroller} onScroll={onScroll}>
        {tab === 'groups' ? (
          <GroupsList state={groups} onOpen={(id) => { onOpenChat(id); onClose(); }} />
        ) : (
          <>
            {tab === 'media' && (
              <div className="materials-grid">
                {visible.map((message) => {
                  const media = message.media;
                  const index = viewable.findIndex((item) => item.id === message.id);
                  if (!media?.fileID) return null;
                  const isVideo = media.kind === 'video';
                  return (
                    <button type="button" key={message.id} className="materials-tile" onClick={() => setViewer(index)} title={formatDateTime(message.date)}>
                      {isVideo
                        ? <span className="materials-video"><Film size={20} />{media.duration ? <em>{clock(media.duration)}</em> : null}</span>
                        // eslint-disable-next-line @next/next/no-img-element
                        : <img src={api.mediaURL(media.fileID)} alt="" loading="lazy" />}
                    </button>
                  );
                })}
              </div>
            )}

            {tab === 'gifs' && (
              <div className="materials-grid">
                {visible.map((message) => message.media?.fileID && (
                  <button type="button" key={message.id} className="materials-tile" onClick={() => jump(message)} title="К сообщению">
                    <span className="materials-video"><Film size={20} /></span>
                  </button>
                ))}
              </div>
            )}

            {tab === 'files' && visible.map((message) => (
              <Row key={message.id} icon={<FileText size={18} />} title={message.media?.name || 'Файл'} sub={`${message.media?.size ? `${formatSize(message.media.size)} · ` : ''}${formatDateTime(message.date)}`}
                action={message.media?.fileID ? <a href={api.mediaURL(message.media.fileID)} download={message.media.name || 'file'} aria-label="Скачать" title="Скачать"><Download size={14} /></a> : undefined} onJump={() => jump(message)} />
            ))}

            {tab === 'music' && visible.map((message) => (
              <div className="materials-audio" key={message.id}>
                <Row icon={<Music size={18} />} title={message.media?.name || 'Аудио'} sub={`${message.media?.size ? `${formatSize(message.media.size)} · ` : ''}${formatDateTime(message.date)}`}
                  action={message.media?.fileID ? <a href={api.mediaURL(message.media.fileID)} download={message.media.name || 'audio'} aria-label="Скачать" title="Скачать"><Download size={14} /></a> : undefined} onJump={() => jump(message)} />
                {message.media?.fileID && <audio controls preload="none" src={api.mediaURL(message.media.fileID)} />}
              </div>
            ))}

            {tab === 'voice' && visible.map((message) => (
              <div className="materials-audio" key={message.id}>
                <Row icon={message.media?.kind === 'videoNote' || message.media?.kind === 'video_note' ? <Film size={18} /> : <Mic size={18} />}
                  title={message.isOutgoing ? 'Вы' : (message.senderName || 'Собеседник')}
                  sub={`${message.media?.duration ? `${clock(message.media.duration)} · ` : ''}${formatDateTime(message.date)}`}
                  action={message.media?.fileID ? <a href={api.mediaURL(message.media.fileID)} download aria-label="Скачать" title="Скачать"><Download size={14} /></a> : undefined} onJump={() => jump(message)} />
                {message.media?.fileID && (message.media.kind === 'voice'
                  ? <audio controls preload="none" src={api.mediaURL(message.media.fileID)} />
                  : null)}
              </div>
            ))}

            {tab === 'links' && visible.flatMap((message) => extractLinks(message.text).map((link, index) => (
              <a className="materials-link" key={`${message.id}:${index}`} href={link} target="_blank" rel="noopener noreferrer">
                <span className="materials-favicon"><Link2 size={15} /></span>
                <span className="materials-link-copy">
                  <b>{hostOf(link)}</b>
                  <small>{link}</small>
                  <i>{formatDateTime(message.date)}</i>
                </span>
                <button type="button" className="materials-jump" onClick={(event) => { event.preventDefault(); event.stopPropagation(); jump(message); }} title="К сообщению" aria-label="К сообщению"><CornerUpLeft size={13} /></button>
              </a>
            )))}

            {current?.loading && <p className="materials-state"><LoaderCircle size={14} className="materials-spin" /> Загружаю…</p>}
            {current?.error && <p className="materials-state error" role="alert">{current.error} <button type="button" onClick={() => void load(tab)}>Повторить</button></p>}
            {current && !current.loading && !current.error && visible.length === 0 && (
              <p className="materials-state">{needle ? 'Ничего не найдено среди загруженного.' : 'Здесь пока ничего нет.'}</p>
            )}
            {current && !current.loading && !current.done && visible.length > 0 && (
              <button type="button" className="materials-more" onClick={() => void load(tab)}>Показать ещё</button>
            )}
          </>
        )}
      </div>

      {viewer !== undefined && viewable[viewer] && (
        <Viewer items={viewable} index={viewer} onIndex={setViewer} onClose={() => setViewer(undefined)} onJump={(message) => { setViewer(undefined); jump(message); }} />
      )}
    </aside>
  );
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

function Row({ icon, title, sub, action, onJump }: { icon: React.ReactNode; title: string; sub: string; action?: React.ReactNode; onJump: () => void }) {
  return (
    <div className="materials-row">
      <span className="materials-icon">{icon}</span>
      <span className="materials-copy"><b title={title}>{title}</b><small>{sub}</small></span>
      <span className="materials-actions">
        {action}
        <button type="button" onClick={onJump} title="К сообщению" aria-label="К сообщению"><CornerUpLeft size={14} /></button>
      </span>
    </div>
  );
}

function GroupsList({ state, onOpen }: { state?: { items: CommonGroup[]; loading: boolean; error?: string }; onOpen: (chatID: string) => void }) {
  if (!state || state.loading) return <p className="materials-state"><LoaderCircle size={14} className="materials-spin" /> Загружаю…</p>;
  if (state.error) return <p className="materials-state error" role="alert">{state.error}</p>;
  if (state.items.length === 0) return <p className="materials-state">Общих групп нет.</p>;
  return (
    <>
      {state.items.map((group) => (
        <button type="button" className="materials-group" key={group.id} onClick={() => onOpen(group.id)}>
          <ChatAvatar id={group.id} title={group.title} fileID={group.avatarFileID} />
          <span><b>{group.title}</b></span>
          <Users size={14} />
        </button>
      ))}
    </>
  );
}

/** A photo or video full-size, with arrows through the loaded media. */
function Viewer({ items, index, onIndex, onClose, onJump }: { items: Message[]; index: number; onIndex: (next: number) => void; onClose: () => void; onJump: (message: Message) => void }) {
  const message = items[index];
  const media = message.media!;
  const url = api.mediaURL((media.fullFileID ?? media.fileID)!);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
      if (event.key === 'ArrowRight' && index < items.length - 1) onIndex(index + 1);
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  }, [index, items.length, onIndex]);
  return (
    <div className="materials-viewer" role="dialog" aria-label="Просмотр" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="materials-viewer-bar">
        <span>{formatDateTime(message.date)} · {index + 1} из {items.length}</span>
        <span>
          <a href={url} download={media.name || 'media'} aria-label="Скачать" title="Скачать"><Download size={16} /></a>
          <a href={url} target="_blank" rel="noopener noreferrer" aria-label="Открыть отдельно" title="Открыть отдельно"><ExternalLink size={16} /></a>
          <button type="button" onClick={() => onJump(message)} title="К сообщению" aria-label="К сообщению"><CornerUpLeft size={16} /></button>
          <button type="button" onClick={onClose} aria-label="Закрыть"><X size={18} /></button>
        </span>
      </div>
      {index > 0 && <button type="button" className="materials-nav prev" onClick={() => onIndex(index - 1)} aria-label="Предыдущее"><ChevronLeft size={26} /></button>}
      {index < items.length - 1 && <button type="button" className="materials-nav next" onClick={() => onIndex(index + 1)} aria-label="Следующее"><ChevronRight size={26} /></button>}
      <div className="materials-stage">
        {media.kind === 'video'
          ? <video key={message.id} src={url} controls autoPlay />
          // eslint-disable-next-line @next/next/no-img-element
          : <img key={message.id} src={url} alt={message.text || 'Фото'} />}
      </div>
      {message.text && <p className="materials-caption">{message.text}</p>}
    </div>
  );
}

