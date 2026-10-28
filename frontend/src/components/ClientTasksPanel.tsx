'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarDays, Check, ChevronLeft, ChevronRight, Clock, Flag, ListTodo, Pencil, Plus, Sparkles, StickyNote,
  Trash2, X,
} from 'lucide-react';
import {
  dateInputValue, dayKey, deadlineFromInputs, formatDueDate, formatTaskDue, isTaskOverdue, timeInputValue, toDate,
} from '@/lib/crm';
import type { Chat, CRMTask, CRMTaskInput, CRMTaskPriority } from '@/lib/types';

export type NextActionPatch = { nextAction?: string; nextActionDueAt?: string; clearNextActionDueAt?: boolean };

type Props = {
  chat: Chat;
  tasks: CRMTask[];
  onClose: () => void;
  onCreate: (input: CRMTaskInput & { title: string }) => Promise<void>;
  onUpdate: (task: CRMTask, input: CRMTaskInput) => Promise<void>;
  onToggle: (task: CRMTask) => Promise<void>;
  onDelete: (task: CRMTask) => Promise<void>;
  onSaveNextAction: (patch: NextActionPatch) => Promise<void>;
};

type Filter = 'open' | 'today' | 'overdue' | 'upcoming' | 'undated' | 'done';

const FILTERS: { id: Filter; title: string }[] = [
  { id: 'open', title: 'Активные' },
  { id: 'today', title: 'Сегодня' },
  { id: 'overdue', title: 'Просрочено' },
  { id: 'upcoming', title: 'Предстоящие' },
  { id: 'undated', title: 'Без срока' },
  { id: 'done', title: 'Выполненные' },
];

export const PRIORITY_LABELS: Record<CRMTaskPriority, string> = {
  none: 'Без приоритета',
  low: 'Низкий',
  medium: 'Средний',
  high: 'Высокий',
};

const PRIORITY_RANK: Record<CRMTaskPriority, number> = { high: 0, medium: 1, low: 2, none: 3 };
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function startOfDay(date: Date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
function addDays(date: Date, days: number) { const next = new Date(date); next.setDate(next.getDate() + days); return next; }
function daysFromToday(value: CRMTask['dueDate'], now: Date) {
  const date = toDate(value);
  if (!date) return undefined;
  return Math.round((startOfDay(date).valueOf() - startOfDay(now).valueOf()) / 86_400_000);
}

/** Open tasks first by deadline, then by priority, then by creation. */
export function sortTasks(tasks: CRMTask[]): CRMTask[] {
  return [...tasks].sort((left, right) => {
    const leftDue = toDate(left.dueDate)?.valueOf() ?? Number.POSITIVE_INFINITY;
    const rightDue = toDate(right.dueDate)?.valueOf() ?? Number.POSITIVE_INFINITY;
    if (leftDue !== rightDue) return leftDue - rightDue;
    const byPriority = PRIORITY_RANK[left.priority ?? 'none'] - PRIORITY_RANK[right.priority ?? 'none'];
    if (byPriority) return byPriority;
    return (toDate(left.createdAt)?.valueOf() ?? 0) - (toDate(right.createdAt)?.valueOf() ?? 0);
  });
}

export function filterTasks(tasks: CRMTask[], filter: Filter, now = new Date()): CRMTask[] {
  return tasks.filter((task) => {
    if (filter === 'done') return task.isCompleted;
    if (task.isCompleted) return false;
    const days = daysFromToday(task.dueDate, now);
    switch (filter) {
      case 'open': return true;
      case 'today': return days === 0 && !isTaskOverdue(task, now);
      case 'overdue': return isTaskOverdue(task, now);
      case 'upcoming': return days !== undefined && days > 0;
      case 'undated': return days === undefined;
    }
  });
}

/** Buckets for the "Активные" list, in reading order. */
export function groupOpenTasks(tasks: CRMTask[], now = new Date()) {
  const groups: { id: string; title: string; tasks: CRMTask[] }[] = [
    { id: 'overdue', title: 'Просрочено', tasks: [] },
    { id: 'today', title: 'Сегодня', tasks: [] },
    { id: 'tomorrow', title: 'Завтра', tasks: [] },
    { id: 'week', title: 'На этой неделе', tasks: [] },
    { id: 'later', title: 'Позже', tasks: [] },
    { id: 'undated', title: 'Без срока', tasks: [] },
  ];
  const bucket = (id: string) => groups.find((group) => group.id === id)!.tasks;
  for (const task of sortTasks(tasks)) {
    const days = daysFromToday(task.dueDate, now);
    if (isTaskOverdue(task, now)) bucket('overdue').push(task);
    else if (days === undefined) bucket('undated').push(task);
    else if (days <= 0) bucket('today').push(task);
    else if (days === 1) bucket('tomorrow').push(task);
    else if (days <= 7) bucket('week').push(task);
    else bucket('later').push(task);
  }
  return groups.filter((group) => group.tasks.length > 0);
}

export function ClientTasksPanel({ chat, tasks, onClose, onCreate, onUpdate, onToggle, onDelete, onSaveNextAction }: Props) {
  const [filter, setFilter] = useState<Filter>('open');
  const [selectedDay, setSelectedDay] = useState<string>();
  const [editingID, setEditingID] = useState<string>();
  const [error, setError] = useState('');
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = async (work: Promise<void>) => {
    setError('');
    try { await work; } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить задачу.');
      throw reason;
    }
  };

  const now = new Date();
  const counts = Object.fromEntries(FILTERS.map(({ id }) => [id, filterTasks(tasks, id, now).length])) as Record<Filter, number>;
  const dayTasks = selectedDay
    ? sortTasks(tasks.filter((task) => { const date = toDate(task.dueDate); return date && dayKey(date) === selectedDay; }))
    : [];
  const groups = selectedDay
    ? [{ id: 'day', title: formatDayTitle(selectedDay), tasks: dayTasks }]
    : filter === 'open'
      ? groupOpenTasks(filterTasks(tasks, 'open', now), now)
      : [{ id: filter, title: '', tasks: filter === 'done'
        ? [...filterTasks(tasks, 'done', now)].sort((a, b) => (toDate(b.completedAt)?.valueOf() ?? 0) - (toDate(a.completedAt)?.valueOf() ?? 0))
        : sortTasks(filterTasks(tasks, filter, now)) }];
  const isEmpty = groups.every((group) => group.tasks.length === 0);

  const renderRow = (task: CRMTask) => editingID === task.id ? (
    <TaskEditor
      key={task.id}
      task={task}
      onCancel={() => setEditingID(undefined)}
      onSave={(input) => run(onUpdate(task, input)).then(() => setEditingID(undefined))}
      onDelete={() => run(onDelete(task)).then(() => setEditingID(undefined))}
    />
  ) : (
    <TaskRow
      key={task.id}
      task={task}
      now={now}
      onToggle={() => void run(onToggle(task)).catch(() => undefined)}
      onEdit={() => setEditingID(task.id)}
      onDelete={() => {
        if (window.confirm(`Удалить задачу «${task.title}»?`)) void run(onDelete(task)).catch(() => undefined);
      }}
    />
  );

  return createPortal(
    <div className="cc-theme cc-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="cc-tasks-dialog" role="dialog" aria-modal="true" aria-labelledby="cc-tasks-title">
        <header className="cc-tasks-header">
          <span className="cc-tasks-icon"><ListTodo size={17} /></span>
          <div>
            <h2 id="cc-tasks-title">Задачи</h2>
            <p>{chat.title}</p>
          </div>
          <button type="button" className="cc-icon-button" onClick={onClose} aria-label="Закрыть задачи"><X size={16} /></button>
        </header>

        <div className="cc-tasks-body">
          <div className="cc-tasks-main">
            <NextActionCard chat={chat} onSave={(patch) => run(onSaveNextAction(patch))} />

            <TaskComposer
              defaultDay={selectedDay}
              onCreate={(input) => run(onCreate(input))}
            />

            <div className="cc-segmented" role="tablist" aria-label="Фильтр задач">
              {FILTERS.map(({ id, title }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={!selectedDay && filter === id}
                  className={`${!selectedDay && filter === id ? 'active' : ''} ${id === 'overdue' && counts.overdue ? 'alert' : ''}`}
                  onClick={() => { setSelectedDay(undefined); setFilter(id); }}
                >
                  {title}{counts[id] > 0 && <em>{counts[id]}</em>}
                </button>
              ))}
            </div>

            {selectedDay && (
              <div className="cc-day-filter">
                <CalendarDays size={13} /> {formatDayTitle(selectedDay)}
                <button type="button" onClick={() => setSelectedDay(undefined)} aria-label="Сбросить день"><X size={12} /></button>
              </div>
            )}

            {error && <p className="cc-error" role="alert">{error}</p>}

            <div className="cc-task-list" aria-live="polite">
              {isEmpty ? (
                <div className="cc-empty">
                  <Sparkles size={18} />
                  <strong>{selectedDay ? 'На этот день задач нет' : filter === 'done' ? 'Выполненных задач пока нет' : 'Здесь пусто'}</strong>
                  <span>{selectedDay ? 'Новая задача будет запланирована на выбранный день.' : 'Добавьте задачу выше — с датой, временем и приоритетом.'}</span>
                </div>
              ) : groups.map((group) => (
                <section key={group.id} className={`cc-task-group group-${group.id}`}>
                  {group.title && <h3>{group.title}<span>{group.tasks.length}</span></h3>}
                  <ul>{group.tasks.map(renderRow)}</ul>
                </section>
              ))}
            </div>
          </div>

          <aside className="cc-tasks-side">
            <MonthCalendar
              tasks={tasks}
              nextActionDueAt={chat.nextAction?.trim() ? chat.nextActionDueAt : undefined}
              selectedDay={selectedDay}
              onSelect={(day) => setSelectedDay((current) => current === day ? undefined : day)}
            />
            <TaskStats tasks={tasks} now={now} />
          </aside>
        </div>
      </section>
    </div>,
    document.body,
  );
}

function formatDayTitle(key: string) {
  const date = new Date(`${key}T12:00:00`);
  const relative = formatDueDate(date.valueOf() / 1000);
  const full = date.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  return ['Сегодня', 'Завтра', 'Вчера'].includes(relative) ? `${relative}, ${full}` : full;
}

function NextActionCard({ chat, onSave }: { chat: Chat; onSave: (patch: NextActionPatch) => Promise<void> }) {
  const [text, setText] = useState(chat.nextAction ?? '');
  useEffect(() => { setText(chat.nextAction ?? ''); }, [chat.id, chat.nextAction]);
  const due = chat.nextActionDueAt;
  const overdue = isTaskOverdue({ dueDate: due, isCompleted: false });

  const commit = () => {
    if (text.trim() !== (chat.nextAction ?? '').trim()) void onSave({ nextAction: text.trim() }).catch(() => undefined);
  };

  return (
    <section className="cc-next-action">
      <div className="cc-next-action-head">
        <span><Sparkles size={13} /> Следующее действие</span>
        <em title="Следующее действие показывается в Фокусе">в Фокусе</em>
      </div>
      <input
        value={text}
        placeholder="Что сделать дальше с этим клиентом?"
        aria-label="Следующее действие"
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') { event.preventDefault(); setText(chat.nextAction ?? ''); event.currentTarget.blur(); }
        }}
      />
      <div className="cc-next-action-due">
        <label className={`cc-date-chip ${overdue ? 'overdue' : ''}`}>
          <CalendarDays size={12} />
          <span>{due ? formatDueDate(due) : 'Добавить срок'}</span>
          <input
            type="date"
            aria-label="Срок следующего действия"
            value={dateInputValue(due)}
            onChange={(event) => {
              const deadline = deadlineFromInputs(event.target.value);
              void onSave(deadline ? { nextActionDueAt: deadline.dueDate } : { clearNextActionDueAt: true }).catch(() => undefined);
            }}
          />
        </label>
        {due && (
          <button type="button" className="cc-link-button" onClick={() => void onSave({ clearNextActionDueAt: true }).catch(() => undefined)}>
            Убрать срок
          </button>
        )}
      </div>
    </section>
  );
}

function TaskComposer({ defaultDay, onCreate }: { defaultDay?: string; onCreate: (input: CRMTaskInput & { title: string }) => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [day, setDay] = useState(defaultDay ?? '');
  const [time, setTime] = useState('');
  const [priority, setPriority] = useState<CRMTaskPriority>('none');
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setDay(defaultDay ?? ''); }, [defaultDay]);

  const quickDays = useMemo(() => {
    const today = new Date();
    return [
      { label: 'Сегодня', value: dayKey(today) },
      { label: 'Завтра', value: dayKey(addDays(today, 1)) },
      { label: 'Через неделю', value: dayKey(addDays(today, 7)) },
    ];
  }, []);

  const submit = async () => {
    const clean = title.trim();
    if (!clean || busy) return;
    const deadline = deadlineFromInputs(day, time);
    setBusy(true);
    try {
      await onCreate({
        title: clean,
        ...(deadline ?? {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(priority !== 'none' ? { priority } : {}),
      });
      setTitle(''); setTime(''); setNote(''); setShowNote(false); setPriority('none');
      setDay(defaultDay ?? '');
    } catch { /* the panel shows the error */ } finally { setBusy(false); }
  };

  return (
    <form className="cc-composer" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className="cc-composer-line">
        <Plus size={15} className="cc-composer-plus" />
        <input
          autoFocus
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Новая задача…"
          aria-label="Новая задача"
        />
        <button type="submit" className="cc-primary" disabled={!title.trim() || busy}>Добавить</button>
      </div>
      <div className="cc-composer-options">
        {quickDays.map((quick) => (
          <button
            key={quick.value}
            type="button"
            className={`cc-chip-button ${day === quick.value ? 'active' : ''}`}
            onClick={() => setDay((current) => current === quick.value ? '' : quick.value)}
          >{quick.label}</button>
        ))}
        <label className="cc-field-chip">
          <CalendarDays size={12} />
          <input type="date" value={day} onChange={(event) => setDay(event.target.value)} aria-label="Дата задачи" />
        </label>
        <label className={`cc-field-chip ${day ? '' : 'disabled'}`}>
          <Clock size={12} />
          <input type="time" value={time} disabled={!day} onChange={(event) => setTime(event.target.value)} aria-label="Время задачи" />
        </label>
        <PrioritySelect value={priority} onChange={setPriority} />
        <button
          type="button"
          className={`cc-chip-button ${showNote ? 'active' : ''}`}
          onClick={() => setShowNote((current) => !current)}
          aria-pressed={showNote}
        ><StickyNote size={12} /> Заметка</button>
      </div>
      {showNote && (
        <textarea
          className="cc-composer-note"
          value={note}
          rows={2}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Детали, контекст, ссылки…"
          aria-label="Заметка к задаче"
        />
      )}
    </form>
  );
}

function PrioritySelect({ value, onChange }: { value: CRMTaskPriority; onChange: (value: CRMTaskPriority) => void }) {
  return (
    <label className={`cc-field-chip priority-${value}`}>
      <Flag size={12} />
      <select value={value} onChange={(event) => onChange(event.target.value as CRMTaskPriority)} aria-label="Приоритет задачи">
        {(Object.keys(PRIORITY_LABELS) as CRMTaskPriority[]).map((key) => (
          <option key={key} value={key}>{PRIORITY_LABELS[key]}</option>
        ))}
      </select>
    </label>
  );
}

function TaskRow({ task, now, onToggle, onEdit, onDelete }: {
  task: CRMTask;
  now: Date;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const overdue = isTaskOverdue(task, now);
  const priority = task.priority ?? 'none';
  return (
    <li className={`cc-task-row ${task.isCompleted ? 'done' : ''} ${overdue ? 'overdue' : ''} priority-${priority}`}>
      <button
        type="button"
        className="cc-check"
        role="checkbox"
        aria-checked={task.isCompleted}
        aria-label={task.isCompleted ? `Вернуть «${task.title}» в работу` : `Выполнить «${task.title}»`}
        onClick={onToggle}
      >{task.isCompleted && <Check size={11} />}</button>
      <button type="button" className="cc-task-main" onClick={onEdit} aria-label={`Изменить «${task.title}»`}>
        <span className="cc-task-title">{task.title}</span>
        {task.note && <span className="cc-task-note">{task.note}</span>}
        <span className="cc-task-meta">
          {task.dueDate && <span className="cc-task-due"><Clock size={11} />{formatTaskDue(task)}</span>}
          {priority !== 'none' && <span className="cc-task-priority"><Flag size={11} />{PRIORITY_LABELS[priority]}</span>}
        </span>
      </button>
      <div className="cc-row-actions">
        <button type="button" className="cc-icon-button" onClick={onEdit} aria-label="Изменить задачу" title="Изменить"><Pencil size={13} /></button>
        <button type="button" className="cc-icon-button danger" onClick={onDelete} aria-label="Удалить задачу" title="Удалить"><Trash2 size={13} /></button>
      </div>
    </li>
  );
}

function TaskEditor({ task, onCancel, onSave, onDelete }: {
  task: CRMTask;
  onCancel: () => void;
  onSave: (input: CRMTaskInput) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [title, setTitle] = useState(task.title);
  const [note, setNote] = useState(task.note ?? '');
  const [day, setDay] = useState(dateInputValue(task.dueDate));
  const [time, setTime] = useState(task.hasExplicitTime ? timeInputValue(task.dueDate) : '');
  const [priority, setPriority] = useState<CRMTaskPriority>(task.priority ?? 'none');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!title.trim() || busy) return;
    const deadline = deadlineFromInputs(day, time);
    setBusy(true);
    try {
      await onSave({
        title: title.trim(),
        note: note.trim(),
        priority,
        ...(deadline ?? { clearDueDate: true }),
      });
    } catch { setBusy(false); }
  };

  return (
    <li className="cc-task-editor">
      <form
        onSubmit={(event) => { event.preventDefault(); void save(); }}
        onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onCancel(); } }}
      >
        <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} aria-label="Название задачи" placeholder="Название задачи" />
        <textarea value={note} rows={2} onChange={(event) => setNote(event.target.value)} aria-label="Заметка к задаче" placeholder="Заметка" />
        <div className="cc-composer-options">
          <label className="cc-field-chip">
            <CalendarDays size={12} />
            <input type="date" value={day} onChange={(event) => setDay(event.target.value)} aria-label="Дата задачи" />
          </label>
          <label className={`cc-field-chip ${day ? '' : 'disabled'}`}>
            <Clock size={12} />
            <input type="time" value={time} disabled={!day} onChange={(event) => setTime(event.target.value)} aria-label="Время задачи" />
          </label>
          {day && <button type="button" className="cc-link-button" onClick={() => { setDay(''); setTime(''); }}>Без срока</button>}
          <PrioritySelect value={priority} onChange={setPriority} />
        </div>
        <div className="cc-editor-actions">
          <button type="button" className="cc-ghost danger" onClick={() => {
            if (window.confirm(`Удалить задачу «${task.title}»?`)) void onDelete().catch(() => undefined);
          }}><Trash2 size={13} /> Удалить</button>
          <span />
          <button type="button" className="cc-ghost" onClick={onCancel}>Отмена</button>
          <button type="submit" className="cc-primary" disabled={!title.trim() || busy}>Сохранить</button>
        </div>
      </form>
    </li>
  );
}

function MonthCalendar({ tasks, nextActionDueAt, selectedDay, onSelect }: {
  tasks: CRMTask[];
  nextActionDueAt?: CRMTask['dueDate'];
  selectedDay?: string;
  onSelect: (day: string) => void;
}) {
  const [month, setMonth] = useState(() => { const today = new Date(); return new Date(today.getFullYear(), today.getMonth(), 1); });
  const todayKey = dayKey(new Date());
  const nextActionKey = toDate(nextActionDueAt) ? dayKey(toDate(nextActionDueAt)!) : undefined;

  const byDay = useMemo(() => {
    const map = new Map<string, { open: number; overdue: number; done: number }>();
    const now = new Date();
    for (const task of tasks) {
      const date = toDate(task.dueDate);
      if (!date) continue;
      const key = dayKey(date);
      const entry = map.get(key) ?? { open: 0, overdue: 0, done: 0 };
      if (task.isCompleted) entry.done += 1;
      else if (isTaskOverdue(task, now)) entry.overdue += 1;
      else entry.open += 1;
      map.set(key, entry);
    }
    return map;
  }, [tasks]);

  const cells = useMemo(() => {
    const offset = (month.getDay() + 6) % 7; // Monday first
    const first = addDays(month, -offset);
    return Array.from({ length: 42 }, (_, index) => addDays(first, index));
  }, [month]);

  const title = month.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });

  return (
    <section className="cc-calendar" aria-label="Календарь задач">
      <header>
        <strong>{title.charAt(0).toLocaleUpperCase('ru-RU') + title.slice(1)}</strong>
        <div>
          <button type="button" className="cc-icon-button" aria-label="Предыдущий месяц"
            onClick={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1))}><ChevronLeft size={14} /></button>
          <button type="button" className="cc-link-button" onClick={() => {
            const today = new Date();
            setMonth(new Date(today.getFullYear(), today.getMonth(), 1));
            onSelect(todayKey);
          }}>Сегодня</button>
          <button type="button" className="cc-icon-button" aria-label="Следующий месяц"
            onClick={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1))}><ChevronRight size={14} /></button>
        </div>
      </header>
      <div className="cc-calendar-grid" role="grid">
        {WEEKDAYS.map((day) => <span key={day} className="cc-weekday">{day}</span>)}
        {cells.map((date) => {
          const key = dayKey(date);
          const stats = byDay.get(key);
          const total = (stats?.open ?? 0) + (stats?.overdue ?? 0) + (stats?.done ?? 0);
          const outside = date.getMonth() !== month.getMonth();
          return (
            <button
              key={key}
              type="button"
              className={[
                'cc-day', outside && 'outside', key === todayKey && 'today', key === selectedDay && 'selected',
                key === nextActionKey && 'next-action',
              ].filter(Boolean).join(' ')}
              aria-pressed={key === selectedDay}
              aria-label={`${date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}${total ? `, задач: ${total}` : ''}${key === nextActionKey ? ', следующее действие' : ''}`}
              onClick={() => onSelect(key)}
            >
              <span>{date.getDate()}</span>
              {(total > 0 || key === nextActionKey) && (
                <i className="cc-day-dots" aria-hidden="true">
                  {stats?.overdue ? <b className="overdue" /> : null}
                  {stats?.open ? <b className="open" /> : null}
                  {stats?.done && !stats.open && !stats.overdue ? <b className="done" /> : null}
                  {key === nextActionKey ? <b className="next" /> : null}
                </i>
              )}
            </button>
          );
        })}
      </div>
      <footer className="cc-calendar-legend">
        <span><b className="open" />задачи</span>
        <span><b className="overdue" />просрочено</span>
        <span><b className="next" />след. действие</span>
      </footer>
    </section>
  );
}

function TaskStats({ tasks, now }: { tasks: CRMTask[]; now: Date }) {
  const open = tasks.filter((task) => !task.isCompleted);
  const overdue = open.filter((task) => isTaskOverdue(task, now)).length;
  const week = open.filter((task) => { const days = daysFromToday(task.dueDate, now); return days !== undefined && days >= 0 && days <= 7; }).length;
  const done = tasks.length - open.length;
  return (
    <dl className="cc-task-stats">
      <div><dt>Активных</dt><dd>{open.length}</dd></div>
      <div className={overdue ? 'alert' : ''}><dt>Просрочено</dt><dd>{overdue}</dd></div>
      <div><dt>На 7 дней</dt><dd>{week}</dd></div>
      <div><dt>Выполнено</dt><dd>{done}</dd></div>
    </dl>
  );
}
