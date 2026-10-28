import { useSyncExternalStore } from 'react';
import type { FileProgress } from './types';

/**
 * Download state per Telegram file, shared by every card that shows the same
 * file. Fed by `media.progress` socket events and by status answers, so a
 * card that re-mounts while the timeline scrolls picks up where it left off.
 */
const entries = new Map<string, FileProgress>();
const listeners = new Map<string, Set<() => void>>();

export function publishFileProgress(progress: FileProgress): void {
  const current = entries.get(progress.fileID);
  // A late frame must not move a finished download back to "in progress".
  if (current?.isDownloaded && !progress.isDownloaded) return;
  entries.set(progress.fileID, progress);
  for (const listener of listeners.get(progress.fileID) ?? []) listener();
}

export function fileProgressOf(fileID: string): FileProgress | undefined {
  return entries.get(fileID);
}

export function useFileProgress(fileID: string): FileProgress | undefined {
  return useSyncExternalStore(
    (listener) => {
      const set = listeners.get(fileID) ?? new Set();
      set.add(listener);
      listeners.set(fileID, set);
      return () => { set.delete(listener); };
    },
    () => entries.get(fileID),
    () => undefined,
  );
}

/** Test-only reset; the store otherwise lives for the page's lifetime. */
export function resetFileProgress(): void {
  entries.clear();
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toLocaleString('ru-RU', { maximumFractionDigits: digits, minimumFractionDigits: 0 })} ${units[unit]}`;
}

/** 0…1 when the size is known, `undefined` when Telegram has not said. */
export function progressFraction(progress: FileProgress | undefined): number | undefined {
  if (!progress || progress.size <= 0) return undefined;
  return Math.min(1, Math.max(0, progress.downloadedSize / progress.size));
}

/** «PDF», «DOCX», … from the name, falling back to the MIME subtype. */
export function fileTypeLabel(name?: string, mimeType?: string): string {
  const extension = name?.includes('.') ? name.split('.').pop() : undefined;
  if (extension && extension.length <= 5) return extension.toUpperCase();
  const subtype = mimeType?.split('/')[1]?.split(/[.+-]/).pop();
  return subtype && subtype !== 'octet' && subtype !== 'stream' ? subtype.toUpperCase() : 'Файл';
}
