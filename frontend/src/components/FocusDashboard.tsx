'use client';

import { useMemo, useState } from 'react';
import {
  AlarmClock, ArrowUpRight, CalendarClock, Check, Flag, Folder, Hash,
  MessageCircle, NotebookPen, Pin, Plus, Tag, Trash2, TriangleAlert,
} from 'lucide-react';
import {
  avatarTone, chatFolders, formatDueDate, formatListTime, initials, isOverdue, lookup,
  previewText, statusOf, vocabularyTitle,
} from '@/lib/crm';
import { ChatAvatar } from './ChatAvatar';
import type { Chat, CRMCatalog, CRMTask, FocusData, FocusNote, GoogleCalendarSnapshot } from '@/lib/types';


type Props = {
  data?: FocusData;
  calendar?: GoogleCalendarSnapshot;
  catalog: CRMCatalog;
  onOpenChat: (chatID: string) => void;
  onOpenQuickChat: (chatID: string) => void;
  onOpenFolder: (folderID: string) => void;
  onToggleTask: (task: CRMTask) => void;
  onCreateWorkspaceNote: (title: string, text: string) => Promise<void>;
  onUpdateWorkspaceNote: (noteID: string, title: string, text: string) => Promise<void>;
  onDeleteWorkspaceNote: (noteID: string) => Promise<void>;
  onConnectGoogleCalendar: () => void;
};

/**
 * Focus is a workspace, not another chat list. Widget order is personal and
 * persisted locally, while notes and all client classifications stay in CRM.
 */
export function FocusDashboard({
  data, calendar, catalog, onOpenChat, onOpenQuickChat, onOpenFolder, onToggleTask,
  onCreateWorkspaceNote, onUpdateWorkspaceNote, onDeleteWorkspaceNote, onConnectGoogleCalendar,
}: Props) {
  const attention = data?.attention ?? [];
  const pins = data?.pins ?? [];
  const workspaceNotes = data?.workspaceNotes ?? [];
  const todayChats = data?.todayChats ?? [];
  const todayTasks = data?.todayTasks ?? [];
  const openTasks = data?.openTasks ?? [];
  const scheduledMessages = data?.scheduledMessages ?? [];

  const chatByID = useMemo(
    () => new Map((data?.pinnedChats ?? []).concat(todayChats).map((chat) => [chat.id, chat])),
    [data?.pinnedChats, todayChats],
  );

  const overdue = attention.filter((entry) =>
    entry.kinds.some((kind) => kind.startsWith('overdue'))
  );

  const todayTaskIDs = new Set(todayTasks.map((task) => task.id));
  const laterTasks = openTasks.filter((task) => !todayTaskIDs.has(task.id));

  const taskPreview = todayTasks.length
    ? todayTasks.slice(0, 5)
    : openTasks.slice(0, 5);

  return (
    <main className="focus-dashboard focus-bento-dashboard">
      <header className="focus-bento-heading">
        <div>
          <p className="eyebrow">MORGAN CRM</p>
          <h1>Фокус</h1>
          <p>
            {overdue.length > 0
              ? `${overdue.length} просроченных — начните с них.`
              : attention.length > 0
                ? 'Вот что просит внимания сегодня.'
                : 'Ничего не горит. Хороший день.'}
          </p>
        </div>

        <div className="focus-bento-date">
          <CalendarClock size={15} />
          {new Intl.DateTimeFormat('ru-RU', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          }).format(new Date())}
        </div>
      </header>

      <div className="focus-bento-grid">

        <section className="focus-bento-card focus-bento-calendar">
          <BentoHeader
            title="Календарь"
            subtitle="MyChatBot · Google Calendar"
          />

          <MiniMonthCalendar />

          <div className="bento-calendar-agenda">
            <CalendarPanel
              calendar={calendar}
              onConnect={onConnectGoogleCalendar}
            />
          </div>
        </section>

        <section className="focus-bento-card focus-bento-today">
          <BentoHeader
            title="Сегодня писали"
            subtitle="Активные рабочие диалоги"
            count={todayChats.length}
          />

          {todayChats.length ? (
            <div className="recent-chat-list bento-chat-list">
              {todayChats.map((chat) => (
                <button
                  key={chat.id}
                  type="button"
                  className="recent-chat"
                  onClick={() => onOpenQuickChat(chat.id)}
                >
                  <ChatAvatar
                    id={chat.id}
                    title={chat.title}
                    fileID={chat.avatarFileID}
                  />

                  <span className="recent-chat-copy">
                    <b>{chat.title}</b>
                    <small>{previewText(chat)}</small>
                    <ChatRelationships
                      chat={chat}
                      catalog={catalog}
                    />
                  </span>

                  <span className="recent-chat-side">
                    {chat.hasScheduledMessages && (
                      <span
                        className="meta-icon scheduled"
                        title="Есть отложенное сообщение"
                        aria-label="Есть отложенное сообщение"
                      >
                        ✈
                      </span>
                    )}

                    {chat.priority !== 'none' && (
                      <Flag
                        size={11}
                        className={`priority-${chat.priority}`}
                      />
                    )}

                    {chat.unreadCount > 0 && (
                      <span className="unread-count">
                        {chat.unreadCount}
                      </span>
                    )}

                    <time>
                      {formatListTime(chat.lastMessageAt)}
                    </time>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              title="Сегодня тихо"
              copy="Здесь появятся рабочие чаты с сегодняшними сообщениями."
            />
          )}
        </section>

        <section className="focus-bento-card focus-bento-notes">
          <BentoHeader
            title="Заметки"
            subtitle="Личные заметки"
          />

          <WorkspaceNotesWidget
            notes={workspaceNotes}
            onCreate={onCreateWorkspaceNote}
            onUpdate={onUpdateWorkspaceNote}
            onDelete={onDeleteWorkspaceNote}
          />
        </section>

        <section className="focus-bento-card focus-bento-priority">
          <BentoHeader
            title="Приоритет"
            subtitle="Что требует внимания"
            count={attention.length}
          />

          {attention.length ? (
            <div className="attention-list bento-attention-list">
              {attention.slice(0, 4).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={`attention-row ${
                    entry.kinds.some((kind) =>
                      kind.startsWith('overdue')
                    )
                      ? 'overdue'
                      : ''
                  }`}
                  onClick={() =>
                    entry.chatID && onOpenChat(entry.chatID)
                  }
                  disabled={!entry.chatID}
                >
                  <span className="attention-main">
                    <strong>{entry.title}</strong>
                    {entry.detail && (
                      <small>{entry.detail}</small>
                    )}
                  </span>

                  {entry.chatID && (
                    <ArrowUpRight size={13} />
                  )}
                </button>
              ))}
            </div>
          ) : (
            <div className="bento-soft-empty">
              Всё спокойно
            </div>
          )}
        </section>

        <aside className="focus-bento-metrics">
          <Metric
            icon={<TriangleAlert size={17} />}
            label="Внимание"
            value={attention.length}
            accent={attention.length > 0}
          />

          <Metric
            icon={<MessageCircle size={17} />}
            label="Непрочитано"
            value={data?.unreadCount ?? 0}
          />

          <Metric
            icon={<AlarmClock size={17} />}
            label="Задачи сегодня"
            value={todayTasks.length}
          />

          <Metric
            icon={<Folder size={17} />}
            label="Рабочих чатов"
            value={data?.workingChats ?? 0}
          />
        </aside>

        <section className="focus-bento-card focus-bento-tasks">
          <BentoHeader
            title="Задачи"
            subtitle="План на сегодня"
            count={todayTasks.length}
          />

          {taskPreview.length ? (
            <div className="task-board bento-task-list">
              {taskPreview.map((task) => (
                <div
                  key={task.id}
                  className={`focus-task ${
                    task.isCompleted ? 'complete' : ''
                  }`}
                >
                  <button
                    type="button"
                    className="task-check"
                    aria-label="Выполнено"
                    onClick={() => onToggleTask(task)}
                  >
                    {task.isCompleted && <Check size={12} />}
                  </button>

                  <button
                    type="button"
                    className="task-main"
                    onClick={() =>
                      task.chatID && onOpenChat(task.chatID)
                    }
                    disabled={!task.chatID}
                  >
                    <span>{task.title}</span>

                    <small>
                      {task.chatTitle
                        ? `${task.chatTitle} · `
                        : ''}

                      <em
                        className={
                          isOverdue(task.dueDate) &&
                          !task.isCompleted
                            ? 'overdue'
                            : ''
                        }
                      >
                        {formatDueDate(task.dueDate)}
                      </em>
                    </small>
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="bento-soft-empty">
              Задач на сегодня нет
            </div>
          )}
        </section>

        <section className="focus-bento-card focus-bento-pins">
          <BentoHeader
            title="В фокусе"
            subtitle="Закреплённые клиенты и папки"
            count={pins.length}
          />

          {pins.length ? (
            <div className="pin-grid bento-pin-grid">
              {pins.slice(0, 4).map((pin) => {
                const chat =
                  pin.kind === 'chat'
                    ? chatByID.get(pin.objectID)
                    : undefined;

                return (
                  <button
                    key={pin.id}
                    type="button"
                    className="pin-card"
                    onClick={() =>
                      pin.kind === 'chat'
                        ? onOpenChat(pin.objectID)
                        : onOpenFolder(pin.objectID)
                    }
                  >
                    <span className="pin-card-top">
                      {pin.kind === 'chat' ? (
                        <span
                          className={`chat-avatar avatar-${avatarTone(
                            pin.objectID,
                          )}`}
                        >
                          {initials(pin.title)}
                        </span>
                      ) : (
                        <span className="pin-folder-icon">
                          <Folder size={15} />
                        </span>
                      )}

                      <Pin
                        size={11}
                        className="pin-mark"
                      />
                    </span>

                    <strong>{pin.title}</strong>

                    <span className="pin-card-preview">
                      {chat
                        ? previewText(chat)
                        : 'Папка MorganCRM'}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="bento-soft-empty">
              Ничего не закреплено
            </div>
          )}
        </section>

        <section className="focus-bento-card focus-bento-open">
          <BentoHeader
            title="Отложенные сообщения"
            subtitle="Запланированные сообщения Telegram"
            count={scheduledMessages.length}
          />

          {scheduledMessages.length ? (
            <div className="focus-scheduled-list">
              {scheduledMessages.slice(0, 8).map((item) => (
                <button
                  key={`${item.chatID}-${item.id}`}
                  type="button"
                  className="focus-scheduled-row"
                  onClick={() => onOpenQuickChat(item.chatID)}
                >
                  <span className="focus-scheduled-plane">✈</span>

                  <span className="focus-scheduled-copy">
                    <strong>{item.chatTitle}</strong>
                    <small>{item.text}</small>
                  </span>

                  <time>
                    {new Intl.DateTimeFormat('ru-RU', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    }).format(new Date(item.scheduledFor))}
                  </time>
                </button>
              ))}
            </div>
          ) : (
            <div className="bento-soft-empty">
              Отложенных сообщений нет
            </div>
          )}
        </section>

      </div>
    </main>
  );
}

function BentoHeader({
  title,
  subtitle,
  count,
}: {
  title: string;
  subtitle?: string;
  count?: number;
}) {
  return (
    <div className="bento-card-header">
      <div>
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>

      {typeof count === 'number' && (
        <span className="bento-count">
          {count}
        </span>
      )}
    </div>
  );
}

function MiniMonthCalendar() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();

  const firstDay = new Date(year, month, 1);
  const offset = (firstDay.getDay() + 6) % 7;

  const daysInMonth = new Date(
    year,
    month + 1,
    0,
  ).getDate();

  const daysInPreviousMonth = new Date(
    year,
    month,
    0,
  ).getDate();

  const monthTitleRaw =
    new Intl.DateTimeFormat('ru-RU', {
      month: 'long',
    }).format(now);

  const monthTitle =
    monthTitleRaw.charAt(0).toUpperCase() +
    monthTitleRaw.slice(1);

  const cells = Array.from({ length: 42 }, (_, index) => {
    const relativeDay = index - offset + 1;

    if (relativeDay < 1) {
      return {
        day: daysInPreviousMonth + relativeDay,
        outside: true,
        today: false,
      };
    }

    if (relativeDay > daysInMonth) {
      return {
        day: relativeDay - daysInMonth,
        outside: true,
        today: false,
      };
    }

    return {
      day: relativeDay,
      outside: false,
      today: relativeDay === now.getDate(),
    };
  });

  return (
    <div className="mini-month">
      <div className="mini-month-title">
        <strong>{monthTitle}</strong>
        <span>{year}</span>
      </div>

      <div className="mini-month-weekdays">
        {['П', 'В', 'С', 'Ч', 'П', 'С', 'В'].map(
          (weekday, index) => (
            <span key={`${weekday}-${index}`}>
              {weekday}
            </span>
          ),
        )}
      </div>

      <div className="mini-month-grid">
        {cells.map((cell, index) => (
          <span
            key={`${cell.day}-${index}`}
            className={[
              cell.outside ? 'outside' : '',
              cell.today ? 'today' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {cell.day}
          </span>
        ))}
      </div>
    </div>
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
      {tags.slice(0, compact ? 1 : 2).map((tag) => <em key={tag.id} className={`relationship-tag tone-${tag.color}`}><Hash size={10} />{vocabularyTitle(tag.title)}</em>)}
      {labels.slice(0, compact ? 1 : 2).map((label) => <em key={label.id} className={`relationship-label tone-${label.color}`}><Tag size={10} />{label.title}</em>)}
    </span>
  );
}

function CalendarPanel({ calendar, onConnect }: { calendar?: GoogleCalendarSnapshot; onConnect: () => void }) {
  if (!calendar?.configured) {
    return (
      <div className="calendar-callout">
        <CalendarClock size={15} />
        <span>
          <b>Google Calendar</b>
          <small>Для подключения нужны OAuth-настройки Google.</small>
        </span>
      </div>
    );
  }

  if (!calendar.connected) {
    return (
      <div className="calendar-callout">
        <CalendarClock size={15} />
        <span>
          <b>Google Calendar</b>
          <small>Подключите календарь MyChatBot, чтобы увидеть план дня.</small>
        </span>
        <button type="button" onClick={onConnect}>Подключить</button>
      </div>
    );
  }

  return (
    <div className="calendar-events calendar-events-compact">
      <div className="calendar-events-title calendar-events-header">
        <div className="calendar-events-heading">
          <CalendarClock size={16} />
          <div>
            <span>Google Calendar</span>
            <small>MyChatBot</small>
          </div>
        </div>
      </div>

      {calendar.error ? (
        <div className="calendar-state calendar-state-error">
          <b>Не удалось загрузить календарь</b>
          <small>{calendar.error}</small>
        </div>
      ) : calendar.events.length === 0 ? (
        <div className="calendar-state">
          <span>На сегодня событий нет</span>
        </div>
      ) : (
        <div className="calendar-events-list">
          {calendar.events.map((event) => (
            <a
              key={event.id}
              href={event.htmlLink ?? undefined}
              target="_blank"
              rel="noreferrer"
              className="calendar-event"
            >
              <time>
                {event.isAllDay
                  ? 'Весь день'
                  : new Intl.DateTimeFormat('ru-RU', {
                      hour: '2-digit',
                      minute: '2-digit',
                    }).format(new Date(event.startsAt))}
              </time>
              <span>{event.title}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function WorkspaceNotesWidget({
  notes,
  onCreate,
  onUpdate,
  onDelete,
}: {
  notes: FocusNote[];
  onCreate: (title: string, text: string) => Promise<void>;
  onUpdate: (id: string, title: string, text: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [activeNote, setActiveNote] = useState<FocusNote>();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const noteTitle = (note: FocusNote) => {
    const explicit = note.title?.trim();
    if (explicit) return explicit;

    const firstLine = note.text
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find(Boolean);

    return firstLine?.slice(0, 80) || 'Без названия';
  };

  const createNote = () => {
    setActiveNote(undefined);
    setTitle('');
    setBody('');
    setError('');
    setOpen(true);
  };

  const openNote = (note: FocusNote) => {
    setActiveNote(note);
    setTitle(noteTitle(note));
    setBody(note.text);
    setError('');
    setOpen(true);
  };

  const close = () => {
    if (saving) return;
    setOpen(false);
    setActiveNote(undefined);
    setError('');
  };

  const save = async () => {
    const cleanTitle = title.trim();
    const cleanBody = body.trim();

    if (!cleanTitle) {
      setError('Напишите тему заметки.');
      return;
    }

    if (!cleanBody) {
      setError('Напишите текст заметки.');
      return;
    }

    setSaving(true);
    setError('');

    try {
      if (activeNote) {
        await onUpdate(activeNote.id, cleanTitle, cleanBody);
      } else {
        await onCreate(cleanTitle, cleanBody);
      }

      setOpen(false);
      setActiveNote(undefined);
      setTitle('');
      setBody('');
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Не удалось сохранить заметку.',
      );
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!activeNote || saving) return;
    if (!window.confirm(`Удалить заметку «${noteTitle(activeNote)}»?`)) return;

    setSaving(true);
    setError('');

    try {
      await onDelete(activeNote.id);
      setOpen(false);
      setActiveNote(undefined);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Не удалось удалить заметку.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="focus-note-add"
        aria-label="Добавить заметку"
        title="Добавить заметку"
        onClick={createNote}
      >
        <Plus size={15} />
      </button>

      {notes.length ? (
        <div className="focus-note-topics">
          {notes.map((note) => (
            <button
              key={note.id}
              type="button"
              className="focus-note-topic"
              onClick={() => openNote(note)}
            >
              <NotebookPen size={12} />
              <span>{noteTitle(note)}</span>
            </button>
          ))}
        </div>
      ) : (
        <button
          type="button"
          className="focus-note-empty"
          onClick={createNote}
        >
          <Plus size={13} />
          Первая заметка
        </button>
      )}

      {open && (
        <div
          className="focus-note-dialog-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <section
            className="focus-note-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={activeNote ? 'Заметка' : 'Новая заметка'}
          >
            <header>
              <div>
                <span className="focus-note-dialog-kicker">
                  {activeNote ? 'ЗАМЕТКА' : 'НОВАЯ ЗАМЕТКА'}
                </span>
                <strong>
                  {activeNote ? noteTitle(activeNote) : 'Добавить заметку'}
                </strong>
              </div>

              <button
                type="button"
                className="focus-note-dialog-close"
                onClick={close}
                disabled={saving}
                aria-label="Закрыть"
              >
                ×
              </button>
            </header>

            <label className="focus-note-field">
              <span>Тема</span>
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Например: План на неделю"
                maxLength={160}
                autoFocus
                disabled={saving}
              />
            </label>

            <label className="focus-note-field">
              <span>Текст</span>
              <textarea
                value={body}
                onChange={(event) => setBody(event.target.value)}
                placeholder="Напишите заметку…"
                disabled={saving}
              />
            </label>

            {error && (
              <p className="workspace-note-error" role="status">
                {error}
              </p>
            )}

            <footer>
              {activeNote && (
                <button
                  type="button"
                  className="focus-note-delete"
                  onClick={() => void remove()}
                  disabled={saving}
                >
                  <Trash2 size={13} />
                  Удалить
                </button>
              )}

              <span />

              <button
                type="button"
                className="focus-note-secondary"
                onClick={close}
                disabled={saving}
              >
                Отмена
              </button>

              <button
                type="button"
                className="focus-note-save"
                onClick={() => void save()}
                disabled={saving || !title.trim() || !body.trim()}
              >
                {saving ? 'Сохраняю…' : 'Сохранить'}
              </button>
            </footer>
          </section>
        </div>
      )}
    </>
  );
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
