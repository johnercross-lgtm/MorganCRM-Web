'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock, Check, Copy, Download, EllipsisVertical, FilePlus2, Pencil, Search, Send, Trash2, X,
} from 'lucide-react';
import { FloatingPanel, MenuItem, MenuSeparator, useAnchoredMenu } from './ui/Menu';
import { ChatAvatar } from './ChatAvatar';
import { rankForwardTargets, readRecentForwardTargets, rememberForwardTargets } from './ForwardDialog';
import { toDate } from '@/lib/crm';
import type { Chat, FocusNote } from '@/lib/types';
import '../app/note-sheet.css';

export function noteHeading(note: Pick<FocusNote, 'title' | 'text'>): string {
  const explicit = note.title?.trim();
  if (explicit) return explicit;
  const firstLine = note.text.split(/\r?\n/).map((part) => part.trim()).find(Boolean);
  return firstLine?.slice(0, 80) || 'Без названия';
}

/** What goes into a chat: the heading in bold-ish caps-free form, then the text. */
export function noteAsMessage(title: string, text: string): string {
  const heading = title.trim();
  return heading ? `${heading}\n\n${text.trim()}` : text.trim();
}

export type SendWhen = { id: string; label: string; hint: string; at?: Date };

/** The quick answers to "when?": now, in an hour, this evening, tomorrow morning, next Monday. */
export function sendPresets(now: Date): SendWhen[] {
  const at = (days: number, hour: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + days);
    date.setHours(hour, 0, 0, 0);
    return date;
  };
  const clock = (date: Date) => date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const day = (date: Date) => date.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' });
  const hour = new Date(now.valueOf() + 60 * 60 * 1000);
  const evening = at(0, 18);
  const tomorrow = at(1, 9);
  const monday = at(((8 - now.getDay()) % 7) || 7, 9);
  const list: SendWhen[] = [{ id: 'now', label: 'Сейчас', hint: 'сразу' }];
  list.push({ id: 'hour', label: 'Через час', hint: clock(hour), at: hour });
  if (evening > now) list.push({ id: 'evening', label: 'Сегодня вечером', hint: clock(evening), at: evening });
  list.push({ id: 'tomorrow', label: 'Завтра утром', hint: `${day(tomorrow)}, ${clock(tomorrow)}`, at: tomorrow });
  list.push({ id: 'monday', label: 'В понедельник', hint: `${day(monday)}, ${clock(monday)}`, at: monday });
  return list;
}

type Props = {
  /** `undefined` opens an empty sheet for a new note. */
  note?: FocusNote;
  chatChoices: Chat[];
  onClose: () => void;
  onCreate: (title: string, text: string) => Promise<void>;
  onUpdate: (id: string, title: string, text: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSend: (chatID: string, text: string, scheduledFor?: string) => Promise<void>;
};

/**
 * A note as a sheet of paper: bold heading, the text, and everything you can
 * do with it — edit, copy, send to any chat now or later, duplicate, save as a
 * file, delete — behind the three dots. A new note opens straight in editing.
 */
export function NoteSheet({ note, chatChoices, onClose, onCreate, onUpdate, onDelete, onSend }: Props) {
  const [current, setCurrent] = useState(note);
  const [editing, setEditing] = useState(!note);
  const [title, setTitle] = useState(note ? noteHeading(note) : '');
  const [body, setBody] = useState(note?.text ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sending, setSending] = useState<{ later: boolean }>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [toast, setToast] = useState('');
  const menu = useAnchoredMenu();
  const area = useRef<HTMLTextAreaElement>(null);

  const flash = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast(''), 2200);
  };

  // The text area grows with what is typed instead of scrolling inside a box.
  useEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.max(180, element.scrollHeight)}px`;
  }, [body, editing]);

  const dirty = editing && (title.trim() !== (current ? noteHeading(current) : '') || body !== (current?.text ?? ''));

  const requestClose = () => {
    if (busy) return;
    if (dirty) { setDiscarding(true); return; }
    onClose();
  };

  const save = async () => {
    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle) { setError('Напишите заголовок.'); return; }
    if (!cleanBody) { setError('Напишите текст заметки.'); return; }
    setBusy(true);
    setError('');
    try {
      if (current) {
        await onUpdate(current.id, cleanTitle, cleanBody);
        setCurrent({ ...current, title: cleanTitle, text: cleanBody, updatedAt: Date.now() });
        setEditing(false);
        flash('Сохранено');
      } else {
        await onCreate(cleanTitle, cleanBody);
        onClose();
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить заметку.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!current) return;
    setBusy(true);
    try {
      await onDelete(current.id);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось удалить заметку.');
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(noteAsMessage(title, body));
      flash('Скопировано');
    } catch { flash('Не удалось скопировать'); }
  };

  const duplicate = async () => {
    if (!current) return;
    setBusy(true);
    try {
      await onCreate(`${noteHeading(current)} (копия)`, current.text);
      flash('Копия создана');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сделать копию.');
    } finally { setBusy(false); }
  };

  const download = () => {
    const blob = new Blob([noteAsMessage(title, body)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(noteHeading({ title, text: body }).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'заметка').slice(0, 60)}.txt`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const updated = toDate(current?.updatedAt);

  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation();
      if (sending) setSending(undefined);
      else if (discarding) setDiscarding(false);
      else if (confirmDelete) setConfirmDelete(false);
      else if (editing && current) { setTitle(noteHeading(current)); setBody(current.text); setEditing(false); setError(''); }
      else requestClose();
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && editing) {
      event.preventDefault();
      void save();
    }
  };

  return (
    <div className="note-sheet-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) requestClose(); }} onKeyDown={keys}>
      <section className="note-sheet" role="dialog" aria-modal="true" aria-label={current ? 'Заметка' : 'Новая заметка'}>
        <header className="note-sheet-bar">
          <span className="note-sheet-meta">
            {current ? (updated ? `Изменена ${updated.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}, ${updated.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : 'Заметка') : 'Новая заметка'}
          </span>
          <span className="note-sheet-actions">
            {!editing && (
              <button type="button" className="note-sheet-button" onClick={() => setEditing(true)}>
                <Pencil size={13} /> Изменить
              </button>
            )}
            {!editing && (
              <button type="button" className="note-sheet-button primary" onClick={() => setSending({ later: false })}>
                <Send size={13} /> Отправить
              </button>
            )}
            {current && (
              <button
                type="button"
                className="note-sheet-icon"
                aria-label="Ещё"
                aria-haspopup="menu"
                aria-expanded={Boolean(menu.at)}
                onClick={(event) => menu.openBelow(event.currentTarget)}
              >
                <EllipsisVertical size={16} />
              </button>
            )}
            <button type="button" className="note-sheet-icon" aria-label="Закрыть" onClick={requestClose}><X size={16} /></button>
          </span>
        </header>

        <div className="note-sheet-scroll">
          <article className="note-paper">
            {editing ? (
              <>
                <input
                  className="note-title-input"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Заголовок"
                  maxLength={160}
                  autoFocus={!current}
                  disabled={busy}
                  aria-label="Заголовок заметки"
                />
                <textarea
                  ref={area}
                  className="note-body-input"
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  placeholder="Пишите здесь…"
                  disabled={busy}
                  autoFocus={Boolean(current)}
                  aria-label="Текст заметки"
                />
              </>
            ) : (
              <>
                <h1 className="note-title">{current ? noteHeading(current) : ''}</h1>
                <div className="note-body">{current?.text}</div>
              </>
            )}
            {error && <p className="note-error" role="status">{error}</p>}
          </article>
        </div>

        {editing && (
          <footer className="note-sheet-foot">
            <span className="note-hint">⌘↵ — сохранить · Esc — отмена</span>
            <button
              type="button"
              className="note-sheet-button"
              disabled={busy}
              onClick={() => {
                if (current) { setTitle(noteHeading(current)); setBody(current.text); setEditing(false); setError(''); }
                else requestClose();
              }}
            >
              Отмена
            </button>
            <button type="button" className="note-sheet-button primary" disabled={busy || !title.trim() || !body.trim()} onClick={() => void save()}>
              <Check size={13} /> {busy ? 'Сохраняю…' : 'Сохранить'}
            </button>
          </footer>
        )}

        {confirmDelete && (
          <div className="note-confirm" role="alertdialog" aria-label="Удалить заметку">
            <p>Удалить «{current ? noteHeading(current) : ''}»? Это нельзя отменить.</p>
            <button type="button" className="note-sheet-button" onClick={() => setConfirmDelete(false)} disabled={busy}>Оставить</button>
            <button type="button" className="note-sheet-button danger" onClick={() => void remove()} disabled={busy}><Trash2 size={13} /> Удалить</button>
          </div>
        )}

        {discarding && (
          <div className="note-confirm" role="alertdialog" aria-label="Закрыть без сохранения">
            <p>Есть несохранённые изменения.</p>
            <button type="button" className="note-sheet-button" onClick={() => setDiscarding(false)}>Продолжить</button>
            <button type="button" className="note-sheet-button danger" onClick={onClose}>Не сохранять</button>
          </div>
        )}

        {toast && <div className="note-toast" role="status">{toast}</div>}

        {sending && (
          <SendNote
            heading={title}
            text={body}
            chatChoices={chatChoices}
            startLater={sending.later}
            onSend={onSend}
            onClose={() => setSending(undefined)}
            onDone={(message) => { setSending(undefined); flash(message); }}
          />
        )}
      </section>

      {menu.at && (
        <FloatingPanel at={menu.at} onClose={menu.close} align="end">
          <div className="menu-panel">
            <MenuItem label="Редактировать" icon={<Pencil size={13} />} onClick={() => { setEditing(true); menu.close(); }} />
            <MenuItem label="Отправить в чат…" icon={<Send size={13} />} onClick={() => { setSending({ later: false }); menu.close(); }} />
            <MenuItem label="Запланировать отправку…" icon={<CalendarClock size={13} />} onClick={() => { setSending({ later: true }); menu.close(); }} />
            <MenuSeparator />
            <MenuItem label="Копировать текст" icon={<Copy size={13} />} onClick={() => { void copy(); menu.close(); }} />
            <MenuItem label="Сделать копию" icon={<FilePlus2 size={13} />} onClick={() => { void duplicate(); menu.close(); }} />
            <MenuItem label="Скачать как .txt" icon={<Download size={13} />} onClick={() => { download(); menu.close(); }} />
            <MenuSeparator />
            <MenuItem label="Удалить" icon={<Trash2 size={13} />} danger onClick={() => { setConfirmDelete(true); menu.close(); }} />
          </div>
        </FloatingPanel>
      )}
    </div>
  );
}

function SendNote({ heading, text, chatChoices, startLater, onSend, onClose, onDone }: {
  heading: string;
  text: string;
  chatChoices: Chat[];
  startLater: boolean;
  onSend: Props['onSend'];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [whenID, setWhenID] = useState(startLater ? 'tomorrow' : 'now');
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recentIDs] = useState(readRecentForwardTargets);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => { search.current?.focus(); }, []);

  const presets = useMemo(() => sendPresets(new Date()), []);
  const results = useMemo(() => rankForwardTargets(chatChoices, query, recentIDs).slice(0, 40), [chatChoices, query, recentIDs]);
  const picked = selected.map((id) => chatChoices.find((chat) => chat.id === id)).filter(Boolean) as Chat[];

  const when: Date | undefined | 'invalid' = (() => {
    if (whenID === 'now') return undefined;
    if (whenID === 'custom') {
      const date = new Date(custom);
      return !custom || Number.isNaN(date.valueOf()) || date <= new Date() ? 'invalid' : date;
    }
    return presets.find((preset) => preset.id === whenID)?.at;
  })();

  const toggle = (id: string) => setSelected((list) => (list.includes(id) ? list.filter((entry) => entry !== id) : [...list, id]));

  const submit = async () => {
    if (!picked.length || busy) return;
    if (when === 'invalid') { setError('Выберите время в будущем.'); return; }
    setBusy(true);
    setError('');
    const message = noteAsMessage(heading, text);
    const failed: string[] = [];
    for (const chat of picked) {
      try { await onSend(chat.id, message, when?.toISOString()); } catch { failed.push(chat.title); }
    }
    setBusy(false);
    if (failed.length) { setError(`Не отправлено: ${failed.join(', ')}`); return; }
    rememberForwardTargets(picked.map((chat) => chat.id));
    onDone(when
      ? `Запланировано на ${when.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
      : picked.length === 1 ? `Отправлено в «${picked[0]!.title}»` : `Отправлено в ${picked.length} чата`);
  };

  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void submit(); }
    else if (event.key === 'Enter' && event.target === search.current && results[0] && query.trim()) {
      event.preventDefault();
      toggle(results[0].id);
      setQuery('');
    }
  };

  return (
    <div className="note-send" role="dialog" aria-label="Отправить заметку" onKeyDown={keys}>
      <div className="note-send-head">
        <strong>{startLater ? 'Запланировать отправку' : 'Отправить заметку'}</strong>
        <button type="button" className="note-sheet-icon" aria-label="Назад" onClick={onClose}><X size={15} /></button>
      </div>

      <label className="note-send-search">
        <Search size={13} />
        <input ref={search} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Кому — имя чата" aria-label="Найти чат" />
      </label>

      {picked.length > 0 && (
        <div className="note-send-picked">
          {picked.map((chat) => (
            <button key={chat.id} type="button" onClick={() => toggle(chat.id)} aria-label={`Убрать «${chat.title}»`}>
              {chat.title} <X size={10} />
            </button>
          ))}
        </div>
      )}

      <ul className="note-send-list">
        {results.map((chat) => (
          <li key={chat.id}>
            <button type="button" className={selected.includes(chat.id) ? 'on' : ''} onClick={() => toggle(chat.id)}>
              <ChatAvatar id={chat.id} title={chat.title} fileID={chat.avatarFileID} className="note-send-avatar" />
              <span>{chat.title}</span>
              {selected.includes(chat.id) && <Check size={13} />}
            </button>
          </li>
        ))}
        {results.length === 0 && <li className="note-send-none">Чат не найден</li>}
      </ul>

      <div className="note-send-when" role="radiogroup" aria-label="Когда отправить">
        {presets.map((preset) => (
          <button key={preset.id} type="button" role="radio" aria-checked={whenID === preset.id} className={whenID === preset.id ? 'on' : ''} onClick={() => setWhenID(preset.id)}>
            <span>{preset.label}</span><small>{preset.hint}</small>
          </button>
        ))}
        <button type="button" role="radio" aria-checked={whenID === 'custom'} className={whenID === 'custom' ? 'on' : ''} onClick={() => setWhenID('custom')}>
          <span>Выбрать время</span><small>дата и время</small>
        </button>
      </div>
      {whenID === 'custom' && (
        <input type="datetime-local" className="note-send-custom" value={custom} onChange={(event) => setCustom(event.target.value)} aria-label="Дата и время отправки" />
      )}

      {error && <p className="note-error" role="status">{error}</p>}

      <div className="note-send-foot">
        <button type="button" className="note-sheet-button" onClick={onClose} disabled={busy}>Назад</button>
        <button type="button" className="note-sheet-button primary" disabled={!picked.length || busy} onClick={() => void submit()}>
          {whenID === 'now' ? <Send size={13} /> : <CalendarClock size={13} />}
          {busy ? 'Отправляю…' : whenID === 'now' ? `Отправить${picked.length ? ` · ${picked.length}` : ''}` : 'Запланировать'}
        </button>
      </div>
    </div>
  );
}
