'use client';

import { deadlineLabel, formatDay, PRIORITY_LABEL, type ApTask } from '@/lib/aiproject';

/** A plain overview computed from the project's tasks: counts and the problem spots. No AI, nothing is sent anywhere. */
export function Analysis({ tasks, columns, today }: { tasks: ApTask[]; columns: { id: string; title: string }[]; today: string }) {
  if (tasks.length === 0) return <p className="ap-muted">В проекте нет задач для анализа.</p>;
  const open = tasks.filter((t) => t.open);
  const overdue = open.filter((t) => t.overdue);
  const done = tasks.length - open.length;
  const pct = Math.round((done / tasks.length) * 100);
  const noDeadline = open.filter((t) => !t.deadline);
  const noOwner = open.filter((t) => !t.responsible);
  const byStatus = columns.map((c) => ({ label: c.title, n: tasks.filter((t) => t.status === c.id).length }));
  const owners = new Map<string, { open: number; overdue: number }>();
  for (const t of open) { const k = t.responsible || 'не назначен'; const o = owners.get(k) ?? { open: 0, overdue: 0 }; o.open++; if (t.overdue) o.overdue++; owners.set(k, o); }
  const byPriority = (['critical', 'high', 'medium', 'low'] as const).map((p) => ({ p, n: open.filter((t) => t.priority === p).length })).filter((x) => x.n > 0);
  const worst = [...overdue].sort((a, b) => String(a.deadline).localeCompare(String(b.deadline))).slice(0, 5);
  const max = Math.max(1, ...byStatus.map((s) => s.n));
  return (
    <div className="ap-analysis">
      <div className="ap-kpis">
        <div><b>{pct}%</b><span>выполнено ({done} из {tasks.length})</span></div>
        <div><b>{open.length}</b><span>открытых</span></div>
        <div><b className={overdue.length ? 'ap-bad' : ''}>{overdue.length}</b><span>просрочено</span></div>
        <div><b>{noDeadline.length}</b><span>открытых без срока</span></div>
        <div><b>{noOwner.length}</b><span>без ответственного</span></div>
      </div>
      <section><h4>По статусам</h4>{byStatus.map((s) => <div key={s.label} className="ap-bar"><span>{s.label}</span><i style={{ width: `${(s.n / max) * 100}%` }} /><em>{s.n}</em></div>)}</section>
      <section><h4>Нагрузка по ответственным (открытые)</h4>
        {[...owners].sort((a, b) => b[1].open - a[1].open).map(([name, o]) => <div key={name} className="ap-bar"><span>{name}</span><i style={{ width: `${(o.open / Math.max(1, ...[...owners.values()].map((x) => x.open))) * 100}%` }} /><em>{o.open}{o.overdue ? ` · просрочено ${o.overdue}` : ''}</em></div>)}
        {owners.size === 0 && <p className="ap-muted">Открытых задач нет.</p>}
      </section>
      {byPriority.length > 0 && <section><h4>По приоритету (открытые)</h4><p>{byPriority.map((x) => <span key={x.p} className={`ap-prio ${x.p}`}>{PRIORITY_LABEL[x.p]}: {x.n}</span>)}</p></section>}
      {worst.length > 0 && <section><h4>Самые давно просроченные</h4><ul>{worst.map((t) => <li key={t.id}>{t.title} — <span className="ap-bad">{deadlineLabel(t.deadline, today)}</span> <span className="ap-muted">(срок {formatDay(t.deadline)}{t.responsible ? `, ${t.responsible}` : ''})</span></li>)}</ul></section>}
    </div>
  );
}
