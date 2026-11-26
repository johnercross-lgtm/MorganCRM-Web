'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ListOrdered, Pin, X } from 'lucide-react';

import { api } from '@/lib/api';
import { formatDateTime, messagePreview } from '@/lib/crm';
import type { Message } from '@/lib/types';

const PINS_EVENT = 'morgancrm:chat-pins';

function label(message: Message): string {
  const text = messagePreview(message).replace(/\s+/g, ' ').trim();
  return text || 'Сообщение';
}

/** What is pinned in this chat: the newest pin as a strip under the header, with the rest one tap away. */
export function PinnedBar({ chatID, onOpen }: { chatID: string; onOpen: (messageID: string) => void }) {
  const [pins, setPins] = useState<Message[]>([]);
  const [index, setIndex] = useState(0);
  const [list, setList] = useState(false);
  const holder = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    // `Promise.resolve().then` keeps a missing method (tests, older servers) from throwing in the effect.
    void Promise.resolve().then(() => api.pinnedMessages(chatID))
      .then((result) => { setPins(result?.messages ?? []); setIndex(0); })
      .catch(() => setPins([]));
  }, [chatID]);

  useEffect(() => { setPins([]); setList(false); load(); }, [load]);
  useEffect(() => {
    const onPins = (event: Event) => { if ((event as CustomEvent<string>).detail === chatID) load(); };
    window.addEventListener(PINS_EVENT, onPins);
    return () => window.removeEventListener(PINS_EVENT, onPins);
  }, [chatID, load]);
  useEffect(() => {
    if (!list) return;
    const close = (event: PointerEvent) => { if (!holder.current?.contains(event.target as Node)) setList(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setList(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [list]);

  if (pins.length === 0) return null;
  const current = pins[Math.min(index, pins.length - 1)];
  const step = (delta: number) => setIndex((value) => (value + delta + pins.length) % pins.length);

  return (
    <div className="pinned-bar" ref={holder}>
      <button
        type="button"
        className="pinned-main"
        onClick={() => { onOpen(current.id); if (pins.length > 1) step(1); }}
        title="Показать закреплённое сообщение"
      >
        <Pin size={14} />
        <span className="pinned-copy">
          <b>{pins.length > 1 ? `Закреплённое · ${Math.min(index, pins.length - 1) + 1} из ${pins.length}` : 'Закреплённое сообщение'}</b>
          <span>{current.senderName ? `${current.senderName}: ` : ''}{label(current)}</span>
        </span>
      </button>
      {pins.length > 1 && (
        <span className="pinned-steps">
          <button type="button" onClick={() => step(-1)} aria-label="Предыдущее закреплённое"><ChevronUp size={14} /></button>
          <button type="button" onClick={() => step(1)} aria-label="Следующее закреплённое"><ChevronDown size={14} /></button>
        </span>
      )}
      <button type="button" className="pinned-list-button" onClick={() => setList((open) => !open)} aria-expanded={list} aria-label="Все закреплённые" title="Все закреплённые">
        {list ? <X size={14} /> : <ListOrdered size={14} />}
      </button>
      {list && (
        <div className="pinned-list" role="menu">
          {pins.map((pin) => (
            <button type="button" role="menuitem" key={pin.id} onClick={() => { setList(false); onOpen(pin.id); }}>
              <small>{pin.senderName ?? (pin.isOutgoing ? 'Вы' : 'Собеседник')} · {formatDateTime(pin.date)}</small>
              <span>{label(pin)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
