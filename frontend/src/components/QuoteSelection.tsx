'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Quote } from 'lucide-react';
import type { Message } from '@/lib/types';
import '../app/quote-selection.css';

export type ReplyQuote = { messageID: string; text: string; position: number };

/**
 * Where the quote starts in the message, in UTF-16 units (JavaScript's own),
 * which is what Telegram asks for. Rendering may fold whitespace, so a loose
 * match is tried before giving up on the exact position.
 */
export function quotePosition(messageText: string, quote: string): number {
  const exact = messageText.indexOf(quote);
  if (exact >= 0) return exact;
  const words = quote.split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const pattern = new RegExp(words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'));
  return messageText.search(pattern) >= 0 ? messageText.search(pattern) : 0;
}

type Anchor = { top: number; left: number; below: boolean; message: Message; text: string };

function elementOf(node: Node | null): Element | null {
  if (!node) return null;
  return node instanceof Element ? node : node.parentElement;
}

/**
 * A small "Цитировать" button that fades in over text selected inside one
 * message of this timeline. It answers that message quoting just the part.
 */
export function QuoteSelection({ container, messages, disabled, onQuote }: {
  container: React.RefObject<HTMLElement | null>;
  messages: Message[];
  disabled?: boolean;
  onQuote: (message: Message, quote: ReplyQuote) => void;
}) {
  const [anchor, setAnchor] = useState<Anchor>();
  const [copied, setCopied] = useState(false);

  const evaluate = useCallback(() => {
    const root = container.current;
    const selection = window.getSelection();
    if (disabled || !root || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      setAnchor(undefined);
      return;
    }
    const range = selection.getRangeAt(0);
    const start = elementOf(range.startContainer)?.closest('.message-text');
    const end = elementOf(range.endContainer)?.closest('.message-text');
    const row = start?.closest<HTMLElement>('[data-message-id]');
    const text = selection.toString().trim();
    const message = row ? messages.find((item) => item.id === row.dataset.messageId) : undefined;
    if (!start || start !== end || !row || !root.contains(row) || !text || !message || message.isOptimistic) {
      setAnchor(undefined);
      return;
    }
    const rect = range.getBoundingClientRect();
    const bounds = root.getBoundingClientRect();
    const below = rect.top - 44 < bounds.top;
    setCopied(false);
    setAnchor({
      top: below ? rect.bottom + 8 : rect.top - 40,
      left: Math.min(Math.max(rect.left + rect.width / 2, bounds.left + 70), bounds.right - 70),
      below,
      message,
      text,
    });
  }, [container, disabled, messages]);

  useEffect(() => {
    const root = container.current;
    if (!root) return undefined;
    // Shown when the selection is finished, hidden as soon as it collapses.
    const settle = () => requestAnimationFrame(evaluate);
    const onSelectionChange = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) setAnchor(undefined);
    };
    const hide = () => setAnchor(undefined);
    root.addEventListener('mouseup', settle);
    root.addEventListener('keyup', settle);
    root.addEventListener('scroll', hide, { passive: true });
    document.addEventListener('selectionchange', onSelectionChange);
    window.addEventListener('resize', hide);
    return () => {
      root.removeEventListener('mouseup', settle);
      root.removeEventListener('keyup', settle);
      root.removeEventListener('scroll', hide);
      document.removeEventListener('selectionchange', onSelectionChange);
      window.removeEventListener('resize', hide);
    };
  }, [container, evaluate]);

  useEffect(() => { if (disabled) setAnchor(undefined); }, [disabled]);

  if (!anchor) return null;

  const quote = () => {
    onQuote(anchor.message, {
      messageID: anchor.message.id,
      text: anchor.text,
      position: quotePosition(anchor.message.text, anchor.text),
    });
    window.getSelection()?.removeAllRanges();
    setAnchor(undefined);
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(anchor.text); setCopied(true); } catch { /* the selection is still there to copy by hand */ }
  };

  return createPortal(
    <div
      className={`quote-pop ${anchor.below ? 'below' : ''}`}
      style={{ top: anchor.top, left: anchor.left }}
      role="toolbar"
      aria-label="Действия с выделенным текстом"
      // Keep the selection while the buttons are pressed.
      onMouseDown={(event) => event.preventDefault()}
    >
      <button type="button" onClick={quote} title="Ответить, процитировав выделенное">
        <Quote size={14} /> Цитировать
      </button>
      <button type="button" className="quote-pop-icon" onClick={() => void copy()} title={copied ? 'Скопировано' : 'Скопировать выделенное'} aria-label="Скопировать выделенное">
        <Copy size={13} />
      </button>
    </div>,
    document.body,
  );
}
