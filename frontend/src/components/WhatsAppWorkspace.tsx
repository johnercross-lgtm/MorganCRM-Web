'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckCheck, Clock3, FileText, LoaderCircle, LogOut, MessageCircleMore, Search, Send, ShieldAlert, Users } from 'lucide-react';

import { WhatsAppMessage, WhatsAppChat, WhatsAppStatus, mergeMessages, upsertChat, dayTitle, shortTime } from '@/lib/whatsapp';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/whatsapp${path}`, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
    cache: 'no-store',
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: string }).error ?? `Ошибка ${response.status}`);
  return body as T;
}

const mediaURL = (message: WhatsAppMessage) => `/api/whatsapp/chats/${encodeURIComponent(message.chatID)}/media/${encodeURIComponent(message.id)}`;

/** WhatsApp, linked as a device by QR code. A section of its own next to Telegram. */
export function WhatsAppWorkspace() {
  const [status, setStatus] = useState<WhatsAppStatus>({ phase: 'idle' });
  const [chats, setChats] = useState<WhatsAppChat[]>([]);
  const [selected, setSelected] = useState<string>();
  const [messages, setMessages] = useState<WhatsAppMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [query, setQuery] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [bridgeDown, setBridgeDown] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const selectedRef = useRef<string | undefined>(undefined);
  selectedRef.current = selected;

  const loadChats = useCallback(() => {
    void call<WhatsAppChat[]>('/chats').then(setChats).catch(() => undefined);
  }, []);

  // Live updates: one event stream from the bridge.
  useEffect(() => {
    let closed = false;
    const source = new EventSource('/api/whatsapp/events');
    source.onopen = () => { if (!closed) setBridgeDown(false); };
    source.onerror = () => { if (!closed) setBridgeDown(true); };
    source.onmessage = (event) => {
      let data: { type: string; status?: WhatsAppStatus; message?: WhatsAppMessage; chat?: WhatsAppChat; chatID?: string; id?: string; status_?: string };
      try { data = JSON.parse(event.data); } catch { return; }
      if (data.type === 'status' && data.status) {
        setStatus(data.status);
        if (data.status.phase === 'open') loadChats();
      } else if (data.type === 'message' && data.message) {
        const message = data.message;
        if (message.chatID === selectedRef.current) setMessages((current) => mergeMessages(current, [message]));
      } else if (data.type === 'chat' && data.chat) {
        const chat = data.chat;
        setChats((current) => upsertChat(current, chat));
      } else if (data.type === 'status.message') {
        const update = data as unknown as { chatID: string; id: string; status: WhatsAppMessage['status'] };
        setMessages((current) => current.map((message) => (message.chatID === update.chatID && message.id === update.id ? { ...message, status: update.status } : message)));
      } else if (data.type === 'history') {
        loadChats();
      } else if (data.type === 'account') {
        // Another number is now active: the old number's chats must not stay on screen.
        setChats([]); setSelected(undefined); setMessages([]); loadChats();
      }
    };
    return () => { closed = true; source.close(); };
  }, [loadChats]);

  useEffect(() => { if (status.phase === 'open') loadChats(); }, [status.phase, loadChats]);

  const openChat = useCallback(async (jid: string) => {
    setSelected(jid); setMessages([]); setHasMore(false); setError(''); stick.current = true;
    try {
      const page = await call<{ messages: WhatsAppMessage[]; hasMore: boolean }>(`/chats/${encodeURIComponent(jid)}/messages?limit=60`);
      if (selectedRef.current !== jid) return;
      setMessages(page.messages); setHasMore(page.hasMore);
      void call(`/chats/${encodeURIComponent(jid)}/read`, { method: 'POST' }).catch(() => undefined);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось загрузить сообщения.'); }
  }, []);

  const loadOlder = async () => {
    if (!selected || messages.length === 0) return;
    const holder = scroller.current;
    const before = holder?.scrollHeight ?? 0;
    try {
      const page = await call<{ messages: WhatsAppMessage[]; hasMore: boolean }>(`/chats/${encodeURIComponent(selected)}/messages?limit=60&before=${messages[0].id}`);
      stick.current = false;
      setMessages((current) => mergeMessages(page.messages, current)); setHasMore(page.hasMore);
      window.requestAnimationFrame(() => { if (holder) holder.scrollTop = holder.scrollHeight - before; });
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось загрузить историю.'); }
  };

  useEffect(() => {
    const holder = scroller.current;
    if (holder && stick.current) holder.scrollTop = holder.scrollHeight;
  }, [messages]);

  const submit = async () => {
    const value = text.trim();
    if (!selected || !value || sending) return;
    setSending(true); setError('');
    try {
      const sent = await call<WhatsAppMessage>(`/chats/${encodeURIComponent(selected)}/messages`, { method: 'POST', body: JSON.stringify({ text: value }) });
      setText(''); stick.current = true;
      setMessages((current) => mergeMessages(current, [sent]));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось отправить.'); }
    finally { setSending(false); }
  };

  const connect = () => { setError(''); void call<WhatsAppStatus>('/connect', { method: 'POST' }).then(setStatus).catch((reason) => setError(reason.message)); };
  const logout = () => {
    if (!window.confirm('Отключить WhatsApp от Morgan CRM? Сообщения, уже сохранённые здесь, останутся; для нового подключения понадобится QR-код.')) return;
    void call<WhatsAppStatus>('/logout', { method: 'POST' }).then((next) => { setStatus(next); setChats([]); setSelected(undefined); setMessages([]); }).catch((reason) => setError(reason.message));
  };

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return needle ? chats.filter((chat) => chat.name.toLocaleLowerCase().includes(needle) || chat.preview.toLocaleLowerCase().includes(needle)) : chats;
  }, [chats, query]);
  const current = chats.find((chat) => chat.id === selected);

  if (bridgeDown && status.phase === 'idle') {
    return <main className="wa wa-center"><div className="wa-card"><ShieldAlert size={26} /><h1>WhatsApp-мост не отвечает</h1><p>Перезапустите Morgan CRM через launcher: мост стартует вместе с ним. Если в папке <code>whatsapp</code> нет <code>node_modules</code>, выполните там <code>npm install --ignore-scripts</code>.</p></div></main>;
  }

  if (status.phase !== 'open') {
    return (
      <main className="wa wa-center">
        <div className="wa-card">
          <MessageCircleMore size={28} />
          <h1>WhatsApp в Morgan CRM</h1>
          {status.phase === 'qr' && status.qr ? (
            <>
              <div className="wa-qr" dangerouslySetInnerHTML={{ __html: status.qr }} aria-label="QR-код для привязки WhatsApp" role="img" />
              <ol>
                <li>Откройте WhatsApp на телефоне.</li>
                <li>Настройки → Связанные устройства → Привязка устройства.</li>
                <li>Наведите камеру на этот код.</li>
              </ol>
            </>
          ) : status.phase === 'connecting' ? (
            <p className="wa-wait"><LoaderCircle size={16} className="wa-spin" /> Подключаюсь…</p>
          ) : (
            <>
              <p>Привяжите WhatsApp как ещё одно устройство, как WhatsApp Web: переписки появятся здесь рядом с Telegram.</p>
              <p className="wa-risk"><ShieldAlert size={14} /> Это неофициальное подключение. WhatsApp может ограничить или заблокировать номер, особенно при массовых или автоматических рассылках. Пишите вручную и не часто: CRM сама ограничивает частоту отправки.</p>
              <button type="button" className="wa-primary" onClick={connect}>Подключить WhatsApp</button>
            </>
          )}
          {status.error && <p className="wa-error" role="status">{status.error}</p>}
          {error && <p className="wa-error" role="status">{error}</p>}
        </div>
      </main>
    );
  }

  return (
    <main className={`wa wa-split ${selected ? 'chat-open' : ''}`}>
      <aside className="wa-list">
        <header>
          <div><small>WHATSAPP</small><h1>{status.me?.name ?? 'Чаты'}</h1></div>
          <button type="button" className="wa-icon" onClick={logout} title="Отключить WhatsApp" aria-label="Отключить WhatsApp"><LogOut size={15} /></button>
        </header>
        <label className="wa-search"><Search size={14} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск чатов" /></label>
        <div className="wa-chats">
          {filtered.length === 0 && <p className="wa-muted">{chats.length ? 'Ничего не найдено.' : 'Чатов пока нет. После привязки история подгрузится сама.'}</p>}
          {filtered.map((chat) => (
            <button type="button" key={chat.id} className={`wa-chat ${chat.id === selected ? 'active' : ''}`} onClick={() => void openChat(chat.id)}>
              <span className="wa-avatar">{chat.isGroup ? <Users size={16} /> : chat.name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 1).toUpperCase() || '#'}</span>
              <span className="wa-chat-copy"><b>{chat.name}</b><small>{chat.preview || '—'}</small></span>
              <span className="wa-chat-meta">{chat.lastAt > 0 && <time>{dayTitle(chat.lastAt, true)}</time>}{chat.unread > 0 && <em>{chat.unread}</em>}</span>
            </button>
          ))}
        </div>
      </aside>

      <section className="wa-conversation">
        {!current && !selected ? (
          <div className="wa-empty"><MessageCircleMore size={30} /><p>Выберите чат слева</p></div>
        ) : (
          <>
            <header><button type="button" className="wa-back" onClick={() => setSelected(undefined)} aria-label="К списку чатов">‹</button><b>{current?.name ?? 'Чат'}</b>{current?.isGroup && <small>группа</small>}</header>
            <div className="wa-messages" ref={scroller} onScroll={(event) => { const el = event.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
              {hasMore && <button type="button" className="wa-older" onClick={() => void loadOlder()}>Показать более ранние</button>}
              {messages.map((message, index) => {
                const previous = messages[index - 1];
                const newDay = !previous || dayTitle(previous.ts) !== dayTitle(message.ts);
                return (
                  <div key={`${message.chatID}:${message.id}`} className="wa-row">
                    {newDay && <div className="wa-day"><span>{dayTitle(message.ts)}</span></div>}
                    <article className={`wa-bubble ${message.fromMe ? 'out' : 'in'}`}>
                      {!message.fromMe && current?.isGroup && message.senderName && <strong>{message.senderName}</strong>}
                      <Media message={message} />
                      {message.text && <p>{message.text}</p>}
                      <footer>
                        <time>{shortTime(message.ts)}</time>
                        {message.fromMe && (message.status === 'read' ? <CheckCheck size={13} className="read" aria-label="Прочитано" />
                          : message.status === 'delivered' ? <CheckCheck size={13} aria-label="Доставлено" />
                            : message.status === 'pending' ? <Clock3 size={12} aria-label="Отправляется" /> : <Check size={13} aria-label="Отправлено" />)}
                      </footer>
                    </article>
                  </div>
                );
              })}
            </div>
            {error && <p className="wa-error bar" role="alert">{error}</p>}
            <form className="wa-composer" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
              <textarea
                value={text}
                rows={1}
                placeholder="Сообщение"
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); } }}
              />
              <button type="submit" className="wa-send" disabled={!text.trim() || sending} aria-label="Отправить">{sending ? <LoaderCircle size={16} className="wa-spin" /> : <Send size={16} />}</button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}

function Media({ message }: { message: WhatsAppMessage }) {
  const media = message.media;
  if (!media) return null;
  const url = mediaURL(message);
  switch (media.kind) {
    case 'image':
    case 'sticker':
      // eslint-disable-next-line @next/next/no-img-element
      return <img className={`wa-media ${media.kind}`} src={url} alt={message.text || 'Фото'} loading="lazy" />;
    case 'video':
      return <video className="wa-media" src={url} controls preload="none" />;
    case 'voice':
    case 'audio':
      return <audio className="wa-audio" src={url} controls preload="none" />;
    default:
      return <a className="wa-file" href={url} download={media.name || 'файл'}><FileText size={16} />{media.name || 'Файл'}</a>;
  }
}
