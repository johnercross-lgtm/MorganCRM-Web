'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, LoaderCircle, TriangleAlert, X } from 'lucide-react';

import { aiproject, type ApTask, type ApTaskInput, type ApWritePlan, type ApWriteResult } from '@/lib/aiproject';

/** Prefers the Russian message the service sends; falls back to a plain one. */
const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Не удалось выполнить действие.');

type Step =
  | { kind: 'form' }
  | { kind: 'review'; plan: ApWritePlan }
  | { kind: 'result'; result: ApWriteResult };

type Props = {
  title: string;
  /** Builds the plan on the service; nothing is sent to AI Project at this point. */
  buildPlan: (allowDuplicate: boolean) => Promise<ApWritePlan>;
  form: React.ReactNode;
  canSubmit: boolean;
  onClose: () => void;
  onDone: () => void;
};

/**
 * The only way a write leaves this screen: a form, then a review of exactly what will change ("план"), then an explicit
 * confirmation, then the verified result. Closing at any step before the confirmation sends nothing.
 */
export function WriteDialog({ title, buildPlan, form, canSubmit, onClose, onDone }: Props) {
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  const plan = (allowDuplicate: boolean) => run(async () => setStep({ kind: 'review', plan: await buildPlan(allowDuplicate) }));
  const confirm = (planId: string) => run(async () => { const result = await aiproject.confirm(planId); setStep({ kind: 'result', result }); if (result.ok) onDone(); });
  const close = () => { if (step.kind === 'review') void aiproject.cancel(step.plan.planId).catch(() => undefined); onClose(); };

  return createPortal(
    <div className="ap-modal-back" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) close(); }}>
      <div className="ap-modal" role="dialog" aria-modal="true" aria-label={title}>
        <header><b>{title}</b><button className="ap-icon" onClick={close} aria-label="Закрыть"><X size={14} /></button></header>

        {step.kind === 'form' && (
          <form onSubmit={(e) => { e.preventDefault(); void plan(false); }}>
            {form}
            {error && <p className="ap-form-error">{error}</p>}
            <footer><button type="button" className="ap-btn" onClick={close}>Отмена</button><button type="submit" className="ap-btn primary" disabled={busy || !canSubmit}>{busy ? <LoaderCircle className="ap-spin" size={13} /> : null} Проверить изменения</button></footer>
          </form>
        )}

        {step.kind === 'review' && (
          <div className="ap-review">
            <p className="ap-muted">Проект: <b>{step.plan.projectName}</b> <code>{step.plan.projectId}</code></p>
            <p className="ap-review-lead">Будет записано в AI Project:</p>
            <table className="ap-table"><tbody>
              {step.plan.changes.map((c) => <tr key={c.label}><th>{c.label}</th><td>{c.from ? <><s>{c.from}</s> → <b>{c.to}</b></> : <b>{c.to}</b>}</td></tr>)}
            </tbody></table>
            {step.plan.warnings.map((w) => <p key={w} className="ap-form-warn"><TriangleAlert size={12} /> {w}</p>)}
            {step.plan.blockers.map((b) => <p key={b} className="ap-form-error"><TriangleAlert size={12} /> {b}</p>)}
            {error && <p className="ap-form-error">{error}</p>}
            <footer>
              <button className="ap-btn" onClick={() => { void aiproject.cancel(step.plan.planId).catch(() => undefined); setStep({ kind: 'form' }); setError(''); }}>Назад</button>
              {step.plan.blockers.length > 0 && step.plan.action === 'create_task' && <button className="ap-btn" disabled={busy} onClick={() => void plan(true)}>Всё равно создать дубль</button>}
              <button className="ap-btn primary" disabled={busy || step.plan.blockers.length > 0} onClick={() => void confirm(step.plan.planId)}>{busy ? <LoaderCircle className="ap-spin" size={13} /> : null} Подтвердить и записать</button>
            </footer>
          </div>
        )}

        {step.kind === 'result' && (
          <div className="ap-review">
            <p className={step.result.ok && step.result.verified !== false ? 'ap-form-ok' : 'ap-form-error'}>{step.result.ok && step.result.verified !== false ? <CheckCircle2 size={14} /> : <TriangleAlert size={14} />} {step.result.message}</p>
            {step.result.mismatches && step.result.mismatches.length > 0 && <ul className="ap-mismatch">{step.result.mismatches.map((m) => <li key={m.field}>{m.field}: ожидалось «{m.expected}», в AI Project «{m.actual}»</li>)}</ul>}
            {step.result.server && <p className="ap-muted">Сейчас в AI Project: {Object.entries(step.result.server).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ')}</p>}
            {error && <p className="ap-form-error">{error}</p>}
            <footer>
              {step.result.retryable && <button className="ap-btn primary" disabled={busy} onClick={() => void confirm(step.result.planId)}>{busy ? <LoaderCircle className="ap-spin" size={13} /> : null} Проверить</button>}
              <button className="ap-btn" onClick={onClose}>Закрыть</button>
            </footer>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function ProjectPeopleDialog({ projectID, people, integratorId, managerId, onClose, onDone }: { projectID: string; people: { id: string; name: string }[]; integratorId: string | null; managerId: string | null; onClose: () => void; onDone: () => void }) {
  const [integrator, setIntegrator] = useState(integratorId ?? '');
  const [manager, setManager] = useState(managerId ?? '');
  const patch: { integratorId?: string; managerId?: string } = {};
  if (integrator !== (integratorId ?? '')) patch.integratorId = integrator;
  if (manager !== (managerId ?? '')) patch.managerId = manager;
  const options = (current: string) => [...(current && !people.some((x) => x.id === current) ? [{ id: current, name: current }] : []), ...people].map((x) => <option key={x.id} value={x.id}>{x.name}</option>);
  return (
    <WriteDialog
      title="Интегратор и менеджер"
      canSubmit={Object.keys(patch).length > 0}
      form={<div className="ap-fields">
        <label>Интегратор<select value={integrator} onChange={(e) => setIntegrator(e.target.value)}>{!integrator && <option value="">—</option>}{options(integrator)}</select></label>
        <label>Менеджер<select value={manager} onChange={(e) => setManager(e.target.value)}>{!manager && <option value="">—</option>}{options(manager)}</select></label>
      </div>}
      buildPlan={() => aiproject.planProject(projectID, patch)}
      onClose={onClose} onDone={onDone}
    />
  );
}

type FieldsProps = {
  value: { title: string; description: string; status: string; priority: 'low' | 'medium' | 'high'; deadline: string; responsible: string };
  onChange: (patch: Partial<FieldsProps['value']>) => void;
  columns?: { id: string; title: string }[];
  responsibles: string[];
  withStatus: boolean;
};

function Fields({ value, onChange, columns = [], responsibles, withStatus }: FieldsProps) {
  return (
    <div className="ap-fields">
      <label className="wide">Название<input value={value.title} maxLength={200} autoFocus onChange={(e) => onChange({ title: e.target.value })} /></label>
      <label className="wide">Описание<textarea rows={3} value={value.description} maxLength={2000} onChange={(e) => onChange({ description: e.target.value })} /></label>
      {withStatus && <label>Статус<select value={value.status} onChange={(e) => onChange({ status: e.target.value })}>{columns.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>}
      <label>Приоритет<select value={value.priority} onChange={(e) => onChange({ priority: e.target.value as FieldsProps['value']['priority'] })}><option value="low">Низкий</option><option value="medium">Средний</option><option value="high">Высокий</option></select></label>
      <label>Срок<input type="date" value={value.deadline} onChange={(e) => onChange({ deadline: e.target.value })} /></label>
      <label>Ответственный<input list="ap-responsibles" value={value.responsible} maxLength={80} placeholder="как в AI Project" onChange={(e) => onChange({ responsible: e.target.value })} /><datalist id="ap-responsibles">{responsibles.map((r) => <option key={r} value={r} />)}</datalist></label>
    </div>
  );
}

type NewTaskProps = {
  projectID: string; responsibles: string[]; onClose: () => void; onDone: () => void;
  /** A task made from chat messages starts with their text and may be filed under any of the chat's projects. */
  initial?: { title: string; description: string }; projects?: { id: string; name: string }[]; heading?: string;
};

export function NewTaskDialog({ projectID: firstProject, responsibles, onClose, onDone, initial, projects, heading }: NewTaskProps) {
  const [v, setV] = useState<FieldsProps['value']>({ title: initial?.title ?? '', description: initial?.description ?? '', status: 'todo', priority: 'medium', deadline: '', responsible: '' });
  const [projectID, setProjectID] = useState(firstProject);
  return (
    <WriteDialog
      title={heading ?? 'Новая задача'}
      canSubmit={v.title.trim().length > 0}
      form={<>
        {projects && projects.length > 1 && <div className="ap-fields"><label className="wide">Проект<select value={projectID} onChange={(e) => setProjectID(e.target.value)}>{projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label></div>}
        <Fields value={v} onChange={(p) => setV((x) => ({ ...x, ...p }))} responsibles={responsibles} withStatus={false} />
      </>}
      buildPlan={(allowDuplicate) => aiproject.planCreate(projectID, { title: v.title, description: v.description, priority: v.priority, deadline: v.deadline, responsible: v.responsible }, allowDuplicate)}
      onClose={onClose} onDone={onDone}
    />
  );
}

export function EditTaskDialog({ projectID, task, columns, responsibles, onClose, onDone }: { projectID: string; task: ApTask; columns: { id: string; title: string }[]; responsibles: string[]; onClose: () => void; onDone: () => void }) {
  const start: FieldsProps['value'] = { title: task.title, description: task.description, status: task.status, priority: task.priority === 'critical' ? 'high' : task.priority, deadline: task.deadline ? task.deadline.slice(0, 10) : '', responsible: task.responsible ?? '' };
  const [v, setV] = useState(start);
  // Only what the person actually changed goes into the plan: a field left alone is never rewritten.
  const patch: ApTaskInput = {};
  for (const key of ['title', 'description', 'status', 'priority', 'deadline', 'responsible'] as const) if (v[key] !== start[key]) (patch as Record<string, string>)[key] = v[key];
  return (
    <WriteDialog
      title="Изменить задачу"
      canSubmit={Object.keys(patch).length > 0 && v.title.trim().length > 0}
      form={<Fields value={v} onChange={(p) => setV((x) => ({ ...x, ...p }))} columns={columns} responsibles={responsibles} withStatus />}
      buildPlan={() => aiproject.planUpdate(projectID, task.legacyId ?? task.id, patch)}
      onClose={onClose} onDone={onDone}
    />
  );
}
