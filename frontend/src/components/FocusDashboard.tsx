'use client';

import { createPortal } from 'react-dom';
import { FocusMentions } from './FocusMentions';
import { usePeople } from '@/lib/people-context';
import { GoogleCalendarDescription } from './GoogleCalendarDescription';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlarmClock, ArrowUpRight, CalendarClock, Check, ChevronDown,
  ExternalLink, Flag, Folder, Hash, LoaderCircle, MapPin, MessageCircle, NotebookPen, Pin, Plus, Sparkles, Tag, Trash2, TriangleAlert, Video,
} from 'lucide-react';
import {
  avatarTone, chatFolders, formatDueDate, formatListTime, initials, isOverdue, isTaskOverdue, lookup,
  previewText, statusOf, vocabularyTitle,
} from '@/lib/crm';
import { ChatAvatar } from './ChatAvatar';
import { MeetingInviteDialog } from './MeetingInviteDialog';
import { api } from '@/lib/api';
import { formatAgendaDate, formatAgendaTime, kyivDateKey } from '@/lib/google-calendar';
import type { Chat, CRMCatalog, CRMTask, FocusData, FocusNote, GoogleCalendar, MentionFeedItem, GoogleCalendarEvent, GoogleCalendarSnapshot } from '@/lib/types';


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
  primaryMeetURL: string;
  chatChoices: Chat[];
  onSendMeeting: (chatID: string, text: string, scheduledFor?: string) => Promise<void>;
  onSaveMeetingLink: (url: string) => Promise<void>;
  mentions?: MentionFeedItem[];
  onOpenMention?: (item: MentionFeedItem) => void;
  onReadMentions?: (chatIDs: string[]) => void;
};

/**
 * Focus is a workspace, not another chat list. Widget order is personal and
 * persisted locally, while notes and all client classifications stay in CRM.
 */
export function FocusDashboard({
  data, calendar, catalog, onOpenChat, onOpenQuickChat, onOpenFolder, onToggleTask,
  onCreateWorkspaceNote, onUpdateWorkspaceNote, onDeleteWorkspaceNote, onConnectGoogleCalendar,
  primaryMeetURL, chatChoices, onSendMeeting, onSaveMeetingLink,
  mentions, onOpenMention, onReadMentions,
}: Props) {
  const people = usePeople();
  const [calendarDate, setCalendarDate] = useState(() => kyivDateKey());
  const [monthEvents, setMonthEvents] = useState<GoogleCalendarEvent[]>([]);
  const [inviteOpen, setInviteOpen] = useState(false);

  const meetURL = (() => {
    try {
      const url = new URL(primaryMeetURL.trim());
      if (url.protocol !== 'https:' || url.hostname !== 'meet.google.com') return '';
      url.searchParams.set('authuser', 'Yevhen.tamara@gmail.com');
      return url.href;
    } catch {
      return '';
    }
  })();

  const attention = data?.attention ?? [];
  const pins = data?.pins ?? [];
  const workspaceNotes = data?.workspaceNotes ?? [];
  const todayChats = data?.todayChats ?? [];
  const todayTasks = data?.todayTasks ?? [];
  const openTasks = data?.openTasks ?? [];
  const nextActions = data?.nextActions ?? [];
  const scheduledMessages = data?.scheduledMessages ?? [];

  const chatByID = useMemo(
    () => new Map((data?.pinnedChats ?? []).concat(todayChats).map((chat) => [chat.id, chat])),
    [data?.pinnedChats, todayChats],
  );

  const overdue = attention.filter((entry) =>
    entry.kinds.some((kind) => kind.startsWith('overdue'))
  );

  const taskGroups = useMemo(() => focusTaskGroups(openTasks, todayTasks), [openTasks, todayTasks]);
  const taskTotal = nextActions.length + taskGroups.reduce((total, group) => total + group.tasks.length, 0);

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

        <div className="focus-meet-actions">
          {meetURL ? (
            <a
              className="focus-meet-open"
              href={meetURL}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Video size={17} />
              <span>Открыть Meet</span>
              <ExternalLink size={13} />
            </a>
          ) : (
            <button
              type="button"
              className="focus-meet-open"
              disabled
              title="Сначала сохраните постоянную ссылку Meet"
            >
              <Video size={17} />
              <span>Открыть Meet</span>
            </button>
          )}
          <button
            type="button"
            className="focus-meet-invite"
            onClick={() => setInviteOpen(true)}
          >
            <MessageCircle size={16} />
            <span>Пригласить</span>
          </button>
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
        <FocusMentions
          items={mentions}
          me={people.me}
          onOpen={(item) => onOpenMention ? onOpenMention(item) : onOpenChat(item.chatID)}
          onReadAll={(chatIDs) => onReadMentions?.(chatIDs)}
        />

        <section className="focus-bento-card focus-bento-calendar">
          <BentoHeader
            title="Календарь"
            subtitle="MyChatBot · Google Calendar"
          />

          <MiniMonthCalendar selectedDate={calendarDate} onSelectDate={setCalendarDate} events={monthEvents} />

          <div className="bento-calendar-agenda">
            <CalendarPanel
              calendar={calendar}
              onConnect={onConnectGoogleCalendar}
              date={calendarDate}
              month={calendarDate.slice(0, 7)}
              onMonthEvents={setMonthEvents}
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
            subtitle={taskGroups.some((group) => group.key === 'overdue') ? 'Сначала просроченные' : 'Сегодня и дальше'}
            count={taskTotal}
          />

          {taskTotal > 0 ? (
            <div className="task-board bento-task-list focus-task-scroll" aria-label="Задачи">
              {nextActions.length > 0 && (
                <div className="focus-task-group" aria-label="Следующие действия">
                  <div className="focus-task-group-title">Следующие действия · {nextActions.length}</div>
                  {nextActions.map((action) => (
                    <div key={action.chatID} className="focus-task focus-next-action">
                      <span className="focus-next-action-icon" aria-hidden="true"><Sparkles size={12} /></span>
                      <button type="button" className="task-main" onClick={() => onOpenChat(action.chatID)}>
                        <span>{action.text}</span>
                        <small>
                          {action.chatTitle} · Следующее действие
                          {action.dueAt && <> · <em className={isTaskOverdue({ dueDate: action.dueAt, isCompleted: false }) ? 'overdue' : ''}>{formatDueDate(action.dueAt)}</em></>}
                        </small>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {taskGroups.map((group) => (
                <div key={group.key} className={`focus-task-group ${group.key}`} aria-label={group.title}>
                  <div className="focus-task-group-title">{group.title} · {group.tasks.length}</div>
                  {group.tasks.map((task) => (
                    <div key={task.id} className={`focus-task ${task.isCompleted ? 'complete' : ''}`}>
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
                        onClick={() => task.chatID && onOpenChat(task.chatID)}
                        disabled={!task.chatID}
                      >
                        <span>{task.title}</span>
                        <small>
                          {task.chatTitle ? `${task.chatTitle} · ` : ''}
                          <em className={isOverdue(task.dueDate) && !task.isCompleted ? 'overdue' : ''}>
                            {task.dueDate ? formatDueDate(task.dueDate) : 'Без срока'}
                          </em>
                        </small>
                      </button>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div className="bento-soft-empty">
              Открытых задач нет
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
      {inviteOpen && (
        <MeetingInviteDialog
          chatChoices={chatChoices}
          primaryMeetURL={primaryMeetURL}
          onClose={() => setInviteOpen(false)}
          onSend={onSendMeeting}
          onSaveLink={onSaveMeetingLink}
        />
      )}
    </main>
  );
}

export type FocusTaskGroup = {
  key: 'overdue' | 'today' | 'upcoming' | 'undated';
  title: string;
  tasks: CRMTask[];
};

/**
 * Every open task, in the order a workday wants them: what is already late,
 * what is due today, what comes next by date, and finally the undated ones.
 * Focus used to show only five of them; now the card scrolls instead.
 */
export function focusTaskGroups(openTasks: CRMTask[], todayTasks: CRMTask[], now = new Date()): FocusTaskGroup[] {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const todayIDs = new Set(todayTasks.map((task) => task.id));
  const byDue = (left: CRMTask, right: CRMTask) =>
    new Date(left.dueDate!).getTime() - new Date(right.dueDate!).getTime();

  const seen = new Set<string>();
  const unique = [...todayTasks, ...openTasks].filter((task) => {
    if (task.isCompleted || seen.has(task.id)) return false;
    seen.add(task.id);
    return true;
  });

  const overdue: CRMTask[] = [];
  const today: CRMTask[] = [];
  const upcoming: CRMTask[] = [];
  const undated: CRMTask[] = [];
  for (const task of unique) {
    if (todayIDs.has(task.id)) today.push(task);
    else if (!task.dueDate) undated.push(task);
    else if (new Date(task.dueDate).getTime() < startOfToday.getTime()) overdue.push(task);
    else upcoming.push(task);
  }

  const groups: FocusTaskGroup[] = [
    { key: 'overdue', title: 'Просрочено', tasks: overdue.sort(byDue) },
    { key: 'today', title: 'Сегодня', tasks: today },
    { key: 'upcoming', title: 'Дальше', tasks: upcoming.sort(byDue) },
    { key: 'undated', title: 'Без срока', tasks: undated },
  ];
  return groups.filter((group) => group.tasks.length > 0);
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

function MiniMonthCalendar({
  selectedDate,
  onSelectDate,
  events,
}: {
  selectedDate: string;
  onSelectDate: (date: string) => void;
  events: GoogleCalendarEvent[];
}) {
  const visibleMonth = selectedDate.slice(0, 7);

  const dotsByDate = useMemo(() => {
    const result = new Map<string, string[]>();
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Kyiv',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

    for (const event of events) {
      let key = event.startsAt.slice(0, 10);

      if (!event.isAllDay) {
        const date = new Date(event.startsAt);
        if (Number.isNaN(date.valueOf())) continue;

        const parts = formatter.formatToParts(date);
        const part = (type: string) =>
          parts.find((item) => item.type === type)?.value ?? '';

        key = `${part('year')}-${part('month')}-${part('day')}`;
      }

      if (!key.startsWith(visibleMonth)) continue;

      const colors = result.get(key) ?? [];
      colors.push(event.calendarColor ?? '#8394ac');
      result.set(key, colors);
    }

    return result;
  }, [events, visibleMonth]);
  const [year, month] = visibleMonth.split('-').map(Number);

  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  const offset = (firstDay.getUTCDay() + 6) % 7;

  const daysInMonth = new Date(
    year,
    month + 1,
    0,
  ).getDate();

  const monthTitleRaw =
    new Intl.DateTimeFormat('ru-RU', {
      month: 'long',
      timeZone: 'Europe/Kyiv',
    }).format(new Date(Date.UTC(year, month - 1, 1)));

  const monthTitle =
    monthTitleRaw.charAt(0).toUpperCase() +
    monthTitleRaw.slice(1);

  const cells = Array.from({ length: 42 }, (_, index) => {
    const relativeDay = index - offset + 1;
    const date = new Date(Date.UTC(year, month - 1, relativeDay));
    const dateKey = date.toISOString().slice(0, 10);
    return { day: date.getUTCDate(), dateKey, outside: date.getUTCMonth() !== month - 1 };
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
        {cells.map((cell) => (
          <button
            type="button"
            aria-label={formatAgendaDate(cell.dateKey)}
            onClick={() => onSelectDate(cell.dateKey)}
            key={cell.dateKey}
            className={[
              cell.outside ? 'outside' : '',
              cell.dateKey === selectedDate ? 'today' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <span>{cell.day}</span>
            {(dotsByDate.get(cell.dateKey)?.length ?? 0) > 0 && (
              <span className="month-event-dots" aria-hidden="true">
                {dotsByDate.get(cell.dateKey)!.slice(0, 3).map((color, index) => (
                  <i key={index} style={{ backgroundColor: color }} />
                ))}
              </span>
            )}
          </button>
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

function CalendarPanel({
  calendar,
  onConnect,
  date,
  month,
  onMonthEvents,
}: {
  calendar?: GoogleCalendarSnapshot;
  onConnect: () => void;
  date: string;
  month: string;
  onMonthEvents: (events: GoogleCalendarEvent[]) => void;
}) {
  const [calendars, setCalendars] = useState<GoogleCalendar[]>([]);
  const [calendarID, setCalendarID] = useState('all');
  const [events, setEvents] = useState<GoogleCalendarEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [calendarMenuOpen, setCalendarMenuOpen] = useState(false);
  const calendarPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem('morgancrm.google-calendar.selected-calendar');
    if (saved) setCalendarID(saved);
  }, []);

  useEffect(() => {
    if (!calendar?.connected) return;
    let cancelled = false;
    void api.googleCalendars().then((next) => {
      if (cancelled) return;
      setCalendars(next);
      setCalendarID((current) => current === 'all' || next.some((item) => item.id === current) ? current : 'all');
    }).catch((reason) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : 'Не удалось загрузить список Google Calendar.');
    });
    return () => { cancelled = true; };
  }, [calendar?.connected]);

  useEffect(() => {
    if (!calendar?.connected) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    void api.googleCalendarEvents(date, calendarID).then((agenda) => {
      if (!cancelled) setEvents(agenda.events);
    }).catch((reason) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : 'Не удалось загрузить события Google Calendar.');
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [calendar?.connected, calendarID, date]);

  useEffect(() => {
    if (!calendar?.connected) {
      onMonthEvents([]);
      return;
    }

    let cancelled = false;
    onMonthEvents([]);

    void api.googleCalendarEvents(month, calendarID)
      .then((agenda) => {
        if (!cancelled) onMonthEvents(agenda.events);
      })
      .catch((reason) => {
        if (!cancelled) {
          onMonthEvents([]);
          // The day's request shows the reason on the card; a second, red
          // console error for the same expired authorization is only noise.
          console.warn('Не удалось загрузить события месяца:', reason);
        }
      });

    return () => { cancelled = true; };
  }, [calendar?.connected, calendarID, month, onMonthEvents]);

  const selectCalendar = (next: string) => {
    setCalendarID(next);
    setCalendarMenuOpen(false);
    window.localStorage.setItem('morgancrm.google-calendar.selected-calendar', next);
  };

  useEffect(() => {
    if (!calendarMenuOpen) return;

    const closeMenu = (event: PointerEvent) => {
      if (!calendarPickerRef.current?.contains(event.target as Node)) setCalendarMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCalendarMenuOpen(false);
    };

    document.addEventListener('pointerdown', closeMenu);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeMenu);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [calendarMenuOpen]);

  const activeCalendar = calendarID === 'all' ? undefined : calendars.find((item) => item.id === calendarID);
  const activeCalendarTitle = activeCalendar?.summary ?? 'Все календари';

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
          <small>Подключите Google Account, чтобы увидеть план дня.</small>
        </span>
        <button type="button" onClick={onConnect}>Подключить</button>
      </div>
    );
  }

  return <section className={`calendar-events calendar-events-compact ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
    <div className="calendar-agenda-toolbar">
      <b className="calendar-agenda-date">{formatAgendaDate(date)}</b>
      <div className="calendar-picker" ref={calendarPickerRef}>
        <button
          type="button"
          className="calendar-picker-trigger"
          aria-haspopup="menu"
          aria-expanded={calendarMenuOpen}
          aria-label={`Выбрать календарь. Сейчас: ${activeCalendarTitle}`}
          onClick={() => setCalendarMenuOpen((open) => !open)}
        >
          <i style={{ backgroundColor: activeCalendar?.backgroundColor ?? '#8394ac' }} />
          <span>{activeCalendarTitle}</span>
          <ChevronDown size={13} aria-hidden="true" />
        </button>
        {calendarMenuOpen && <div className="calendar-picker-menu" role="menu" aria-label="Календари Google">
          <button type="button" className={`calendar-picker-option ${calendarID === 'all' ? 'active' : ''}`} role="menuitemradio" aria-checked={calendarID === 'all'} onClick={() => selectCalendar('all')}>
            <i style={{ backgroundColor: '#8394ac' }} />
            <span>Все календари</span>
            {calendarID === 'all' && <Check size={13} aria-hidden="true" />}
          </button>
          {calendars.map((item) => <button type="button" key={item.id} className={`calendar-picker-option ${calendarID === item.id ? 'active' : ''}`} role="menuitemradio" aria-checked={calendarID === item.id} onClick={() => selectCalendar(item.id)}>
            <i style={{ backgroundColor: item.backgroundColor ?? '#8394ac' }} />
            <span>{item.primary ? `Основной — ${item.summary}` : item.summary}</span>
            {calendarID === item.id && <Check size={13} aria-hidden="true" />}
          </button>)}
        </div>}
      </div>
    </div>
    {(calendar.error || error) && <div className="calendar-state calendar-state-error" role="status"><b>Не удалось загрузить календарь</b><small>{error || calendar.error}</small><button type="button" onClick={onConnect}>Авторизоваться повторно</button></div>}
    {!error && !calendar.error && events.length === 0 && !loading ? <div className="calendar-state"><span>На эту дату событий нет.</span></div> : null}
    <div key={`${date}:${calendarID}`} className="calendar-events-list">
      {events.map((event) => <CalendarEventRow key={event.id} event={event} />)}
    </div>
    {loading && <div className="calendar-loading"><LoaderCircle size={13} />Обновляю события…</div>}
  </section>;
}


function CalendarEventRow({ event }: { event: GoogleCalendarEvent }) {
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    width: number;
  } | null>(null);

  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const cancelClose = () => {
    if (closeTimer.current !== null) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const showPreview = (element: HTMLElement) => {
    cancelClose();

    const rect = element.getBoundingClientRect();
    const width = Math.min(352, window.innerWidth - 24);
    const gap = 12;

    let left: number;

    if (rect.right + gap + width <= window.innerWidth - 12) {
      left = rect.right + gap;
    } else if (rect.left - gap - width >= 12) {
      left = rect.left - gap - width;
    } else {
      left = Math.max(
        12,
        Math.min(rect.left, window.innerWidth - width - 12)
      );
    }

    const maxHeight = Math.min(460, window.innerHeight - 24);

    const top = Math.max(
      12,
      Math.min(rect.top, window.innerHeight - maxHeight - 12) - 90
    );

    setPosition({ left, top, width });
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => {
      setPosition(null);
    }, 180);
  };

  useEffect(() => {
    if (!position) return;

    const dismiss = () => setPosition(null);

    const onScroll = (event: Event) => {
      if (cardRef.current?.contains(event.target as Node)) return;
      dismiss();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss();
    };

    window.addEventListener('resize', dismiss);
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('resize', dismiss);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [position]);

  useEffect(() => () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
  }, []);

  return (
    <>
      <article
        className="calendar-event"
        tabIndex={0}
        onMouseEnter={(e) => showPreview(e.currentTarget)}
        onMouseLeave={scheduleClose}
        onFocus={(e) => showPreview(e.currentTarget)}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          if (cardRef.current?.contains(e.relatedTarget as Node | null)) return;
          scheduleClose();
        }}
      >
        <time>
          {event.isAllDay
            ? 'Весь день'
            : `${formatAgendaTime(event.startsAt)}–${formatAgendaTime(event.endsAt)}`}
        </time>

        <div className="calendar-event-copy">
          <strong>
            {event.htmlLink
              ? <a href={event.htmlLink} target="_blank" rel="noreferrer">
                  {event.title}<ExternalLink size={11} />
                </a>
              : <span>{event.title}</span>}
          </strong>

          <small>
            <i style={{ backgroundColor: event.calendarColor ?? '#7d9fdb' }} />
            {event.calendarSummary}
          </small>

          {event.location && <small><MapPin size={11} />{event.location}</small>}
          {event.description && <p>{event.description}</p>}

          {event.conferenceLink && (
            <a className="calendar-meet-link" href={event.conferenceLink}
               target="_blank" rel="noreferrer">
              <Video size={11} />Google Meet
            </a>
          )}
        </div>
      </article>

      {position && createPortal(
        <div
          ref={cardRef}
          className="focus-event-hover-card"
          role="dialog"
          aria-label={`Подробности: ${event.title}`}
          style={position}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        >
          <div className="focus-event-hover-calendar">
            <i style={{ backgroundColor: event.calendarColor ?? '#7d9fdb' }} />
            {event.calendarSummary}
          </div>

          <h3>{event.title}</h3>

          <div className="focus-event-hover-meta">
            <CalendarClock size={15} />
            <span>
              {event.isAllDay
                ? 'Весь день'
                : `${formatAgendaTime(event.startsAt)}–${formatAgendaTime(event.endsAt)}`}
            </span>
          </div>

          {event.location && (
            <div className="focus-event-hover-meta">
              <MapPin size={15} />
              <span>{event.location}</span>
            </div>
          )}

          {event.description && (
            <GoogleCalendarDescription description={event.description} />
          )}

        </div>,
        document.body
      )}
    </>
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
