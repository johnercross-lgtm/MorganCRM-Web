'use client';

import { AlarmClock, ArrowUpRight, CalendarClock, Check, Flag, Folder, MessageCircle, NotebookPen, Pin, TriangleAlert } from 'lucide-react';
import { avatarTone, formatDueDate, formatListTime, initials, isOverdue, previewText, statusOf } from '@/lib/crm';
import type { Chat, CRMCatalog, CRMTask, FocusData } from '@/lib/types';

type Props = {
  data?: FocusData;
  catalog: CRMCatalog;
  onOpenChat: (chatID: string) => void;
  onOpenFolder: (folderID: string) => void;
  onToggleTask: (task: CRMTask) => void;
};

/**
 * Focus as the native workspace means it: what needs attention, why, and what
 * to do next — not a second chat list.
 *
 * Sections follow the native ones (Сейчас, Требуют внимания, Сегодня писали,
 * Заметки, В фокусе, План дня). The calendar and Telegram's scheduled queue
 * are part of native Focus and are not here yet; nothing stands in for them.
 */
export function FocusDashboard({ data, catalog, onOpenChat, onOpenFolder, onToggleTask }: Props) {
  const attention = data?.attention ?? [];
  const pins = data?.pins ?? [];
  const notes = data?.notes ?? [];
  const todayChats = data?.todayChats ?? [];
  const todayTasks = data?.todayTasks ?? [];
  const openTasks = data?.openTasks ?? [];
  const chatByID = new Map((data?.pinnedChats ?? []).concat(todayChats).map((chat) => [chat.id, chat]));

  const overdue = attention.filter((entry) => entry.kinds.some((kind) => kind.startsWith('overdue')));

  return (
    <main className="focus-dashboard">
      <div className="focus-heading">
        <div>
          <p className="eyebrow">MORGAN CRM</p>
          <h1>Фокус</h1>
          <p className="focus-subtitle">
            {overdue.length > 0
              ? `${overdue.length} просроченных — с них и начните.`
              : attention.length > 0
                ? 'Вот что просит внимания сегодня.'
                : 'Ничего не горит. Хороший день.'}
          </p>
        </div>
        <div className="focus-date">
          <CalendarClock size={15} />
          {new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}
        </div>
      </div>

      <div className="focus-metrics">
        <Metric icon={<TriangleAlert size={15} />} label="Требуют внимания" value={attention.length} accent={attention.length > 0} />
        <Metric icon={<MessageCircle size={15} />} label="Непрочитано" value={data?.unreadCount ?? 0} />
        <Metric icon={<AlarmClock size={15} />} label="Задачи на сегодня" value={todayTasks.length} />
        <Metric icon={<Folder size={15} />} label="Рабочих чатов" value={data?.workingChats ?? 0} />
      </div>

      <section className="focus-section">
        <SectionHeading title="Требуют внимания" subtitle="Просроченное, срочное и то, что назначено на сегодня" count={attention.length} />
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
                <span className="attention-marks">
                  {entry.kindTitles.map((title) => <em key={title}>{title}</em>)}
                </span>
                <span className="attention-main">
                  <strong>{entry.title}</strong>
                  {entry.detail && <small>{entry.detail}</small>}
                </span>
                {entry.chatID && <ArrowUpRight size={14} />}
              </button>
            ))}
          </div>
        ) : <EmptyState title="Ничего не просрочено" copy="Срок следующего действия и приоритет задаются в карточке клиента." />}
      </section>

      <div className="focus-columns">
        <section className="focus-section">
          <SectionHeading title="В фокусе" subtitle="Закреплённые чаты и папки" count={pins.length} />
          {pins.length ? (
            <div className="pin-grid">
              {pins.map((pin) => {
                const chat = pin.kind === 'chat' ? chatByID.get(pin.objectID) : undefined;
                return (
                  <button
                    key={pin.id}
                    type="button"
                    className="pin-card"
                    onClick={() => (pin.kind === 'chat' ? onOpenChat(pin.objectID) : onOpenFolder(pin.objectID))}
                  >
                    <span className="pin-card-top">
                      {pin.kind === 'chat'
                        ? <span className={`chat-avatar avatar-${avatarTone(pin.objectID)}`}>{initials(pin.title)}</span>
                        : <span className="pin-folder-icon"><Folder size={15} /></span>}
                      <Pin size={12} className="pin-mark" />
                    </span>
                    <strong>{pin.title}</strong>
                    {chat ? (
                      <>
                        <span className="pin-card-preview">{previewText(chat)}</span>
                        <span className="pin-card-foot">
                          <StatusChip chat={chat} catalog={catalog} />
                          {chat.unreadCount > 0 && <span className="unread-count">{chat.unreadCount}</span>}
                        </span>
                      </>
                    ) : <span className="pin-card-preview">{pin.kind === 'folder' ? 'Папка MorganCRM' : 'Открыть диалог'}</span>}
                  </button>
                );
              })}
            </div>
          ) : <EmptyState title="Пока ничего не закреплено" copy="Закрепите чат или папку — они всегда будут здесь." />}
        </section>

        <section className="focus-section">
          <SectionHeading title="План дня" subtitle="Задачи со сроком на сегодня" count={todayTasks.length} />
          {todayTasks.length || openTasks.length ? (
            <div className="task-board">
              {(todayTasks.length ? todayTasks : openTasks.slice(0, 8)).map((task) => (
                <div key={task.id} className={`focus-task ${task.isCompleted ? 'complete' : ''}`}>
                  <button type="button" className="task-check" aria-label="Выполнено" onClick={() => onToggleTask(task)}>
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
                      <em className={isOverdue(task.dueDate) && !task.isCompleted ? 'overdue' : ''}>{formatDueDate(task.dueDate)}</em>
                    </small>
                  </button>
                </div>
              ))}
            </div>
          ) : <EmptyState title="Задач на сегодня нет" copy="Добавляйте задачи прямо в карточке клиента." />}
        </section>
      </div>

      <div className="focus-columns">
        <section className="focus-section">
          <SectionHeading title="Сегодня писали" subtitle="Рабочие диалоги с сегодняшней активностью" count={todayChats.length} />
          {todayChats.length ? (
            <div className="recent-chat-list">
              {todayChats.slice(0, 10).map((chat) => (
                <button key={chat.id} type="button" className="recent-chat" onClick={() => onOpenChat(chat.id)}>
                  <span className={`chat-avatar avatar-${avatarTone(chat.id)}`}>{initials(chat.title)}</span>
                  <span className="recent-chat-copy">
                    <b>{chat.title}</b>
                    <small>{previewText(chat)}</small>
                  </span>
                  <span className="recent-chat-side">
                    {chat.priority !== 'none' && <Flag size={11} className={`priority-${chat.priority}`} />}
                    {chat.unreadCount > 0 && <span className="unread-count">{chat.unreadCount}</span>}
                    <time>{formatListTime(chat.lastMessageAt)}</time>
                  </span>
                </button>
              ))}
            </div>
          ) : <EmptyState title="Сегодня тихо" copy="Здесь появятся рабочие чаты с сегодняшними сообщениями." />}
        </section>

        <section className="focus-section">
          <SectionHeading title="Заметки" subtitle="Закреплённые заметки по клиентам" count={notes.length} />
          {notes.length ? (
            <div className="note-list">
              {notes.map((note) => (
                <button key={note.id} type="button" className="note-card" onClick={() => onOpenChat(note.chatID)}>
                  <span className="note-card-top"><NotebookPen size={12} /> {note.chatTitle}</span>
                  <p>{note.text}</p>
                </button>
              ))}
            </div>
          ) : <EmptyState title="Закреплённых заметок нет" copy="Закрепите заметку в карточке клиента, чтобы держать её на виду." />}
        </section>
      </div>
    </main>
  );
}

function StatusChip({ chat, catalog }: { chat: Chat; catalog: CRMCatalog }) {
  const status = statusOf(chat, catalog.statuses);
  if (!status || status.role === 'none') return null;
  return <span className={`status-badge tone-${status.color}`}>{status.title}</span>;
}

function SectionHeading({ title, subtitle, count }: { title: string; subtitle: string; count: number }) {
  return (
    <div className="focus-section-heading">
      <div><h2>{title}</h2><p>{subtitle}</p></div>
      <span className="section-count">{count}</span>
    </div>
  );
}

function Metric({ icon, label, value, accent = false }: { icon: React.ReactNode; label: string; value: number | string; accent?: boolean }) {
  return (
    <div className={`focus-metric ${accent ? 'attention' : ''}`}>
      <span className="metric-icon">{icon}</span>
      <span className="metric-label">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function EmptyState({ title, copy }: { title: string; copy: string }) {
  return <div className="empty-state"><strong>{title}</strong><p>{copy}</p></div>;
}
