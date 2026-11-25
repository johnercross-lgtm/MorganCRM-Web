'use client';

import { createPortal } from 'react-dom';
import { FocusMentions } from './FocusMentions';
import { usePeople } from '@/lib/people-context';
import { FocusCalendar } from './FocusCalendar';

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
import { formatAgendaDate, formatAgendaTime, kyivDateKey } from '@/lib/calendar';
import { NoteSheet, noteHeading } from './NoteSheet';
import type { Chat, CRMCatalog, CRMTask, FocusData, FocusNote, CalendarInfo, MentionFeedItem, CalendarEvent, CalendarSnapshot } from '@/lib/types';


type Props = {
  data?: FocusData;
  calendar?: CalendarSnapshot;
  catalog: CRMCatalog;
  onOpenChat: (chatID: string) => void;
  onOpenQuickChat: (chatID: string) => void;
  onOpenFolder: (folderID: string) => void;
  onToggleTask: (task: CRMTask) => void;
  onCreateWorkspaceNote: (title: string, text: string) => Promise<void>;
  onUpdateWorkspaceNote: (noteID: string, title: string, text: string) => Promise<void>;
  onDeleteWorkspaceNote: (noteID: string) => Promise<void>;
  onConnectCalendar: () => void;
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
  onCreateWorkspaceNote, onUpdateWorkspaceNote, onDeleteWorkspaceNote, onConnectCalendar,
  primaryMeetURL, chatChoices, onSendMeeting, onSaveMeetingLink,
  mentions, onOpenMention, onReadMentions,
}: Props) {
  const people = usePeople();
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
            subtitle="MyChatBot · Календарь"
          />

          <FocusCalendar calendar={calendar} onConnect={onConnectCalendar} />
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
            chatChoices={chatChoices}
            onSend={onSendMeeting}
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

function WorkspaceNotesWidget({
  notes,
  chatChoices,
  onCreate,
  onUpdate,
  onDelete,
  onSend,
}: {
  notes: FocusNote[];
  chatChoices: Chat[];
  onCreate: (title: string, text: string) => Promise<void>;
  onUpdate: (id: string, title: string, text: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSend: (chatID: string, text: string, scheduledFor?: string) => Promise<void>;
}) {
  // `null` is a new note; a note is opened as a sheet, never straight into an editor.
  const [sheet, setSheet] = useState<FocusNote | null>();

  return (
    <>
      <button
        type="button"
        className="focus-note-add"
        aria-label="Добавить заметку"
        title="Добавить заметку"
        onClick={() => setSheet(null)}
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
              onClick={() => setSheet(note)}
            >
              <NotebookPen size={12} />
              <span>{noteHeading(note)}</span>
            </button>
          ))}
        </div>
      ) : (
        <button
          type="button"
          className="focus-note-empty"
          onClick={() => setSheet(null)}
        >
          <Plus size={13} />
          Первая заметка
        </button>
      )}

      {sheet !== undefined && (
        <NoteSheet
          key={sheet?.id ?? 'new'}
          note={sheet ?? undefined}
          chatChoices={chatChoices}
          onClose={() => setSheet(undefined)}
          onCreate={onCreate}
          onUpdate={onUpdate}
          onDelete={onDelete}
          onSend={onSend}
        />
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
