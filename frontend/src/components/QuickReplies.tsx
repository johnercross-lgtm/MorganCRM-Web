'use client';

import { useEffect, useRef, useState } from 'react';
import { Send, TextCursorInput, Zap } from 'lucide-react';

import { api } from '@/lib/api';
import type { QuickReply } from '@/lib/types';
import { usePremium } from './Transcript';

/** Telegram Business quick replies in the composer (Premium). */
export function QuickReplies({ chatID, disabled, onInsert }: { chatID: string; disabled?: boolean; onInsert: (text: string) => void }) {
  const premium = usePremium();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<QuickReply[]>();
  const [error, setError] = useState('');
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    setError('');
    void api.business().then((state) => setItems(state.shortcuts)).catch((failure) => setError(failure instanceof Error ? failure.message : 'Не удалось загрузить.'));
    const close = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  if (!premium) return null;
  return (
    <span className="quick-replies" ref={box}>
      <button type="button" className="composer-action" title="Быстрые ответы" aria-label="Быстрые ответы" aria-expanded={open} disabled={disabled} onClick={() => setOpen((v) => !v)}><Zap size={16} /></button>
      {open && (
        <div className="quick-replies-pop" role="menu" aria-label="Быстрые ответы">
          {error && <p className="biz-error">{error}</p>}
          {!error && !items && <p className="biz-hint">Загружаю…</p>}
          {items?.length === 0 && <p className="biz-hint">Нет быстрых ответов. Добавьте их в Настройки → Business.</p>}
          {items?.map((item) => (
            <div key={item.id} className="quick-reply-row">
              <div><b>/{item.name}</b><span>{item.text ?? (item.hasMedia ? 'Вложение' : '')}{item.messageCount > 1 ? ` · ещё ${item.messageCount - 1}` : ''}</span></div>
              {item.text && <button type="button" title="Вставить текст в поле ввода" aria-label={`Вставить ${item.name}`} onClick={() => { onInsert(item.text ?? ''); setOpen(false); }}><TextCursorInput size={14} /></button>}
              <button type="button" title="Отправить сразу" aria-label={`Отправить ${item.name}`} onClick={() => { void api.sendQuickReply(chatID, item.id).then(() => setOpen(false)).catch((failure) => setError(failure instanceof Error ? failure.message : 'Не отправилось.')); }}><Send size={14} /></button>
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
