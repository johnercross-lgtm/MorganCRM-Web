'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare, ClipboardList, FolderKanban, Copy, CornerUpLeft, Download, FileDown, Forward, GripVertical, LoaderCircle, NotebookPen, Pin, Trash2, X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/crm';
import type { CRMTask, Message } from '@/lib/types';
import '../app/message-selection.css';

/** Every message from one to the other, inclusive, in timeline order. */
export function selectionRange(messages: Message[], fromID: string, toID: string): string[] {
  const from = messages.findIndex((message) => message.id === fromID);
  const to = messages.findIndex((message) => message.id === toID);
  if (from < 0 || to < 0) return to >= 0 ? [toID] : [];
  const [start, end] = from <= to ? [from, to] : [to, from];
  return messages.slice(start, end + 1).filter(isSelectable).map((message) => message.id);
}

export function isSelectable(message: Message): boolean {
  return !message.serviceText && !message.isOptimistic;
}

function body(message: Message): string {
  return message.text || (message.media ? `[${message.media.name || mediaWord(message.media.kind)}]` : '');
}

function mediaWord(kind: string): string {
  if (/photo/i.test(kind)) return 'Фото';
  if (/video/i.test(kind)) return 'Видео';
  if (/voice|audio/i.test(kind)) return 'Аудио';
  return 'Файл';
}

/**
 * The selection as text. One message is just its text; several get the
 * author and time, with a run from the same person kept under one header.
 */
export function selectionText(messages: Message[], chatTitle: string): string {
  const rows = messages.filter((message) => body(message));
  if (rows.length === 1) return body(rows[0]);
  const blocks: string[] = [];
  let lastSender: string | undefined;
  for (const message of rows) {
    const sender = message.isOutgoing ? 'Вы' : message.senderName || chatTitle;
    if (sender !== lastSender) {
      blocks.push(`${sender} · ${formatDateTime(message.date)}\n${body(message)}`);
      lastSender = sender;
    } else {
      blocks[blocks.length - 1] += `\n${body(message)}`;
    }
  }
  return blocks.join('\n\n');
}

export function messagesCount(count: number): string {
  const tail = count % 10;
  const teen = count % 100 >= 11 && count % 100 <= 14;
  if (tail === 1 && !teen) return `${count} сообщение`;
  if (tail >= 2 && tail <= 4 && !teen) return `${count} сообщения`;
  return `${count} сообщений`;
}

type ToolbarProps = {
  selected: Message[];
  canSelectMore: boolean;
  onClear: () => void;
  onSelectAll: () => void;
  onReply: () => void;
  onCopy: () => void;
  onForward: () => void;
  onDownload: () => void;
  onTask: () => void;
  onAiProject?: () => void;
  onNote: () => void;
  onPin: () => void;
  onDelete: () => void;
  onExport: () => void;
  /** Press on the count to drag the whole selection onto another chat. */
  onDragHandle: (event: React.PointerEvent<HTMLElement>) => void;
};

/** What can be done with the selection, one click each. */
export function SelectionToolbar(props: ToolbarProps) {
  const { selected } = props;
  const single = selected.length === 1;
  const files = selected.filter((message) => message.media?.fileID).length;
  return (
    <div className="selection-toolbar-dock">
    <div className="selection-toolbar" role="toolbar" aria-label="Действия с выбранными сообщениями">
      <button type="button" className="selection-clear" onClick={props.onClear} aria-label="Снять выделение" title="Снять выделение (Esc)">
        <X size={15} />
      </button>
      <span
        className="selection-count selection-drag-handle"
        title="Потяните на другой чат, чтобы переслать"
        onPointerDown={props.onDragHandle}
      >
        <GripVertical size={13} aria-hidden="true" />
        <strong>{selected.length}</strong> выбрано
        {props.canSelectMore && <button type="button" className="selection-all" onClick={props.onSelectAll} title="Выбрать все загруженные (⌘A)">все</button>}
      </span>
      <span className="selection-divider" />
      {single && <ToolbarButton icon={<CornerUpLeft size={15} />} label="Ответить" onClick={props.onReply} />}
      <ToolbarButton icon={<Forward size={15} />} label="Переслать" onClick={props.onForward} primary />
      <ToolbarButton icon={<Copy size={15} />} label="Копировать" title="Копировать текст (⌘C)" onClick={props.onCopy} />
      {files > 0 && <ToolbarButton icon={<Download size={15} />} label={files > 1 ? `Скачать ${files}` : 'Скачать'} onClick={props.onDownload} />}
      <ToolbarButton icon={<ClipboardList size={15} />} label="В задачу" title="Создать задачу клиента из выбранного" onClick={props.onTask} />
      {props.onAiProject && <ToolbarButton icon={<FolderKanban size={15} />} label="В AI Project" title="Создать задачу в проекте AI Project из выбранного" onClick={props.onAiProject} />}
      <ToolbarButton icon={<NotebookPen size={15} />} label="В заметку" title="Дописать в заметку клиента" onClick={props.onNote} />
      <ToolbarButton icon={<FileDown size={15} />} label="Выгрузить" title="Выгрузить выбранное в файл — HTML, TXT, CSV или JSON" onClick={props.onExport} />
      {single && <ToolbarButton icon={<Pin size={15} />} label="Закрепить" onClick={props.onPin} />}
      <ToolbarButton icon={<Trash2 size={15} />} label="Удалить" title="Удалить (Delete)" onClick={props.onDelete} danger />
    </div>
    </div>
  );
}

function ToolbarButton({ icon, label, title, onClick, primary, danger }: {
  icon: React.ReactNode; label: string; title?: string; onClick: () => void; primary?: boolean; danger?: boolean;
}) {
  return (
    <button type="button" className={`selection-action ${primary ? 'primary' : ''} ${danger ? 'danger' : ''}`} onClick={onClick} title={title ?? label}>
      {icon}<span>{label}</span>
    </button>
  );
}

function useDialogKeys(onClose: () => void, busy: boolean) {
  return (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
    if (!busy) onClose();
  };
}

type Capabilities = { self: boolean; all: boolean };

/**
 * Deletes a selection after asking Telegram what each message allows. The
 * "for everyone" choice is offered only when it is a real choice; messages
 * Telegram deletes for everyone anyway (a supergroup) are said so up front.
 */
export function DeleteMessagesDialog({ chatID, chatTitle, isGroup, messages, onClose, onDeleted }: {
  chatID: string;
  chatTitle: string;
  isGroup: boolean;
  messages: Message[];
  onClose: () => void;
  onDeleted: (count: number) => void;
}) {
  const [caps, setCaps] = useState<Record<string, Capabilities>>();
  const [revoke, setRevoke] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirm = useRef<HTMLButtonElement>(null);
  const onKeyDown = useDialogKeys(onClose, busy);

  useEffect(() => {
    let alive = true;
    void Promise.all(messages.map(async (message) => {
      try {
        const answer = await api.messageActions(chatID, message.id);
        return [message.id, { self: answer.canBeDeletedForSelf === true, all: answer.canBeDeletedForAll === true }] as const;
      } catch {
        return [message.id, { self: false, all: false }] as const;
      }
    })).then((rows) => { if (alive) setCaps(Object.fromEntries(rows)); });
    return () => { alive = false; };
  }, [chatID, messages]);

  useEffect(() => { if (caps) confirm.current?.focus(); }, [caps]);

  const plan = useMemo(() => {
    if (!caps) return undefined;
    const ids = messages.map((message) => message.id);
    const of = (id: string) => caps[id] ?? { self: false, all: false };
    return {
      choice: ids.filter((id) => of(id).self && of(id).all),
      selfOnly: ids.filter((id) => of(id).self && !of(id).all),
      allOnly: ids.filter((id) => !of(id).self && of(id).all),
      none: ids.filter((id) => !of(id).self && !of(id).all),
    };
  }, [caps, messages]);

  const deletable = plan ? plan.choice.length + plan.selfOnly.length + plan.allOnly.length : 0;

  const run = async () => {
    if (!plan || busy || deletable === 0) return;
    setBusy(true);
    setError('');
    const revoked = [...plan.allOnly, ...(revoke ? plan.choice : [])];
    const kept = [...plan.selfOnly, ...(revoke ? [] : plan.choice)];
    try {
      if (revoked.length) await api.deleteMessages(chatID, revoked, true);
      if (kept.length) await api.deleteMessages(chatID, kept, false);
      onDeleted(revoked.length + kept.length);
    } catch (reason) {
      setBusy(false);
      setError(reason instanceof Error ? reason.message : 'Telegram не принял удаление.');
    }
  };

  return (
    <div className="selection-backdrop" role="presentation" onKeyDown={onKeyDown} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className="selection-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-messages-title" data-expand="off">
        <h2 id="delete-messages-title">Удалить {messagesCount(messages.length)}?</h2>
        {!plan ? (
          <p className="selection-dialog-muted"><LoaderCircle size={14} className="spin" /> Спрашиваю Telegram, что можно удалить…</p>
        ) : (
          <>
            {plan.choice.length > 0 && (
              <label className="selection-dialog-check">
                <input type="checkbox" checked={revoke} onChange={(event) => setRevoke(event.target.checked)} disabled={busy} />
                {isGroup ? 'Удалить у всех участников' : `Удалить и у «${chatTitle}»`}
              </label>
            )}
            {plan.allOnly.length > 0 && (
              <p className="selection-dialog-muted">{messagesCount(plan.allOnly.length)} Telegram удалит у всех — иначе в этом чате нельзя.</p>
            )}
            {plan.none.length > 0 && (
              <p className="selection-dialog-muted">{messagesCount(plan.none.length)} удалить нельзя — останутся.</p>
            )}
            {!revoke && plan.choice.length + plan.selfOnly.length > 0 && (
              <p className="selection-dialog-muted">Без галочки сообщения пропадут только у вас.</p>
            )}
          </>
        )}
        {error && <p className="selection-dialog-error" role="alert">{error}</p>}
        <footer>
          <button type="button" className="selection-dialog-ghost" onClick={onClose} disabled={busy}>Отмена</button>
          <button ref={confirm} type="button" className="selection-dialog-danger" onClick={() => void run()} disabled={!plan || busy || deletable === 0}>
            {busy ? <LoaderCircle size={14} className="spin" /> : <Trash2 size={14} />}
            {plan && deletable !== messages.length ? `Удалить ${deletable}` : 'Удалить'}
          </button>
        </footer>
      </section>
    </div>
  );
}

type Due = 'none' | 'today' | 'tomorrow';

function dueISO(due: Due): string | undefined {
  if (due === 'none') return undefined;
  const date = new Date();
  if (due === 'tomorrow') date.setDate(date.getDate() + 1);
  date.setHours(12, 0, 0, 0);
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** A client task made from the selection: the first line as the title, the messages as its note. */
export function TaskFromMessagesDialog({ chatID, chatTitle, messages, onClose, onCreated }: {
  chatID: string;
  chatTitle: string;
  messages: Message[];
  onClose: () => void;
  onCreated: (task: CRMTask) => void;
}) {
  const note = useMemo(() => selectionText(messages, chatTitle), [chatTitle, messages]);
  const [title, setTitle] = useState(() => {
    const first = messages.map(body).find(Boolean)?.split('\n').find((line) => line.trim())?.trim() ?? '';
    return first.length > 90 ? `${first.slice(0, 89).trimEnd()}…` : first;
  });
  const [due, setDue] = useState<Due>('none');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const onKeyDown = useDialogKeys(onClose, busy);

  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);

  const create = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const task = await api.createTask(chatID, { title: title.trim(), note, dueDate: dueISO(due), hasExplicitTime: false });
      onCreated(task);
    } catch (reason) {
      setBusy(false);
      setError(reason instanceof Error ? reason.message : 'Не удалось создать задачу.');
    }
  };

  return (
    <div className="selection-backdrop" role="presentation" onKeyDown={onKeyDown} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <form
        className="selection-dialog task"
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-from-messages-title"
        data-expand="off"
        onSubmit={(event) => { event.preventDefault(); void create(); }}
      >
        <h2 id="task-from-messages-title"><CheckSquare size={16} /> Задача для «{chatTitle}»</h2>
        <input ref={input} value={title} onChange={(event) => setTitle(event.target.value)} aria-label="Название задачи" placeholder="Что сделать" disabled={busy} />
        <div className="selection-due" role="radiogroup" aria-label="Срок">
          {([['none', 'Без срока'], ['today', 'Сегодня'], ['tomorrow', 'Завтра']] as const).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={due === value} className={due === value ? 'active' : ''} onClick={() => setDue(value)} disabled={busy}>{label}</button>
          ))}
        </div>
        <pre className="selection-note-preview" aria-label="Текст задачи">{note}</pre>
        {error && <p className="selection-dialog-error" role="alert">{error}</p>}
        <footer>
          <button type="button" className="selection-dialog-ghost" onClick={onClose} disabled={busy}>Отмена</button>
          <button type="submit" className="selection-dialog-primary" disabled={!title.trim() || busy}>
            {busy ? <LoaderCircle size={14} className="spin" /> : <ClipboardList size={14} />} Создать задачу
          </button>
        </footer>
      </form>
    </div>
  );
}

/** Appends the selection to the client note under a dated heading. */
export function appendToNote(current: string, messages: Message[], chatTitle: string, now = new Date()): string {
  const heading = `— Из переписки, ${formatDateTime(Math.floor(now.valueOf() / 1000))} —`;
  const block = `${heading}\n${selectionText(messages, chatTitle)}`;
  return current.trim() ? `${current.trimEnd()}\n\n${block}` : block;
}
