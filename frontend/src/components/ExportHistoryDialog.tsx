'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, FileDown, Folder, FolderOpen, Globe, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { ChatExportFormat, ChatExportInput, ChatExportJob, ChatExportKind, FolderChoice } from '@/lib/types';
import '../app/chat-export.css';

type Scope = 'all' | 'period' | 'latest' | 'selected';
type Mode = 'history' | 'files';

const PREFS_KEY = 'morgancrm.export.prefs';

const FORMATS: { value: ChatExportFormat; title: string; hint: string }[] = [
  { value: 'html', title: 'HTML', hint: 'читать как чат' },
  { value: 'txt', title: 'TXT', hint: 'простой текст' },
  { value: 'csv', title: 'CSV', hint: 'для Excel' },
  { value: 'json', title: 'JSON', hint: 'для программ' },
];

const ALL_KINDS: { value: ChatExportKind; title: string }[] = [
  { value: 'photo', title: 'Фото' },
  { value: 'video', title: 'Видео' },
  { value: 'audio', title: 'Аудио и голосовые' },
  { value: 'document', title: 'Документы' },
];

type Prefs = { format: ChatExportFormat; includeMedia: boolean; mode: Mode; kinds: ChatExportKind[]; saveTo?: string; subfolder: boolean };

function readPrefs(): Prefs {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? '{}');
    const kinds = Array.isArray(parsed.kinds) ? ALL_KINDS.map((item) => item.value).filter((kind) => parsed.kinds.includes(kind)) : [];
    return {
      format: FORMATS.some((item) => item.value === parsed.format) ? parsed.format : 'html',
      includeMedia: parsed.includeMedia === true,
      mode: parsed.mode === 'files' ? 'files' : 'history',
      kinds: kinds.length ? kinds : ALL_KINDS.map((item) => item.value),
      saveTo: typeof parsed.saveTo === 'string' ? parsed.saveTo : undefined,
      subfolder: parsed.subfolder !== false,
    };
  } catch {
    return { format: 'html', includeMedia: false, mode: 'history', kinds: ALL_KINDS.map((item) => item.value), subfolder: true };
  }
}

function savePrefs(prefs: Prefs) {
  try { window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* convenience only */ }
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
  options: {
    format: ChatExportFormat; includeMedia: boolean; from: string; to: string; latest: number; messageIDs: string[];
    /** A files-only export: no text file, only the photos, videos and documents. */
    filesOnly?: boolean; kinds?: ChatExportKind[]; saveTo?: string; subfolder?: boolean;
  },
): ChatExportInput | undefined {
  const base: ChatExportInput = options.filesOnly
    ? {
      filesOnly: true,
      kinds: options.kinds && options.kinds.length > 0 && options.kinds.length < ALL_KINDS.length ? options.kinds : undefined,
      saveTo: options.saveTo || undefined,
      subfolder: options.saveTo ? options.subfolder : undefined,
    }
    : { format: options.format, includeMedia: options.includeMedia || undefined };
  if (options.filesOnly && options.kinds && options.kinds.length === 0) return undefined;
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
  const [mode, setMode] = useState<Mode>(prefs.mode);
  const [kinds, setKinds] = useState<ChatExportKind[]>(prefs.kinds);
  const [saveTo, setSaveTo] = useState<string | undefined>(prefs.saveTo);
  const [subfolder, setSubfolder] = useState(prefs.subfolder);
  const [folders, setFolders] = useState<FolderChoice[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [job, setJob] = useState<ChatExportJob>();
  const [error, setError] = useState('');
  const jobRef = useRef<ChatExportJob | undefined>(undefined);
  jobRef.current = job;
  const downloaded = useRef<string | undefined>(undefined);

  const filesOnly = mode === 'files';
  const input = exportRequest(scope, { format, includeMedia, from, to, latest, messageIDs: selectedIDs, filesOnly, kinds, saveTo, subfolder });
  const running = job?.state === 'running';

  // The usual folders, once the person asks for files.
  useEffect(() => {
    if (!filesOnly || folders.length > 0) return;
    let alive = true;
    api.systemFolders().then((result) => { if (alive) setFolders(result.folders); }).catch(() => undefined);
    return () => { alive = false; };
  }, [filesOnly, folders.length]);

  // Poll the job while it runs; save the file the moment it is ready.
  useEffect(() => {
    if (!job || job.state !== 'running') return undefined;
    let alive = true;
    const timer = window.setTimeout(async () => {
      try {
        const next = await api.exportStatus(job.id);
        if (!alive) return;
        setJob(next);
        if (next.state === 'done' && !next.savedTo && downloaded.current !== next.id) {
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
    savePrefs({ format, includeMedia, mode, kinds, saveTo, subfolder });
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

  const chooseFolder = async () => {
    setChoosing(true);
    setError('');
    try {
      const picked = await api.chooseFolder();
      if (picked.path) setSaveTo(picked.path);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось открыть выбор папки.');
    } finally {
      setChoosing(false);
    }
  };

  const toggleKind = (kind: ChatExportKind) => setKinds((current) => (
    current.includes(kind) ? current.filter((entry) => entry !== kind) : [...current, kind]
  ));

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
            <h2 id="export-title">{filesOnly ? 'Выгрузить файлы' : 'Выгрузить историю'}</h2>
            <small>«{chatTitle}»</small>
          </div>
          <button type="button" className="export-close" onClick={onClose} aria-label="Закрыть"><X size={17} /></button>
        </header>

        {!job || job.state === 'cancelled' || job.state === 'failed' ? (
          <div className="export-body">
            <div className="export-modes" role="tablist" aria-label="Что получить">
              <button type="button" role="tab" aria-selected={!filesOnly} className={!filesOnly ? 'active' : ''} onClick={() => setMode('history')}>История чата</button>
              <button type="button" role="tab" aria-selected={filesOnly} className={filesOnly ? 'active' : ''} onClick={() => setMode('files')}>Только файлы</button>
            </div>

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

            {filesOnly ? (
              <>
                <div className="export-kinds" role="group" aria-label="Какие файлы">
                  {ALL_KINDS.map((item) => (
                    <button key={item.value} type="button" aria-pressed={kinds.includes(item.value)} className={kinds.includes(item.value) ? 'active' : ''} onClick={() => toggleKind(item.value)}>
                      {item.title}
                    </button>
                  ))}
                </div>

                <fieldset className="export-where">
                  <legend>Куда сохранить</legend>
                  <div className="export-places" role="radiogroup" aria-label="Куда сохранить">
                    <button type="button" role="radio" aria-checked={!saveTo} className={!saveTo ? 'active' : ''} onClick={() => setSaveTo(undefined)}>
                      <Globe size={14} /> Загрузки браузера
                    </button>
                    {folders.map((folder) => (
                      <button key={folder.path} type="button" role="radio" aria-checked={saveTo === folder.path} className={saveTo === folder.path ? 'active' : ''} onClick={() => setSaveTo(folder.path)}>
                        <Folder size={14} /> {folder.title}
                      </button>
                    ))}
                    <button type="button" className={saveTo && !folders.some((folder) => folder.path === saveTo) ? 'active' : ''} onClick={() => void chooseFolder()} disabled={choosing}>
                      <FolderOpen size={14} /> {choosing ? 'Жду выбор…' : 'Другая папка…'}
                    </button>
                  </div>
                  {saveTo && !folders.some((folder) => folder.path === saveTo) && <p className="export-path" title={saveTo}>{saveTo}</p>}
                  {saveTo && (
                    <label className="export-media">
                      <input type="checkbox" checked={subfolder} onChange={(event) => setSubfolder(event.target.checked)} />
                      <span>Отдельная папка с названием чата<small>Файлы не смешаются с тем, что уже лежит в «{saveTo.split('/').filter(Boolean).pop()}».</small></span>
                    </label>
                  )}
                  {!saveTo && <p className="export-muted">Один файл придёт как есть, несколько — одним ZIP-архивом.</p>}
                </fieldset>
              </>
            ) : (
              <>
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

              </>
            )}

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
                <strong>
                  {job.savedTo
                    ? `Сохранено: ${plural(job.fileCount ?? 0, 'файл', 'файла', 'файлов')}`
                    : filesOnly ? `Готово: ${plural(job.fileCount ?? 1, 'файл', 'файла', 'файлов')}` : `Готово: ${plural(job.fetched, 'сообщение', 'сообщения', 'сообщений')}`}
                </strong>
                <small title={job.savedTo}>
                  {job.savedTo ?? job.fileName}{!job.savedTo && job.byteSize ? ` · ${bytes(job.byteSize)}` : ''}
                  {job.mediaFailed > 0 ? ` · не скачалось файлов: ${job.mediaFailed}` : ''}
                </small>
                <footer className="export-foot">
                  <button type="button" className="export-ghost" onClick={() => { setJob(undefined); downloaded.current = undefined; }}>Другая выгрузка</button>
                  {job.savedTo
                    ? <button type="button" className="export-ghost" onClick={() => void api.revealPath(job.savedTo!).catch(() => undefined)}><FolderOpen size={14} /> Показать в Finder</button>
                    : <button type="button" className="export-ghost" onClick={() => download(job)}><Download size={14} /> Скачать ещё раз</button>}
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
