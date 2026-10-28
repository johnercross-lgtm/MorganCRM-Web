'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Download, FileText, RotateCw, X } from 'lucide-react';
import { api } from '@/lib/api';
import {
  fileProgressOf, fileTypeLabel, formatBytes, progressFraction, publishFileProgress, useFileProgress,
} from '@/lib/file-progress';

/** Statuses asked for once per file per page, however often a card re-mounts. */
const statusRequested = new Set<string>();

/**
 * A document in a message, with its download visible.
 *
 * It used to be a plain link to `/api/media/{id}`: the backend fetched the
 * whole file from Telegram before answering, and for all that time the page
 * showed nothing at all. The card now starts the download itself, draws
 * TDLib's progress as it arrives, can be stopped, and saves the file when it
 * is complete.
 */
export function DocumentAttachment({ fileID, name, mimeType, size }: {
  fileID: string;
  name?: string;
  mimeType?: string;
  size?: number;
}) {
  const progress = useFileProgress(fileID);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  /** The user asked to download; save the file as soon as it is complete. */
  const saveWhenReady = useRef(false);
  const fileName = name || 'Файл';

  useEffect(() => {
    if (fileProgressOf(fileID) || statusRequested.has(fileID)) return;
    statusRequested.add(fileID);
    void api.fileStatus(fileID).then(publishFileProgress).catch(() => statusRequested.delete(fileID));
  }, [fileID]);

  const isDone = progress?.isDownloaded === true;
  const isDownloading = !isDone && (starting || progress?.isDownloading === true);

  const save = useCallback(() => {
    const link = document.createElement('a');
    link.href = api.mediaURL(fileID);
    link.download = fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, [fileID, fileName]);

  useEffect(() => {
    if (isDone && saveWhenReady.current) {
      saveWhenReady.current = false;
      save();
    }
  }, [isDone, save]);

  // Socket frames carry the progress; this only covers frames lost to a
  // reconnect, so a download can never look stuck when it is not.
  useEffect(() => {
    if (!isDownloading) return undefined;
    const timer = window.setInterval(() => {
      void api.fileStatus(fileID).then(publishFileProgress).catch(() => undefined);
    }, 1_500);
    return () => window.clearInterval(timer);
  }, [fileID, isDownloading]);

  const start = async () => {
    setError('');
    setStarting(true);
    saveWhenReady.current = true;
    try {
      publishFileProgress(await api.startDownload(fileID));
    } catch (failure) {
      saveWhenReady.current = false;
      setError(failure instanceof Error ? failure.message : 'Не удалось скачать файл.');
    } finally {
      setStarting(false);
    }
  };

  const cancel = async () => {
    saveWhenReady.current = false;
    try {
      publishFileProgress(await api.cancelDownload(fileID));
    } catch { /* The next status answer shows whatever really happened. */ }
  };

  const onClick = () => {
    if (isDone) save();
    else if (isDownloading) void cancel();
    else void start();
  };

  const total = progress?.size || size || 0;
  const fraction = progressFraction(progress && progress.size > 0 ? progress : progress && size ? { ...progress, size } : undefined);
  const type = fileTypeLabel(name, mimeType);

  let detail: string;
  if (error) detail = error;
  else if (isDownloading) {
    detail = fraction === undefined
      ? 'Загрузка…'
      : `${formatBytes(progress?.downloadedSize ?? 0)} из ${formatBytes(total)} · ${Math.round(fraction * 100)}%`;
  } else if (isDone) detail = [type, total ? formatBytes(total) : '', 'скачан'].filter(Boolean).join(' · ');
  else detail = [type, total ? formatBytes(total) : ''].filter(Boolean).join(' · ');

  const action = isDone ? 'Сохранить файл' : isDownloading ? 'Остановить загрузку' : error ? 'Повторить загрузку' : 'Скачать файл';

  return (
    <button
      type="button"
      className={`document-attachment ${isDownloading ? 'downloading' : ''} ${isDone ? 'done' : ''} ${error ? 'failed' : ''}`}
      onClick={onClick}
      onContextMenu={(event) => event.stopPropagation()}
      title={`${action}: ${fileName}`}
      aria-label={`${action}: ${fileName}`}
    >
      <span className="document-icon" aria-hidden>
        {isDownloading && <ProgressRing fraction={fraction} />}
        {isDownloading ? <X size={14} /> : isDone ? <FileText size={15} /> : error ? <RotateCw size={14} /> : <Download size={15} />}
        {isDone && <span className="document-done-mark"><Check size={8} strokeWidth={3} /></span>}
      </span>
      <span className="document-copy">
        <strong>{fileName}</strong>
        <small aria-live="polite">{detail}</small>
        {isDownloading && fraction !== undefined && (
          <span className="document-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}>
            <span style={{ width: `${Math.max(2, fraction * 100)}%` }} />
          </span>
        )}
      </span>
    </button>
  );
}

/** A ring around the icon. Without a known size it spins instead of lying about a percentage. */
function ProgressRing({ fraction }: { fraction?: number }) {
  const radius = 14;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg className={`document-ring ${fraction === undefined ? 'indeterminate' : ''}`} viewBox="0 0 32 32">
      <circle cx="16" cy="16" r={radius} className="track" />
      <circle
        cx="16" cy="16" r={radius} className="value"
        strokeDasharray={circumference}
        strokeDashoffset={fraction === undefined ? circumference * 0.72 : circumference * (1 - fraction)}
      />
    </svg>
  );
}
