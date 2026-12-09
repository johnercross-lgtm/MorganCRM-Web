'use client';

import { useMemo, useState } from 'react';
import { CalendarClock, Copy, ExternalLink, Folder, MessageSquare, Pencil, Plus, RefreshCw, TriangleAlert, User } from 'lucide-react';

import {
  aiproject, deadlineLabel, formatDateTime, formatDay, PRIORITY_LABEL, statusTone, type ApDetail, type ApTask,
} from '@/lib/aiproject';
import type { Chat, CRMFolder } from '@/lib/types';
import { Empty, Notice, useAsync } from './parts';
import { EditTaskDialog, NewTaskDialog } from './TaskEditor';

type Tab = 'kanban' | 'tasks' | 'history';

type Props = {
  projectID: string;
  folders: CRMFolder[];
  chats: Chat[];
  version: number;
  onOpenChat: (chatID: string) => void;
  onBack?: () => void;
  onChanged: () => void;
};

function TaskCard({ task, today, onEdit }: { task: ApTask; today: string; onEdit?: () => void }) {
  return (
    <article className={`ap-task ${task.overdue ? 'overdue' : ''}`}>
      <b title={task.description || task.title}>{task.title}</b>
      {onEdit && <button className="ap-task-edit" onClick={onEdit} aria-label={`Изменить задачу: ${task.title}`} title="Изменить"><Pencil size={11} /></button>}
      <div className="ap-task-meta">
        <span className={`ap-prio ${task.priority}`}>{PRIORITY_LABEL[task.priority]}</span>
        {task.open && <span className={`ap-due ${task.overdue ? 'bad' : ''}`}><CalendarClock size={11} /> {deadlineLabel(task.deadline, today)}</span>}
        {task.responsible && <span className="ap-who" title={task.responsible}><User size={11} /> {task.responsible}</span>}
      </div>
      {task.category && task.category !== 'task' && <small>{task.category}</small>}
    </article>
  );
}

export function ProjectDetail({ projectID, folders, chats, version, onOpenChat, onBack, onChanged }: Props) {
  const [tab, setTab] = useState<Tab>('kanban');
  const [only, setOnly] = useState<'open' | 'overdue' | 'all'>('open');
  const [copied, setCopied] = useState(false);
  const detail = useAsync<ApDetail>(() => aiproject.project(projectID), [projectID, version]);
  const d = detail.data;
  const [forcing, setForcing] = useState(false);
  const status = useAsync(() => aiproject.status(), [version]);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ApTask | null>(null);
  const [gate, setGate] = useState(false);
  const writesOn = status.data?.writesEnabled === true;

  const refresh = async () => {
    setForcing(true);
    try { await aiproject.project(projectID, true); onChanged(); } finally { setForcing(false); }
  };

  const grouped = useMemo(() => {
    const map = new Map<string, ApTask[]>();
    if (!d) return map;
    for (const col of d.columns) map.set(col.id, []);
    const first = d.columns[0]?.id;
    for (const task of d.tasks) {
      const key = map.has(task.status) ? task.status : first;
      if (key) map.get(key)!.push(task);
    }
    return map;
  }, [d]);

  if (detail.error && !d) return <div className="ap-detail"><Notice tone="bad">{detail.error.message}</Notice></div>;
  if (!d) return <div className="ap-detail"><Empty busy>Загружаю проект…</Empty></div>;

  const p = d.project;
  const linkedFolders = p.links.filter((l) => l.kind === 'folder').map((l) => folders.find((f) => f.id === l.targetId)).filter((f): f is CRMFolder => Boolean(f));
  const linkedChats = p.links.filter((l) => l.kind === 'chat').map((l) => chats.find((c) => c.id === l.targetId)).filter((c): c is Chat => Boolean(c));
  const canWrite = writesOn && p.mine;
  const responsibles = [...new Set(d.tasks.map((t) => t.responsible).filter((r): r is string => Boolean(r)))];
  const edit = (t: ApTask) => (canWrite && t.legacyId ? () => setEditing(t) : undefined);
  const listed = d.tasks.filter((t) => only === 'all' || (only === 'open' ? t.open : t.overdue));

  return (
    <div className="ap-detail">
      <header className="ap-detail-head">
        {onBack && <button className="ap-icon ap-back" onClick={onBack} aria-label="К списку">‹</button>}
        <div className="ap-detail-title">
          <h2 title={p.name}>{p.name}</h2>
          <div className="ap-detail-sub">
            <span className={`ap-badge ${statusTone(p.status)}`}>{p.status || '—'}</span>
            {p.warmth && <span className="ap-badge muted">{p.warmth}</span>}
            {p.company && <span className="ap-muted">{p.company}</span>}
          </div>
        </div>
        <div className="ap-detail-actions">
          <button className="ap-btn" onClick={() => void refresh()} disabled={forcing} title="Перечитать из AI Project"><RefreshCw size={13} className={forcing ? 'ap-spin' : ''} /> Обновить</button>
          <a className="ap-btn" href={p.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} /> Открыть в AI Project</a>
        </div>
      </header>

      {d.stale && <Notice tone="warn">AI Project сейчас недоступен — показаны данные {Math.round(d.ageSec / 60)} мин назад. {d.error?.message}</Notice>}
      {d.sameName.length > 0 && (
        <Notice tone="warn">
          В AI Project есть ещё {d.sameName.length} {d.sameName.length === 1 ? 'проект' : 'проекта(ов)'} с таким же названием. Это разные проекты: различайте их по ID <code>{p.id}</code>.
          {' '}{d.sameName.map((s) => <a key={s.id} href={s.url} target="_blank" rel="noopener noreferrer">{s.id} ({s.status || '—'})</a>).reduce<React.ReactNode[]>((acc, el, i) => (i ? [...acc, ', ', el] : [el]), [])}
        </Notice>
      )}

      <dl className="ap-facts">
        <div><dt>Интегратор</dt><dd>{p.integrator ?? '—'}</dd></div>
        <div><dt>Менеджер</dt><dd>{p.manager ?? '—'}</dd></div>
        <div><dt>Срок проекта</dt><dd>{p.startDate && p.endDate ? `${formatDay(p.startDate)} — ${formatDay(p.endDate)}` : p.endDate ? `до ${formatDay(p.endDate)}` : p.startDate ? `с ${formatDay(p.startDate)}` : '—'}</dd></div>
        <div><dt>Открытых задач</dt><dd>{p.tasks.open}{p.tasks.overdue > 0 && <b className="ap-bad"> · просрочено {p.tasks.overdue}</b>}</dd></div>
        <div><dt>Ближайший срок</dt><dd>{p.nextDeadline ? formatDay(p.nextDeadline) : '—'}</dd></div>
        <div><dt>Последняя активность</dt><dd>{formatDateTime(p.lastActivity)}</dd></div>
        <div className="wide"><dt>ID проекта</dt><dd><code>{p.id}</code> <button className="ap-link" onClick={() => { void navigator.clipboard?.writeText(p.id); setCopied(true); setTimeout(() => setCopied(false), 1500); }}><Copy size={11} /> {copied ? 'скопировано' : 'копировать'}</button></dd></div>
      </dl>
      {p.description && <p className="ap-desc">{p.description}</p>}

      <div className="ap-crm-links">
        <b>В CRM:</b>
        {linkedFolders.length === 0 && linkedChats.length === 0 && <span className="ap-muted">не связан с папкой или чатом — см. вкладку «Связи»</span>}
        {linkedFolders.map((f) => <span key={f.id} className="ap-chip"><Folder size={11} /> {f.title}</span>)}
        {linkedChats.map((c) => <button key={c.id} className="ap-chip click" onClick={() => onOpenChat(c.id)}><MessageSquare size={11} /> {c.title}</button>)}
      </div>

      <nav className="ap-subtabs" aria-label="Разделы проекта">
        {([['kanban', 'Канбан'], ['tasks', `Задачи (${d.tasks.length})`], ['history', 'История']] as [Tab, string][]).map(([id, label]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
        <span className="ap-write-state">
          {canWrite && <button className="ap-btn primary" onClick={() => setCreating(true)}><Plus size={13} /> Новая задача</button>}
          {!p.mine ? <span className="ap-readonly" title="Менять задачи можно только в своих проектах">чужой проект: только чтение</span>
            : writesOn ? <button className="ap-link" onClick={() => void aiproject.writeEnable(false).then(() => { status.reload(); })} title="Выключить запись в AI Project">запись включена · выключить</button>
            : <button className="ap-link" onClick={() => setGate(true)} title="Сейчас раздел только читает данные">только чтение · включить запись</button>}
        </span>
      </nav>

      {gate && (
        <div className="ap-modal-back" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setGate(false); }}>
          <div className="ap-modal" role="dialog" aria-modal="true" aria-label="Включить запись">
            <header><b>Включить запись в AI Project?</b></header>
            <div className="ap-review">
              <p>Можно будет создавать задачи и менять в них статус, срок, ответственного, приоритет, название и описание — только в ваших проектах.</p>
              <ul className="ap-mismatch"><li>Каждое изменение сначала показывается списком «что изменится» и записывается только после вашего подтверждения.</li><li>Удалять ничего нельзя; проекты и встречи не меняются.</li><li>Если задачу успели изменить в AI Project, запись не выполняется.</li><li>Это изменения в рабочей системе компании: убедитесь, что владелец AI Project согласовал такое подключение.</li></ul>
              <footer><button className="ap-btn" onClick={() => setGate(false)}>Отмена</button><button className="ap-btn primary" onClick={() => void aiproject.writeEnable(true).then(() => { setGate(false); status.reload(); })}>Включить запись</button></footer>
            </div>
          </div>
        </div>
      )}
      {creating && <NewTaskDialog projectID={p.id} responsibles={responsibles} onClose={() => setCreating(false)} onDone={() => onChanged()} />}
      {editing && <EditTaskDialog projectID={p.id} task={editing} columns={d.columns} responsibles={responsibles} onClose={() => setEditing(null)} onDone={() => onChanged()} />}

      {tab === 'kanban' && (
        d.tasks.length === 0 ? <Empty>В проекте пока нет задач.</Empty> : (
          <div className="ap-kanban">
            {d.columns.map((col) => {
              const items = grouped.get(col.id) ?? [];
              return (
                <section key={col.id} className="ap-col">
                  <h4>{col.title}<span>{items.length}</span></h4>
                  <div className="ap-col-body">{items.map((t) => <TaskCard key={t.id} task={t} today={d.today} onEdit={edit(t)} />)}{items.length === 0 && <i className="ap-col-empty">пусто</i>}</div>
                </section>
              );
            })}
          </div>
        )
      )}

      {tab === 'tasks' && (
        <div className="ap-tasks">
          <div className="ap-segment">
            {([['open', 'Открытые'], ['overdue', 'Просроченные'], ['all', 'Все']] as ['open' | 'overdue' | 'all', string][]).map(([id, label]) => <button key={id} className={only === id ? 'on' : ''} onClick={() => setOnly(id)}>{label}</button>)}
          </div>
          {listed.length === 0 ? <Empty>Нет задач по этому фильтру.</Empty> : (
            <table className="ap-table">
              <thead><tr><th>Задача</th><th>Статус</th><th>Приоритет</th><th>Срок</th><th>Ответственный</th><th /></tr></thead>
              <tbody>
                {listed.map((t) => (
                  <tr key={t.id} className={t.overdue ? 'overdue' : ''}>
                    <td title={t.description}>{t.title}</td>
                    <td>{d.columns.find((c) => c.id === t.status)?.title ?? t.status}</td>
                    <td><span className={`ap-prio ${t.priority}`}>{PRIORITY_LABEL[t.priority]}</span></td>
                    <td className={t.overdue ? 'ap-bad' : ''}>{t.open ? deadlineLabel(t.deadline, d.today) : formatDay(t.deadline)}</td>
                    <td>{t.responsible ?? '—'}</td>
                    <td>{edit(t) && <button className="ap-link" onClick={edit(t)}><Pencil size={11} /> изменить</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="ap-history">
          {d.eventsNote && <Notice>{d.eventsNote}</Notice>}
          {d.meetings.length > 0 && <div className="ap-meetings"><b>Встречи:</b> {d.meetings.map((m) => <span key={m.id} className="ap-chip">{formatDay(m.date)} · {m.title}</span>)}</div>}
          {d.activity.length === 0 ? <Empty>Событий нет.</Empty> : (
            <ol className="ap-feed">
              {d.activity.map((a, i) => (
                <li key={`${a.at}-${i}`}><time>{formatDateTime(a.at)}</time><span className={`ap-dot ${a.type}`} /><span>{a.text}</span></li>
              ))}
            </ol>
          )}
          <p className="ap-muted ap-foot"><TriangleAlert size={11} /> Журнал событий AI Project ведётся не для всех изменений; «Последняя активность» считается по дате обновления проекта, задач и встреч.</p>
        </div>
      )}
    </div>
  );
}
