'use client';

import { useMemo, useState } from 'react';
import { Check, LoaderCircle, X } from 'lucide-react';

import { createAgentProjectForChat } from '@/lib/project-flow';
import { agentFolderNameFromChat } from '@/lib/project-names';
import type { Chat } from '@/lib/types';

type Row = { chat: Chat; name: string; exists: boolean };

/**
 * Agents project folders for many clients at once: every working client that has no folder yet,
 * named like its chat, each with a brief filled from the CRM and the chat linked to it.
 */
export function BulkProjectsDialog({ chats, existingNames, onLink, onClose, onDone }: {
  chats: Chat[];
  existingNames: string[];
  onLink: (chatID: string, project: string) => Promise<void> | void;
  onClose: () => void;
  onDone: (created: number) => void;
}) {
  const [onlyProjects, setOnlyProjects] = useState(true);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [failures, setFailures] = useState<{ title: string; reason: string }[]>([]);
  const [finished, setFinished] = useState<number>();

  const rows = useMemo<Row[]>(() => {
    const names = new Set(existingNames.map((name) => name.normalize('NFC').toLowerCase()));
    return chats
      .filter((chat) => chat.visibility === 'included' && !chat.isArchived && !chat.agentProject && agentFolderNameFromChat(chat))
      .filter((chat) => !onlyProjects || Boolean(chat.detectedProjectName))
      .map((chat) => {
        const name = agentFolderNameFromChat(chat);
        return { chat, name, exists: names.has(name.normalize('NFC').toLowerCase()) };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }, [chats, existingNames, onlyProjects]);
  const chosen = rows.filter((row) => !skipped.has(row.chat.id));

  const toggle = (id: string) => setSkipped((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const run = async () => {
    setBusy(true); setFailures([]); setProgress({ done: 0, total: chosen.length });
    let created = 0;
    const failed: { title: string; reason: string }[] = [];
    for (const [index, row] of chosen.entries()) {
      try {
        const result = await createAgentProjectForChat(row.chat, async (id, patch) => { await onLink(id, String(patch.agentProject)); });
        if (result.created) created += 1;
      } catch (reason) {
        failed.push({ title: row.chat.title, reason: reason instanceof Error ? reason.message : 'Ошибка' });
      }
      setProgress({ done: index + 1, total: chosen.length });
    }
    setFailures(failed); setFinished(created); setBusy(false);
    onDone(created);
  };

  return (
    <div className="bulk-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className="bulk-dialog" role="dialog" aria-modal="true" aria-label="Папки проектов из диалогов">
        <header>
          <div><small>АГЕНТЫ</small><h2>Папки проектов из диалогов</h2></div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Закрыть"><X size={16} /></button>
        </header>

        {finished === undefined ? (
          <>
            <p className="bulk-lead">Для клиентов без папки проекта создам папку с названием диалога, бриф из данных CRM и привяжу диалог. Существующие папки не трогаю.</p>
            <label className="bulk-switch"><input type="checkbox" checked={onlyProjects} onChange={(event) => { setOnlyProjects(event.target.checked); setSkipped(new Set()); }} />Только проектные чаты «AI(…)MyChatBot»</label>
            <div className="bulk-list" role="list">
              {rows.length === 0 && <p className="bulk-empty">Всем подходящим диалогам папка уже назначена.</p>}
              {rows.map((row) => (
                <label key={row.chat.id} className="bulk-row" role="listitem">
                  <input type="checkbox" checked={!skipped.has(row.chat.id)} onChange={() => toggle(row.chat.id)} disabled={busy} />
                  <span><b>{row.name}</b>{row.exists && <small>папка уже есть, только привяжу</small>}</span>
                </label>
              ))}
            </div>
            {busy && <p className="bulk-progress"><LoaderCircle size={13} className="bulk-spin" /> {progress.done} из {progress.total}</p>}
            <footer>
              <button type="button" className="secondary" onClick={onClose} disabled={busy}>Отмена</button>
              <button type="button" className="primary" onClick={() => void run()} disabled={busy || chosen.length === 0}>{busy ? 'Создаю…' : `Создать: ${chosen.length}`}</button>
            </footer>
          </>
        ) : (
          <>
            <p className="bulk-done"><Check size={16} /> Готово: создано папок — {finished}{progress.total - finished > failures.length ? `, привязано к существующим — ${progress.total - finished - failures.length}` : ''}.</p>
            {failures.length > 0 && (
              <div className="bulk-failures" role="alert">
                <b>Не получилось ({failures.length}):</b>
                {failures.map((failure) => <p key={failure.title}>{failure.title}: {failure.reason}</p>)}
              </div>
            )}
            <footer><button type="button" className="primary" onClick={onClose}>Закрыть</button></footer>
          </>
        )}
      </section>
    </div>
  );
}
