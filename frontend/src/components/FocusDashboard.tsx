'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlarmClock, ArrowUpRight, CalendarClock, Check, Flag, Folder, GripVertical, Hash,
  MessageCircle, NotebookPen, Pin, Plus, Tag, Trash2, TriangleAlert,
} from 'lucide-react';
import {
  avatarTone, chatFolders, formatDueDate, formatListTime, initials, isOverdue, lookup,
  previewText, statusOf,
} from '@/lib/crm';
import type { Chat, CRMCatalog, CRMTask, FocusData, FocusNote, GoogleCalendarSnapshot } from '@/lib/types';

type WidgetID = 'attention' | 'pins' | 'plan' | 'today' | 'notes';
const DEFAULT_WIDGET_ORDER: WidgetID[] = ['attention', 'pins', 'plan', 'today', 'notes'];
const WIDGET_ORDER_KEY = 'morgancrm.focus.widget-order.v1';

type Props = {
  data?: FocusData;
  calendar?: GoogleCalendarSnapshot;
  catalog: CRMCatalog;
  onOpenChat: (chatID: string) => void;
  onOpenFolder: (folderID: string) => void;
  onToggleTask: (task: CRMTask) => void;
  onCreateWorkspaceNote: (text: string) => Promise<void>;
  onUpdateWorkspaceNote: (noteID: string, text: string) => Promise<void>;
  onDeleteWorkspaceNote: (noteID: string) => Promise<void>;
  onConnectGoogleCalendar: () => void;
};

/**
 * Focus is a workspace, not another chat list. Widget order is personal and
 * persisted locally, while notes and all client classifications stay in CRM.
 */
export function FocusDashboard({
  data, calendar, catalog, onOpenChat, onOpenFolder, onToggleTask,
  onCreateWorkspaceNote, onUpdateWorkspaceNote, onDeleteWorkspaceNote, onConnectGoogleCalendar,
}: Props) {
  const attention = data?.attention ?? [];
  const pins = data?.pins ?? [];
  const clientNotes = data?.notes ?? [];
  const workspaceNotes = data?.workspaceNotes ?? [];
  const todayChats = data?.todayChats ?? [];
  const todayTasks = data?.todayTasks ?? [];
  const openTasks = data?.openTasks ?? [];
  const [widgetOrder, setWidgetOrder] = useState<WidgetID[]>(DEFAULT_WIDGET_ORDER);
  const [dragging, setDragging] = useState<WidgetID>();
  const chatByID = useMemo(
    () => new Map((data?.pinnedChats ?? []).concat(todayChats).map((chat) => [chat.id, chat])),
    [data?.pinnedChats, todayChats],
  );
  const overdue = attention.filter((entry) => entry.kinds.some((kind) => kind.startsWith('overdue')));

  useEffect(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(WIDGET_ORDER_KEY) ?? '[]') as string[];
      const valid = stored.filter((item): item is WidgetID => DEFAULT_WIDGET_ORDER.includes(item as WidgetID));
      setWidgetOrder([...valid, ...DEFAULT_WIDGET_ORDER.filter((item) => !valid.includes(item))]);
    } catch { /* A cleared store restores the considered default order. */ }
  }, []);

  const moveWidget = (target: WidgetID) => {
    if (!dragging || dragging === target) return;
    setWidgetOrder((current) => {
      const next = current.filter((item) => item !== dragging);
      next.splice(next.indexOf(target), 0, dragging);
      try { window.localStorage.setItem(WIDGET_ORDER_KEY, JSON.stringify(next)); } catch { /* persistence is optional */ }
      return next;
    });
    setDragging(undefined);
  };

  const widgets: Record<WidgetID, React.ReactNode> = {
    attention: (
      <>
        <SectionHeading title="Требуют внимания" subtitle="Просроченное, срочное и назначенное на сегодня" count={attention.length} />
        {attention.length ? (
          <div className="attention-list">
            {attention.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`attention-row ${entry.kinds.some((kind) => kind.startsWith('overdue')) ? 'overdue' : ''}`}
                onClick={() => entry.chatID && onOpenChat(entry.chatID)}
                disabled={!entry.chatID}
              >
                <span className="attention-marks">{entry.kindTitles.map((title) => <em key={title}>{title}</em>)}</span>
                <span className="attention-main"><strong>{entry.title}</strong>{entry.detail && <small>{entry.detail}</small>}</span>
                {entry.chatID && <ArrowUpRight size={14} />}
              </button>
            ))}
          </div>
        ) : <EmptyState title="Ничего не просрочено" copy="Срок следующего действия и приоритет задаются в карточке клиента." />}
      </>
    ),
    pins: (
      <>
        <SectionHeading title="В фокусе" subtitle="Закреплённые чаты и папки" count={pins.length} />
        {pins.length ? (
          <div className="pin-grid">
            {pins.map((pin) => {
              const chat = pin.kind === 'chat' ? chatByID.get(pin.objectID) : undefined;
              return (
                <button key={pin.id} type="button" className="pin-card" onClick={() => (pin.kind === 'chat' ? onOpenChat(pin.objectID) : onOpenFolder(pin.objectID))}>
                  <span className="pin-card-top">
                    {pin.kind === 'chat' ? <span className={`chat-avatar avatar-${avatarTone(pin.objectID)}`}>{initials(pin.title)}</span> : <span className="pin-folder-icon"><Folder size={15} /></span>}
                    <Pin size={12} className="pin-mark" />
                  </span>
                  <strong>{pin.title}</strong>
                  {chat ? <><span className="pin-card-preview">{previewText(chat)}</span><ChatRelationships chat={chat} catalog={catalog} compact /></> : <span className="pin-card-preview">Папка MorganCRM</span>}
                </button>
              );
            })}
          </div>
        ) : <EmptyState title="Пока ничего не закреплено" copy="Закрепите чат или папку — они всегда будут здесь." />}
      </>
    ),
    plan: (
      <>
        <SectionHeading title="План дня" subtitle="Задачи со сроком на сегодня" count={todayTasks.length} />
        <CalendarPanel calendar={calendar} onConnect={onConnectGoogleCalendar} />
        {todayTasks.length || openTasks.length ? (
          <div className="task-board">
            {(todayTasks.length ? todayTasks : openTasks.slice(0, 8)).map((task) => (
              <div key={task.id} className={`focus-task ${task.isCompleted ? 'complete' : ''}`}>
                <button type="button" className="task-check" aria-label="Выполнено" onClick={() => onToggleTask(task)}>{task.isCompleted && <Check size={12} />}</button>
                <button type="button" className="task-main" onClick={() => task.chatID && onOpenChat(task.chatID)} disabled={!task.chatID}>
                  <span>{task.title}</span>
                  <small>{task.chatTitle ? `${task.chatTitle} · ` : ''}<em className={isOverdue(task.dueDate) && !task.isCompleted ? 'overdue' : ''}>{formatDueDate(task.dueDate)}</em></small>
                </button>
              </div>
            ))}
          </div>
        ) : <EmptyState title="Задач на сегодня нет" copy="Добавляйте задачи прямо в карточке клиента." />}
      </>
    ),
    today: (
      <>
        <SectionHeading title="Сегодня писали" subtitle="Рабочие диалоги с сегодняшней активностью" count={todayChats.length} />
        {todayChats.length ? (
          <div className="recent-chat-list">
            {todayChats.slice(0, 10).map((chat) => (
              <button key={chat.id} type="button" className="recent-chat" onClick={() => onOpenChat(chat.id)}>
                <span className={`chat-avatar avatar-${avatarTone(chat.id)}`}>{initials(chat.title)}</span>
                <span className="recent-chat-copy"><b>{chat.title}</b><small>{previewText(chat)}</small><ChatRelationships chat={chat} catalog={catalog} /></span>
                <span className="recent-chat-side">{chat.priority !== 'none' && <Flag size={11} className={`priority-${chat.priority}`} />}{chat.unreadCount > 0 && <span className="unread-count">{chat.unreadCount}</span>}<time>{formatListTime(chat.lastMessageAt)}</time></span>
              </button>
            ))}
          </div>
        ) : <EmptyState title="Сегодня тихо" copy="Здесь появятся рабочие чаты с сегодняшними сообщениями." />}
      </>
    ),
    notes: (
      <>
        <SectionHeading title="Заметки" subtitle="Мысли и договорённости на сегодня" count={workspaceNotes.length + clientNotes.length} />
        <WorkspaceNoteComposer onCreate={onCreateWorkspaceNote} />
        {(workspaceNotes.length || clientNotes.length) ? (
          <div className="note-list">
            {workspaceNotes.map((note) => <WorkspaceNote key={note.id} note={note} onSave={onUpdateWorkspaceNote} onDelete={onDeleteWorkspaceNote} />)}
            {clientNotes.map((note) => <ClientNote key={note.id} note={note} onOpenChat={onOpenChat} />)}
          </div>
        ) : <EmptyState title="Заметок пока нет" copy="Добавьте мысль, чтобы она осталась в вашем Фокусе." />}
      </>
    ),
  };

  return (
    <main className="focus-dashboard">
      <div className="focus-heading">
        <div>
          <p className="eyebrow">MORGAN CRM</p>
          <h1>Фокус</h1>
          <p className="focus-subtitle">{overdue.length > 0 ? `${overdue.length} просроченных — начните с них.` : attention.length > 0 ? 'Вот что просит внимания сегодня.' : 'Ничего не горит. Хороший день.'}</p>
        </div>
        <div className="focus-date"><CalendarClock size={15} />{new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}</div>
      </div>

      <div className="focus-metrics">
        <Metric icon={<TriangleAlert size={15} />} label="Требуют внимания" value={attention.length} accent={attention.length > 0} />
        <Metric icon={<MessageCircle size={15} />} label="Непрочитано" value={data?.unreadCount ?? 0} />
        <Metric icon={<AlarmClock size={15} />} label="Задачи на сегодня" value={todayTasks.length} />
        <Metric icon={<Folder size={15} />} label="Рабочих чатов" value={data?.workingChats ?? 0} />
      </div>

      <div className="focus-widget-grid">
        {widgetOrder.map((id) => (
          <section
            key={id}
            className={`focus-widget focus-widget-${id} ${dragging === id ? 'dragging' : ''}`}
            onDragOver={(event) => event.preventDefault()}
            onDrop={() => moveWidget(id)}
          >
            <button type="button" className="focus-widget-handle" draggable aria-label="Переместить блок" title="Перетащите блок" onDragStart={() => setDragging(id)} onDragEnd={() => setDragging(undefined)}><GripVertical size={15} /></button>
            {widgets[id]}
          </section>
        ))}
      </div>
    </main>
  );
}

function ChatRelationships({ chat, catalog, compact = false }: { chat: Chat; catalog: CRMCatalog; compact?: boolean }) {
  const status = statusOf(chat, catalog.statuses);
  const folders = chatFolders(chat, catalog.folders);
  const tags = lookup(catalog.tags, chat.tagIDs);
  const labels = lookup(catalog.labels, chat.labelIDs);
  if (!status && !folders.length && !tags.length && !labels.length) return null;
  return (
    <span className={`chat-relationships ${compact ? 'compact' : ''}`}>
      {status && status.role !== 'none' && <em className={`status-badge tone-${status.color}`}><i className="dot" />{status.title}</em>}
      {folders.slice(0, compact ? 1 : 2).map((folder) => <em key={folder.id} className={`relationship-folder tone-${folder.color}`}><Folder size={10} />{folder.title}</em>)}
      {tags.slice(0, compact ? 1 : 2).map((tag) => <em key={tag.id} className={`relationship-tag tone-${tag.color}`}><Hash size={10} />{tag.title}</em>)}
      {labels.slice(0, compact ? 1 : 2).map((label) => <em key={label.id} className={`relationship-label tone-${label.color}`}><Tag size={10} />{label.title}</em>)}
    </span>
  );
}

function CalendarPanel({ calendar, onConnect }: { calendar?: GoogleCalendarSnapshot; onConnect: () => void }) {
  if (!calendar?.configured) {
    return <div className="calendar-callout"><CalendarClock size={15} /><span><b>Google Calendar</b><small>Для подключения нужны OAuth-настройки Google в локальном backend.</small></span></div>;
  }
  if (!calendar.connected) {
    return <div className="calendar-callout"><CalendarClock size={15} /><span><b>Google Calendar</b><small>Подключите календарь, чтобы увидеть план дня.</small></span><button type="button" onClick={onConnect}>Подключить</button></div>;
  }
  return <div className="calendar-events"><div className="calendar-events-title"><CalendarClock size={14} /><span>Google Calendar</span><small>{calendar.error ?? `${calendar.events.length} на сегодня`}</small></div>{calendar.events.length ? calendar.events.map((event) => <a key={event.id} href={event.htmlLink} target="_blank" rel="noreferrer" className="calendar-event"><time>{event.isAllDay ? 'Весь день' : new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(new Date(event.startsAt))}</time><span>{event.title}</span></a>) : <p>На сегодня событий нет.</p>}</div>;
}

function WorkspaceNoteComposer({ onCreate }: { onCreate: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    const value = text.trim();
    if (!value || saving) return;
    setSaving(true);
    try { await onCreate(value); setText(''); setError(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось сохранить заметку.'); }
    finally { setSaving(false); }
  };
  return <div className="workspace-note-composer"><textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="Напишите заметку…" aria-label="Новая заметка" /><button type="button" onClick={() => void submit()} disabled={!text.trim() || saving}><Plus size={14} />{saving ? 'Сохраняю' : 'Добавить'}</button>{error && <p className="workspace-note-error" role="status">{error}</p>}</div>;
}

function WorkspaceNote({ note, onSave, onDelete }: { note: FocusNote; onSave: (id: string, text: string) => Promise<void>; onDelete: (id: string) => Promise<void> }) {
  const [text, setText] = useState(note.text);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const save = async () => { if (!text.trim()) return; try { await onSave(note.id, text); setError(''); setEditing(false); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось сохранить заметку.'); } };
  const remove = async () => { try { await onDelete(note.id); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось удалить заметку.'); } };
  return <article className="note-card workspace-note"><span className="note-card-top"><NotebookPen size={12} /> Личная заметка</span>{editing ? <textarea value={text} onChange={(event) => setText(event.target.value)} aria-label="Текст заметки" /> : <p>{note.text}</p>}<span className="note-actions">{editing ? <button type="button" onClick={() => void save()}>Сохранить</button> : <button type="button" onClick={() => setEditing(true)}>Изменить</button>}<button type="button" aria-label="Удалить заметку" onClick={() => void remove()}><Trash2 size={12} /></button></span>{error && <p className="workspace-note-error" role="status">{error}</p>}</article>;
}

function ClientNote({ note, onOpenChat }: { note: FocusNote; onOpenChat: (chatID: string) => void }) {
  return <button type="button" className="note-card client-note" onClick={() => note.chatID && onOpenChat(note.chatID)}><span className="note-card-top"><NotebookPen size={12} /> {note.chatTitle ?? 'Заметка клиента'}</span><p>{note.text}</p></button>;
}

function SectionHeading({ title, subtitle, count }: { title: string; subtitle: string; count: number }) {
  return <div className="focus-section-heading"><div><h2>{title}</h2><p>{subtitle}</p></div><span className="section-count">{count}</span></div>;
}

function Metric({ icon, label, value, accent = false }: { icon: React.ReactNode; label: string; value: number | string; accent?: boolean }) {
  return <div className={`focus-metric ${accent ? 'attention' : ''}`}><span className="metric-icon">{icon}</span><span className="metric-label">{label}</span><strong>{value}</strong></div>;
}

function EmptyState({ title, copy }: { title: string; copy: string }) {
  return <div className="empty-state"><strong>{title}</strong><p>{copy}</p></div>;
}
