'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Languages } from 'lucide-react';
import { api } from '@/lib/api';
import '../app/translate-selection.css';

const SETTLE_MS = 450;
const MAX_LENGTH = 1500;

/** Selected text worth translating: mostly Latin letters, a real word or more. */
export function looksEnglish(text: string): boolean {
  const value = text.trim();
  if (value.length < 3 || value.length > MAX_LENGTH) return false;
  const latin = (value.match(/[A-Za-z]/g) ?? []).length;
  const other = (value.match(/\p{L}/gu) ?? []).length - latin;
  return latin >= 3 && /[A-Za-z]{2,}/.test(value) && latin >= other * 4;
}

type Card = { top: number; left: number; text: string; state: 'loading' | 'done'; translation?: string; detected?: string };

function ownElement(node: Node | null): Element | null {
  return node ? (node instanceof Element ? node : node.parentElement) : null;
}

/**
 * Select English text anywhere and, a moment after the selection settles, a
 * small card fades in beside it with the Russian translation. It leaves on
 * its own when the selection is dropped, the page scrolls or Esc is pressed.
 */
export function TranslateSelection() {
  const [card, setCard] = useState<Card>();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const request = useRef(0);
  const cache = useRef(new Map<string, { text: string; detected: string }>());

  useEffect(() => {
    const hide = () => { window.clearTimeout(timer.current); request.current++; setCard(undefined); };

    const evaluate = async () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) { hide(); return; }
      const range = selection.getRangeAt(0);
      const host = ownElement(range.commonAncestorContainer);
      if (!host || host.closest('.translate-card, input, textarea, [contenteditable="true"], .text-expander-backdrop')) return;
      const text = selection.toString().replace(/\s+/g, ' ').trim();
      if (!looksEnglish(text)) { hide(); return; }
      const rect = range.getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      const width = 320;
      const left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), window.innerWidth - width - 8);
      const top = rect.bottom + 10;
      const ticket = ++request.current;
      const hit = cache.current.get(text);
      setCopied(false);
      setCard({ top, left, text, state: hit ? 'done' : 'loading', translation: hit?.text, detected: hit?.detected });
      if (hit) return;
      try {
        const result = await api.translate(text);
        if (ticket !== request.current) return;
        cache.current.set(text, result);
        // Already Russian/Ukrainian, or nothing changed: nothing to show.
        if (/^(ru|uk)/.test(result.detected) || result.text.trim().toLowerCase() === text.toLowerCase()) { setCard(undefined); return; }
        setCard((current) => (current ? { ...current, state: 'done', translation: result.text, detected: result.detected } : current));
      } catch {
        if (ticket === request.current) setCard(undefined);
      }
    };

    const settle = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void evaluate(), SETTLE_MS);
    };
    const onSelectionChange = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) hide();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); };
    const onScroll = (event: Event) => { if (!(event.target as Element | null)?.closest?.('.translate-card')) hide(); };

    document.addEventListener('mouseup', settle);
    document.addEventListener('keyup', settle);
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', hide);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener('mouseup', settle);
      document.removeEventListener('keyup', settle);
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', hide);
    };
  }, []);

  if (!card) return null;

  const copy = async () => {
    if (!card.translation) return;
    try { await navigator.clipboard.writeText(card.translation); setCopied(true); } catch { /* selection stays copyable */ }
  };

  return createPortal(
    <div
      className="translate-card"
      style={{ top: card.top, left: card.left }}
      role="status"
      aria-live="polite"
      // Pressing inside must not drop the selection that is being translated.
      onMouseDown={(event) => event.preventDefault()}
    >
      <div className="translate-head">
        <Languages size={12} />
        <span>{(card.detected || 'en').toUpperCase().slice(0, 2)} → RU</span>
        {card.state === 'done' && (
          <button type="button" onClick={() => void copy()} aria-label="Скопировать перевод" title={copied ? 'Скопировано' : 'Скопировать перевод'}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
          </button>
        )}
      </div>
      {card.state === 'loading'
        ? <div className="translate-skeleton" aria-label="Перевожу"><span /><span /></div>
        : <p>{card.translation}</p>}
    </div>,
    document.body,
  );
}
