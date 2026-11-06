'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, FileDown, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { ChatExportFormat, ChatExportInput, ChatExportJob } from '@/lib/types';
import '../app/chat-export.css';

type Scope = 'all' | 'period' | 'latest' | 'selected';

const PREFS_KEY = 'morgancrm.export.prefs';

const FORMATS: { value: ChatExportFormat; title: string; hint: string }[] = [
  { value: 'html', title: 'HTML', hint: 'читать как чат' },
  { value: 'txt', title: 'TXT', hint: 'простой текст' },
  { value: 'csv', title: 'CSV', hint: 'для Excel' },
  { value: 'json', title: 'JSON', hint: 'для программ' },
];

function readPrefs(): { format: ChatExportFormat; includeMedia: boolean } {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? '{}');
    return {
      format: FORMATS.some((item) => item.value === parsed.format) ? parsed.format : 'html',
      includeMedia: parsed.includeMedia === true,
    };
  } catch {
    return { format: 'html', includeMedia: false };
  }
}

function savePrefs(format: ChatExportFormat, includeMedia: boolean) {
  try { window.localStorage.setItem(PREFS_KEY, JSON.stringify({ format, includeMedia })); } catch { /* convenience only */ }
}

const pad = (value: number) => String(value).padStart(2, '0');
export const dateInputValue = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Local midnight (or the last second of the day) of a `yyyy-mm-dd` field, as the backend's ISO. */
export function dayBoundaryISO(value: string, end: boolean): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const date = end
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59)
    : new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0);
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** What the dialog asks the backend for. `undefined` when the choice is incomplete. */
export function exportRequest(
  scope: Scope,
  options: { format: ChatExportFormat; includeMedia: boolean; from: string; to: string; latest: number; messageIDs: string[] },
): ChatExportInput | undefined {
  const base = { format: options.format, includeMedia: options.includeMedia || undefined };
  if (scope === 'all') return base;
  if (scope === 'selected') return options.messageIDs.length ? { ...base, messageIDs: options.messageIDs } : undefined;
  if (scope === 'latest') return options.latest > 0 ? { ...base, limit: Math.floor(options.latest) } : undefined;
  const from = options.from ? dayBoundaryISO(options.from, false) : undefined;
  const to = options.to ? dayBoundaryISO(options.to, true) : undefined;
  if (!from && !to) return undefined;
  if (from && to && from > to) return undefined;
  return { ...base, from, to };
}

function bytes(size?: number): string {
  if (!size) return '';
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} КБ`;
  return `${(size / 1024 / 1024).toFixed(size > 100 * 1024 * 1024 ? 0 : 1).replace('.', ',')} МБ`;
}

function plural(count: number, one: string, few: string, many: string): string {
  const tail = count % 10;
  const teen = count % 100 >= 11 && count % 100 <= 14;
  return `${count.toLocaleString('ru-RU')} ${tail === 1 && !teen ? one : tail >= 2 && tail <= 4 && !teen ? few : many}`;
}

function download(job: ChatExportJob) {
  const link = document.createElement('a');
  link.href = api.exportFileURL(job.id);
  link.download = job.fileName ?? 'история.html';
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

type Props = {
  chatID: string;
  chatTitle: string;
  /** A selection to offer as the scope (and preselect). */
  selectedIDs?: string[];
  onClose: () => void;
};

/**
 * Downloads a chat's history: all of it, a period, the newest N messages or a
 * selection, as HTML, text, CSV or JSON, optionally with every file in a ZIP.
 * Telegram is read on the server page by page, so the progress is real.
 */
export function ExportHistoryDialog({ chatID, chatTitle, selectedIDs = [], onClose }: Props) {
  const [prefs] = useState(readPrefs);
  const [scope, setScope] = useState<Scope>(selectedIDs.length ? 'selected' : 'all');
  const [format, setFormat] = useState<ChatExportFormat>(prefs.format);
  const [includeMedia, setIncludeMedia] = useState(prefs.includeMedia);
  const [from, setFrom] = useState(() => dateInputValue(new Date(Date.now() - 30 * 24 * 3600 * 1000)));
  const [to, setTo] = useState(() => dateInputValue(new Date()));
  const [latest, setLatest] = useState(500);
  const [job, setJob] = useState<ChatExportJob>();
  const [error, setError] = useState('');
  const jobRef = useRef<ChatExportJob | undefined>(undefined);
  jobRef.current = job;
  const downloaded = useRef<string | undefined>(undefined);

  const input = exportRequest(scope, { format, includeMedia, from, to, latest, messageIDs: selectedIDs });
  const running = job?.state === 'running';

  // Poll the job while it runs; save the file the moment it is ready.
  useEffect(() => {
    if (!job || job.state !== 'running') return undefined;
    let alive = true;
    const timer = window.setTimeout(async () => {
      try {
        const next = await api.exportStatus(job.id);
        if (!alive) return;
        setJob(next);
        if (next.state === 'done' && downloaded.current !== next.id) {
          downloaded.current = next.id;
          download(next);
        }
      } catch (reason) {
        if (alive) setJob({ ...job, state: 'failed', error: reason instanceof Error ? reason.message : 'Связь с сервером потеряна.' });
      }
    }, 600);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [job]);

  // Closing mid-way stops the work on the server too.
  useEffect(() => () => {
    const current = jobRef.current;
    if (current?.state === 'running') void api.cancelExport(current.id).catch(() => undefined);
  }, []);

  const start = async () => {
    if (!input || running) return;
    setError('');
    savePrefs(format, includeMedia);
    try {
      setJob(await api.startExport(chatID, input));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось начать выгрузку.');
    }
  };

  const stop = async () => {
    if (!job) return;
    await api.cancelExport(job.id).catch(() => undefined);
    setJob({ ...job, state: 'cancelled' });
  };

  const setPreset = (days: number | 'month' | 'year') => {
    const now = new Date();
    const start = days === 'month'
      ? new Date(now.getFullYear(), now.getMonth(), 1)
      : days === 'year'
        ? new Date(now.getFullYear(), 0, 1)
        : new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
    setScope('period');
    setFrom(dateInputValue(start));
    setTo(dateInputValue(now));
  };

  const progressText = (current: ChatExportJob) => {
    if (current.phase === 'messages') return `Собираю сообщения… ${plural(current.fetched, 'сообщение', 'сообщения', 'сообщений')}`;
    if (current.phase === 'media') return `Скачиваю файлы: ${current.mediaDone} из ${current.mediaTotal}`;
    if (current.phase === 'packing') return 'Упаковываю архив…';
    return 'Готово';
  };
  const percent = job && job.phase === 'media' && job.mediaTotal ? Math.round((job.mediaDone / job.mediaTotal) * 100) : undefined;

  return (
    <div
      className="export-backdrop"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !running) onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopImmediatePropagation();
        onClose();
      }}
    >
      <section className="export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-title" data-expand="off">
        <header className="export-head">
          <span className="export-icon"><FileDown size={17} /></span>
          <div>
            <h2 id="export-title">Выгрузить историю</h2>
            <small>«{chatTitle}»</small>
          </div>
          <button type="button" className="export-close" onClick={onClose} aria-label="Закрыть"><X size={17} /></button>
        </header>

        {!job || job.state === 'cancelled' || job.state === 'failed' ? (
          <div className="export-body">
            <fieldset className="export-scope">
              <legend>Что выгрузить</legend>
              {selectedIDs.length > 0 && (
                <label className={scope === 'selected' ? 'active' : ''}>
                  <input type="radio" name="export-scope" checked={scope === 'selected'} onChange={() => setScope('selected')} />
                  <span>Выбранные сообщения <em>{selectedIDs.length}</em></span>
                </label>
              )}
              <label className={scope === 'all' ? 'active' : ''}>
                <input type="radio" name="export-scope" checked={scope === 'all'} onChange={() => setScope('all')} />
                <span>Всю историю <em>с самого начала</em></span>
              </label>
              <label className={scope === 'period' ? 'active' : ''}>
                <input type="radio" name="export-scope" checked={scope === 'period'} onChange={() => setScope('period')} />
                <span>За период</span>
              </label>
              {scope === 'period' && (
                <div className="export-period">
                  <div className="export-dates">
                    <label>с<input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} aria-label="С даты" /></label>
                    <label>по<input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} aria-label="По дату" /></label>
                  </div>
                  <div className="export-presets">
                    <button type="button" onClick={() => setPreset(1)}>Сегодня</button>
                    <button type="button" onClick={() => setPreset(7)}>7 дней</button>
                    <button type="button" onClick={() => setPreset(30)}>30 дней</button>
                    <button type="button" onClick={() => setPreset('month')}>Этот месяц</button>
                    <button type="button" onClick={() => setPreset('year')}>Этот год</button>
                  </div>
                </div>
              )}
              <label className={scope === 'latest' ? 'active' : ''}>
                <input type="radio" name="export-scope" checked={scope === 'latest'} onChange={() => setScope('latest')} />
                <span>Последние</span>
                <input
                  className="export-count"
                  type="number"
                  min={1}
                  step={100}
                  value={latest}
                  onFocus={() => setScope('latest')}
                  onChange={(event) => setLatest(Number(event.target.value))}
                  aria-label="Сколько последних сообщений"
                />
                <span>сообщений</span>
              </label>
            </fieldset>

            <div className="export-formats" role="radiogroup" aria-label="Формат">
              {FORMATS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="radio"
                  aria-checked={format === item.value}
                  className={format === item.value ? 'active' : ''}
                  onClick={() => setFormat(item.value)}
                >
                  <strong>{item.title}</strong><small>{item.hint}</small>
                </button>
              ))}
            </div>

            <label className="export-media">
              <input type="checkbox" checked={includeMedia} onChange={(event) => setIncludeMedia(event.target.checked)} />
              <span>С файлами — фото, видео, документы<small>Всё вместе придёт ZIP-архивом. Большая история с медиа может качаться долго.</small></span>
            </label>

            {job?.state === 'failed' && <p className="export-error" role="alert"><TriangleAlert size={14} /> {job.error || 'Выгрузка не удалась.'}</p>}
            {job?.state === 'cancelled' && <p className="export-muted">Выгрузка остановлена.</p>}
            {error && <p className="export-error" role="alert"><TriangleAlert size={14} /> {error}</p>}

            <footer className="export-foot">
              <button type="button" className="export-ghost" onClick={onClose}>Отмена</button>
              <button type="button" className="export-primary" onClick={() => void start()} disabled={!input}>
                <Download size={15} /> Выгрузить
              </button>
            </footer>
          </div>
        ) : (
          <div className="export-body export-status" role="status" aria-live="polite">
            {job.state === 'running' ? (
              <>
                <LoaderCircle size={26} className="spin" />
                <strong>{progressText(job)}</strong>
                <div className="export-bar" aria-hidden="true">
                  <span className={percent === undefined ? 'indeterminate' : ''} style={percent === undefined ? undefined : { width: `${percent}%` }} />
                </div>
                <small>Не закрывайте это окно: закрытие остановит выгрузку.</small>
                <footer className="export-foot">
                  <button type="button" className="export-ghost" onClick={() => void stop()}>Остановить</button>
                </footer>
              </>
            ) : (
              <>
                <CheckCircle2 size={28} className="export-done-icon" />
                <strong>Готово: {plural(job.fetched, 'сообщение', 'сообщения', 'сообщений')}</strong>
                <small>
                  {job.fileName}{job.byteSize ? ` · ${bytes(job.byteSize)}` : ''}
                  {job.mediaFailed > 0 ? ` · не скачалось файлов: ${job.mediaFailed}` : ''}
                </small>
                <footer className="export-foot">
                  <button type="button" className="export-ghost" onClick={() => { setJob(undefined); downloaded.current = undefined; }}>Другая выгрузка</button>
                  <button type="button" className="export-ghost" onClick={() => download(job)}><Download size={14} /> Скачать ещё раз</button>
                  <button type="button" className="export-primary" onClick={onClose}>Закрыть</button>
                </footer>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
