'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Check, OctagonX, X } from 'lucide-react';

export type OperationStatus = 'running' | 'succeeded' | 'failed' | 'cancelled';

export type Operation = {
  title: string;
  status: OperationStatus;
  /** What is happening right now, in a sentence. */
  detail?: string;
  /** The item being worked on, shown small. */
  current?: string;
  done: number;
  /** 0 while it is not known yet: the bar then just moves. */
  total: number;
  /** Which of the steps is the current one, 0-based. */
  step?: number;
  steps?: string[];
  startedAt: number;
  /** Seconds since anything changed, as the server sees it. */
  idleSeconds?: number;
  /** Final text, once finished. */
  summary?: string;
  /** Show the unit after the numbers: «файлов», «МБ»… */
  unit?: string;
  /** Show done/total as megabytes instead of a count. */
  bytes?: boolean;
  /** Frozen duration once finished. */
  elapsedSeconds?: number;
};

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
};

const megabytes = (value: number) => `${(value / (1024 * 1024)).toFixed(value < 10 * 1024 * 1024 ? 1 : 0)} МБ`;

/**
 * The status of a long operation: a ring that says it is alive, a bar that fills
 * with the work, which file is in hand, how long it has taken and how long is left.
 * It says so plainly when nothing has moved for a while, so "slow" and "stuck" differ.
 */
export function OperationCard({ operation, onCancel, onClose }: {
  operation: Operation;
  onCancel?: () => void;
  onClose: () => void;
}) {
  const running = operation.status === 'running';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [running]);

  // A finished card tidies itself away; failures stay until read.
  useEffect(() => {
    if (operation.status !== 'succeeded') return undefined;
    const timer = window.setTimeout(onClose, 9_000);
    return () => window.clearTimeout(timer);
  }, [operation.status, onClose]);

  const elapsed = operation.elapsedSeconds ?? (now - operation.startedAt) / 1000;
  const known = operation.total > 0;
  const fraction = running ? (known ? Math.min(1, operation.done / operation.total) : 0) : operation.status === 'succeeded' ? 1 : (known ? Math.min(1, operation.done / operation.total) : 0);
  const percent = Math.round(fraction * 100);
  const remaining = running && known && operation.done > 0 && elapsed > 1.5 ? (elapsed / operation.done) * (operation.total - operation.done) : undefined;
  const stalled = running && (operation.idleSeconds ?? 0) > 12;
  const numbers = known
    ? operation.bytes
      ? `${megabytes(operation.done)} из ${megabytes(operation.total)}`
      : `${operation.done} из ${operation.total}${operation.unit ? ` ${operation.unit}` : ''}`
    : undefined;

  return (
    <aside className={`op-card is-${operation.status}`} role="status" aria-live="polite" aria-label={operation.title}>
      <div className="op-icon" aria-hidden="true">
        {running ? (
          <svg viewBox="0 0 44 44" className="op-ring"><circle cx="22" cy="22" r="17" /><circle cx="22" cy="22" r="17" className="op-arc" /></svg>
        ) : operation.status === 'succeeded' ? <Check size={22} strokeWidth={2.6} />
          : operation.status === 'cancelled' ? <OctagonX size={21} /> : <AlertTriangle size={21} />}
        {running && <span className="op-dot" />}
      </div>

      <div className="op-body">
        <div className="op-head">
          <strong title={operation.title}>{operation.title}</strong>
          {(running || operation.status === 'succeeded') && known && <b className="op-percent">{percent}%</b>}
        </div>
        <p className="op-detail">
          {running ? operation.detail ?? 'Работаю…' : operation.summary ?? (operation.status === 'succeeded' ? 'Готово' : '')}
        </p>
        {running && operation.current && <code className="op-current" title={operation.current}>{operation.current}</code>}

        {(running || operation.status === 'succeeded') && (
          <div className={`op-track ${known || !running ? '' : 'is-indeterminate'}`} aria-hidden="true">
            <i style={known || !running ? { width: `${percent}%` } : undefined} />
          </div>
        )}

        {operation.steps && running && (
          <ol className="op-steps">
            {operation.steps.map((label, index) => (
              <li key={label} className={index < (operation.step ?? 0) ? 'is-done' : index === (operation.step ?? 0) ? 'is-now' : ''}>{label}</li>
            ))}
          </ol>
        )}

        <div className="op-meta">
          {numbers && <span>{numbers}</span>}
          <span>{clock(elapsed)}</span>
          {remaining !== undefined && <span>осталось ≈ {remaining < 90 ? `${Math.max(1, Math.round(remaining))} с` : `${Math.round(remaining / 60)} мин`}</span>}
        </div>

        {stalled && (
          <p className="op-hint">Всё ещё работаю: диск (iCloud) отвечает медленно. Для больших папок это нормально, ничего не зависло.</p>
        )}
        {operation.status === 'failed' && <p className="op-error">{operation.summary}</p>}
      </div>

      <div className="op-actions">
        {running && onCancel && <button type="button" onClick={onCancel}>Остановить</button>}
        {!running && <button type="button" className="op-close" aria-label="Закрыть" onClick={onClose}><X size={14} /></button>}
      </div>
    </aside>
  );
}
