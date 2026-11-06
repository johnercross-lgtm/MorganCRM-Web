'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Forward, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { api } from '@/lib/api';
import { messagePreview } from '@/lib/crm';
import { rememberForwardTargets } from './ForwardDialog';
import type { Message } from '@/lib/types';
import '../app/message-drag.css';

/**
 * Forwarding by dragging. Hold a message (or grab the selection's handle),
 * carry it over another open chat, a chat in the list or the quick chat, and
 * let go. The forward waits a few seconds so a wrong drop can be undone;
 * holding ⌥ while dropping hides the original author.
 *
 * Drop targets are plain elements with `data-forward-target` (the chat ID)
 * and `data-forward-title`, so any chat-shaped thing can become one.
 */

export type DragPayload = { fromChatID: string; fromTitle: string; messages: Message[] };

type DragState = { payload: DragPayload; x: number; y: number; targetID?: string; targetTitle?: string; alt: boolean };

const UNDO_MS = 4000;
const HOLD_MS = 350;

let current: DragState | undefined;
const listeners = new Set<(state: DragState | undefined) => void>();
const drops = new Set<(drop: { payload: DragPayload; toID: string; toTitle: string; hideAuthor: boolean }) => void>();

function emit(next: DragState | undefined) {
  current = next;
  for (const listener of listeners) listener(next);
}

let hovered: HTMLElement | undefined;

function setHovered(element: HTMLElement | undefined) {
  if (hovered === element) return;
  hovered?.classList.remove('forward-drop-hover');
  hovered = element;
  hovered?.classList.add('forward-drop-hover');
}

function targetAt(x: number, y: number, fromChatID: string): HTMLElement | undefined {
  const element = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-forward-target]');
  if (!element || element.dataset.forwardTarget === fromChatID) return undefined;
  return element;
}

/** Starts carrying messages from this pointer position until the button is released. */
export function beginMessageDrag(payload: DragPayload, point: { x: number; y: number }) {
  if (current || payload.messages.length === 0) return;
  document.documentElement.classList.add('message-dragging');
  window.getSelection()?.removeAllRanges();
  emit({ payload, x: point.x, y: point.y, alt: false });

  const move = (event: PointerEvent) => {
    if (!current) return;
    // The button is still down: the browser would extend a text selection.
    window.getSelection()?.removeAllRanges();
    const target = targetAt(event.clientX, event.clientY, payload.fromChatID);
    setHovered(target);
    emit({ ...current, x: event.clientX, y: event.clientY, alt: event.altKey, targetID: target?.dataset.forwardTarget, targetTitle: target?.dataset.forwardTitle });
  };
  const finish = (event?: PointerEvent) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('keydown', key, true);
    document.documentElement.classList.remove('message-dragging');
    const target = event ? targetAt(event.clientX, event.clientY, payload.fromChatID) : undefined;
    setHovered(undefined);
    emit(undefined);
    // The release lands on whatever is under it; that click is not meant.
    const swallow = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
    window.addEventListener('click', swallow, true);
    window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    if (target?.dataset.forwardTarget) {
      const drop = { payload, toID: target.dataset.forwardTarget, toTitle: target.dataset.forwardTitle || 'чат', hideAuthor: Boolean(event?.altKey) };
      for (const listener of drops) listener(drop);
    }
  };
  const up = (event: PointerEvent) => finish(event);
  const cancel = () => finish();
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); finish(); }
    else if (event.key === 'Alt' && current) emit({ ...current, alt: true });
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('keydown', key, true);
}

/**
 * Arms a drag from a press. `hold`: the press must stay still for a moment
 * (a quick press-and-move still selects text). `move`: dragging starts as
 * soon as the pointer moves — for a dedicated handle.
 */
export function armMessageDrag(
  event: React.PointerEvent<HTMLElement>,
  getPayload: () => DragPayload | undefined,
  mode: 'hold' | 'move' = 'hold',
) {
  if (event.button !== 0 || event.pointerType === 'touch' || current) return;
  const origin = event.target as HTMLElement;
  if (mode === 'hold' && origin.closest('button, a, input, textarea, select, video, audio, [contenteditable="true"], .message-tools')) return;
  const element = event.currentTarget;
  const start = { x: event.clientX, y: event.clientY };
  let timer: number | undefined;

  const disarm = () => {
    window.clearTimeout(timer);
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', disarm, true);
    window.removeEventListener('pointercancel', disarm, true);
    element.classList.remove('drag-arming');
  };
  const go = () => {
    disarm();
    const payload = getPayload();
    if (!payload) return;
    element.classList.add('drag-lift');
    window.setTimeout(() => element.classList.remove('drag-lift'), 240);
    beginMessageDrag(payload, start);
  };
  const move = (moved: PointerEvent) => {
    const far = Math.hypot(moved.clientX - start.x, moved.clientY - start.y) > 5;
    if (!far) return;
    if (mode === 'move') go();
    else disarm();
  };

  if (mode === 'hold') {
    element.classList.add('drag-arming');
    timer = window.setTimeout(go, HOLD_MS);
  } else {
    event.preventDefault();
  }
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', disarm, true);
  window.addEventListener('pointercancel', disarm, true);
}

type Pending = {
  key: number;
  payload: DragPayload;
  toID: string;
  toTitle: string;
  hideAuthor: boolean;
  state: 'waiting' | 'sending' | 'done' | 'failed';
  error?: string;
};

function messagesWord(count: number): string {
  const tail = count % 10;
  const teen = count % 100 >= 11 && count % 100 <= 14;
  if (tail === 1 && !teen) return `${count} сообщение`;
  if (tail >= 2 && tail <= 4 && !teen) return `${count} сообщения`;
  return `${count} сообщений`;
}

/** The ghost under the pointer and the undoable forwards. Mounted once. */
export function MessageDragLayer({ onOpenChat }: { onOpenChat?: (chatID: string) => void }) {
  const [drag, setDrag] = useState<DragState | undefined>(current);
  const [pending, setPending] = useState<Pending[]>([]);
  const timers = useRef(new Map<number, number>());
  const nextKey = useRef(1);

  useEffect(() => {
    listeners.add(setDrag);
    return () => { listeners.delete(setDrag); };
  }, []);

  const send = async (item: Pending) => {
    timers.current.delete(item.key);
    setPending((list) => list.map((row) => (row.key === item.key ? { ...row, state: 'sending' } : row)));
    try {
      const ids = item.payload.messages.map((message) => message.id).sort((left, right) => Number(left) - Number(right));
      await api.forwardMessages(item.payload.fromChatID, item.toID, ids, { hideAuthor: item.hideAuthor || undefined });
      rememberForwardTargets([item.toID]);
      setPending((list) => list.map((row) => (row.key === item.key ? { ...row, state: 'done' } : row)));
      timers.current.set(item.key, window.setTimeout(() => dismiss(item.key), 5000));
    } catch (reason) {
      setPending((list) => list.map((row) => (row.key === item.key
        ? { ...row, state: 'failed', error: reason instanceof Error ? reason.message : 'Telegram не принял пересылку.' }
        : row)));
    }
  };

  const dismiss = (key: number) => {
    window.clearTimeout(timers.current.get(key));
    timers.current.delete(key);
    setPending((list) => list.filter((row) => row.key !== key));
  };

  useEffect(() => {
    const onDrop = (drop: { payload: DragPayload; toID: string; toTitle: string; hideAuthor: boolean }) => {
      const item: Pending = { key: nextKey.current++, ...drop, state: 'waiting' };
      setPending((list) => [...list.slice(-2), item]);
      timers.current.set(item.key, window.setTimeout(() => void send(item), UNDO_MS));
    };
    drops.add(onDrop);
    return () => { drops.delete(onDrop); };
  // `send` only reads its argument and stable setters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => { for (const timer of timers.current.values()) window.clearTimeout(timer); }, []);

  const first = drag?.payload.messages[0];

  return createPortal(
    <>
      {drag && first && (
        <div
          className={`drag-ghost ${drag.targetID ? 'over-target' : ''}`}
          // Beside the pointer, flipped to the other side near the window's edges.
          style={{
            left: drag.x + 278 > window.innerWidth ? Math.max(8, drag.x - 264) : drag.x + 14,
            top: drag.y + 110 > window.innerHeight ? Math.max(8, drag.y - 104) : drag.y + 14,
          }}
          aria-hidden="true"
        >
          <span className="drag-ghost-count"><Forward size={13} /> {messagesWord(drag.payload.messages.length)}</span>
          <span className="drag-ghost-text">{messagePreview(first)}</span>
          <span className="drag-ghost-target">
            {drag.targetTitle ? <>Переслать в «{drag.targetTitle}»{drag.alt ? ' · без автора' : ''}</> : 'Отпустите над другим чатом · Esc — отмена'}
          </span>
          {drag.targetTitle && !drag.alt && <span className="drag-ghost-hint">⌥ — без автора</span>}
        </div>
      )}
      {pending.length > 0 && (
        <div className="drag-toasts" role="status" aria-live="polite">
          {pending.map((item) => (
            <div key={item.key} className={`drag-toast ${item.state}`}>
              {item.state === 'waiting' && <span className="drag-toast-progress" style={{ animationDuration: `${UNDO_MS}ms` }} />}
              {item.state === 'sending' ? <LoaderCircle size={14} className="spin" /> : item.state === 'failed' ? <TriangleAlert size={14} /> : <Forward size={14} />}
              <span className="drag-toast-text">
                {item.state === 'failed'
                  ? `Не переслано в «${item.toTitle}»: ${item.error}`
                  : item.state === 'done'
                    ? `Переслано в «${item.toTitle}»`
                    : `${messagesWord(item.payload.messages.length)} → «${item.toTitle}»${item.hideAuthor ? ' · без автора' : ''}`}
              </span>
              {item.state === 'waiting' && (
                <>
                  <button type="button" onClick={() => dismiss(item.key)}>Отменить</button>
                  <button type="button" className="ghost" onClick={() => { window.clearTimeout(timers.current.get(item.key)); void send(item); }}>Сейчас</button>
                </>
              )}
              {item.state === 'done' && onOpenChat && (
                <button type="button" onClick={() => { onOpenChat(item.toID); dismiss(item.key); }}>Открыть</button>
              )}
              {item.state === 'failed' && <button type="button" onClick={() => void send(item)}>Повторить</button>}
              {item.state !== 'waiting' && item.state !== 'sending' && (
                <button type="button" className="icon" aria-label="Скрыть" onClick={() => dismiss(item.key)}><X size={13} /></button>
              )}
            </div>
          ))}
        </div>
      )}
    </>,
    document.body,
  );
}
