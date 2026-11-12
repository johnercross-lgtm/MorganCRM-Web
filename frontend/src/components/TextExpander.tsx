'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Maximize2, Minimize2, Send } from 'lucide-react';
import '../app/text-expander.css';

/** `⌘⇧E` / `Ctrl+Shift+E` opens the focused field full screen. */
export const EXPAND_SHORTCUT = 'KeyE';

const OVERLAY_CLASS = 'text-expander-input';

type Session = {
  target: HTMLTextAreaElement;
  title: string;
  submitLabel?: string;
};

function isExpandable(element: Element | null): element is HTMLTextAreaElement {
  return element instanceof HTMLTextAreaElement
    && !element.disabled
    && !element.readOnly
    && !element.classList.contains(OVERLAY_CLASS)
    && element.closest('[data-expand="off"]') === null;
}

/**
 * Writes into a React-controlled field the way typing does: through the
 * native setter, then an `input` event, so the owner's `onChange` runs and its
 * state (drafts, mentions, autosave) stays the single source of truth.
 */
export function writeFieldValue(target: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  setter?.call(target, value);
  target.dispatchEvent(new Event('input', { bubbles: true }));
}

/** What sends this field: its form, or a button the owner marked for it. */
function submitControl(target: HTMLTextAreaElement): { label: string; run: () => void } | undefined {
  const scope = target.closest('[data-expand-scope]');
  const marked = scope?.querySelector<HTMLButtonElement>('[data-expand-submit]');
  if (marked) {
    return { label: marked.dataset.expandSubmit || marked.getAttribute('aria-label') || 'Отправить', run: () => marked.click() };
  }
  const form = target.form;
  if (!form) return undefined;
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"], button:not([type])');
  const label = button?.textContent?.trim() || button?.getAttribute('aria-label') || 'Сохранить';
  return { label, run: () => form.requestSubmit() };
}

function fieldTitle(target: HTMLTextAreaElement): string {
  const labelled = target.dataset.expandTitle
    || target.getAttribute('aria-label')
    || target.labels?.[0]?.textContent?.trim()
    || target.placeholder;
  return (labelled || 'Текст').replace(/…$/, '');
}

/**
 * Lets every multi-line field in the workspace open full screen.
 *
 * A small button appears over whichever textarea has focus (or press ⌘⇧E).
 * The big editor edits the original field live, so nothing is copied back on
 * close and nothing is lost if it is closed with Esc. While it is open the
 * original field is told nothing about losing focus: inline editors that save
 * and close on blur stay open underneath.
 */
export function TextExpander() {
  const [focused, setFocused] = useState<HTMLTextAreaElement>();
  const [anchor, setAnchor] = useState<{ top: number; left: number }>();
  const [session, setSession] = useState<Session>();
  const [value, setValue] = useState('');
  const [detached, setDetached] = useState(false);
  const [copied, setCopied] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const sessionRef = useRef<Session>(undefined);
  sessionRef.current = session;

  const open = useCallback((target: HTMLTextAreaElement) => {
    const control = submitControl(target);
    setValue(target.value);
    setDetached(false);
    setCopied(false);
    setSession({ target, title: fieldTitle(target), submitLabel: control?.label });
  }, []);

  // Track the focused textarea; the overlay's own editor never counts.
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      if (sessionRef.current) return;
      setFocused(isExpandable(event.target as Element) ? event.target as HTMLTextAreaElement : undefined);
    };
    const onFocusOut = (event: FocusEvent) => {
      if (sessionRef.current) return;
      const next = event.relatedTarget as Element | null;
      if (next?.closest('.text-expander-trigger')) return;
      setFocused((current) => (current === event.target ? undefined : current));
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (sessionRef.current || event.code !== EXPAND_SHORTCUT || !event.shiftKey || !(event.metaKey || event.ctrlKey)) return;
      const active = document.activeElement;
      if (!isExpandable(active)) return;
      event.preventDefault();
      open(active);
    };
    // A button of the owner's (the phone composer) can open its own field.
    const onRequest = (event: Event) => {
      const target = (event as CustomEvent<{ target?: HTMLTextAreaElement }>).detail?.target;
      if (target && isExpandable(target)) open(target);
    };
    window.addEventListener('morgancrm:expand', onRequest);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKeyDown);
    if (isExpandable(document.activeElement)) setFocused(document.activeElement);
    return () => {
      window.removeEventListener('morgancrm:expand', onRequest);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Keep the trigger pinned to the field's top-right corner.
  useLayoutEffect(() => {
    if (!focused || session) {
      setAnchor(undefined);
      return undefined;
    }
    const place = () => {
      if (!focused.isConnected) {
        setFocused(undefined);
        return;
      }
      const rect = focused.getBoundingClientRect();
      if (rect.width < 40 || rect.height === 0) {
        setAnchor(undefined);
        return;
      }
      // Above the field when there is room, otherwise inside its corner.
      const top = rect.top >= 34 ? rect.top - 28 : rect.top + 4;
      setAnchor({ top, left: Math.max(4, rect.right - 28) });
    };
    place();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(place);
    observer?.observe(focused);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    focused.addEventListener('input', place);
    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      focused.removeEventListener('input', place);
    };
  }, [focused, session]);

  // While open, the original field must not hear that it lost focus.
  useEffect(() => {
    if (!session) return undefined;
    const { target } = session;
    const swallow = (event: FocusEvent) => {
      if (event.target === target) event.stopImmediatePropagation();
    };
    window.addEventListener('focusout', swallow, true);
    window.addEventListener('blur', swallow, true);
    const selectionStart = target.selectionStart;
    const selectionEnd = target.selectionEnd;
    requestAnimationFrame(() => {
      const node = editor.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(selectionStart ?? node.value.length, selectionEnd ?? node.value.length);
    });
    return () => {
      window.removeEventListener('focusout', swallow, true);
      window.removeEventListener('blur', swallow, true);
    };
  }, [session]);

  const close = useCallback((then?: () => void) => {
    const current = sessionRef.current;
    if (!current) return;
    const node = editor.current;
    const start = node?.selectionStart ?? current.target.value.length;
    const end = node?.selectionEnd ?? start;
    setSession(undefined);
    if (!current.target.isConnected) return;
    // Back to the field, caret where it was in the big editor.
    requestAnimationFrame(() => {
      current.target.focus();
      current.target.setSelectionRange(start, end);
      then?.();
    });
  }, []);

  const change = (next: string) => {
    setValue(next);
    const target = sessionRef.current?.target;
    if (!target?.isConnected) {
      setDetached(true);
      return;
    }
    writeFieldValue(target, next);
  };

  const submit = () => {
    const target = sessionRef.current?.target;
    if (!target) return;
    const control = submitControl(target);
    close(control?.run);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch { /* The text is still selectable in the editor. */ }
  };

  const lines = value ? value.split('\n').length : 0;
  const words = value.trim() ? value.trim().split(/\s+/).length : 0;

  return (
    <>
      {anchor && focused && !session && createPortal(
        <button
          type="button"
          className="text-expander-trigger"
          style={{ top: anchor.top, left: anchor.left }}
          aria-label="Развернуть поле на весь экран"
          title="Развернуть на весь экран (⌘⇧E)"
          // Keep the caret and focus in the field until the editor takes over.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => open(focused)}
        >
          <Maximize2 size={13} />
        </button>,
        document.body,
      )}

      {session && createPortal(
        <div className="text-expander-backdrop" role="presentation" onMouseDown={() => close()}>
          <section
            className="text-expander-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`${session.title} — на весь экран`}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="text-expander-head">
              <div>
                <strong>{session.title}</strong>
                <small>{value.length} симв. · {words} сл. · {lines} стр.</small>
              </div>
              <button type="button" className="text-expander-ghost" onClick={() => void copy()} title="Скопировать весь текст">
                <Copy size={14} /> {copied ? 'Скопировано' : 'Копировать'}
              </button>
              <button type="button" className="text-expander-ghost" onClick={() => close()} aria-label="Свернуть" title="Свернуть (Esc)">
                <Minimize2 size={15} />
              </button>
            </header>

            {detached && (
              <p className="text-expander-warning" role="alert">
                Исходное поле закрылось — текст остался здесь. Скопируйте его, чтобы не потерять.
              </p>
            )}

            <textarea
              ref={editor}
              className={OVERLAY_CLASS}
              value={value}
              maxLength={session.target.maxLength > 0 ? session.target.maxLength : undefined}
              placeholder={session.target.placeholder}
              aria-label={session.title}
              spellCheck
              onChange={(event) => change(event.target.value)}
              onKeyDown={(event) => {
                // Esc and ⌘↵ belong to this editor, not to the quick chat or
                // a dialog underneath that also listens on window.
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.nativeEvent.stopImmediatePropagation();
                  close();
                } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  event.nativeEvent.stopImmediatePropagation();
                  if (event.shiftKey && session.submitLabel) submit();
                  else close();
                }
              }}
            />

            <footer className="text-expander-foot">
              <span>Enter — новая строка · ⌘↵ — готово{session.submitLabel ? ` · ⌘⇧↵ — ${session.submitLabel.toLowerCase()}` : ''} · Esc — свернуть</span>
              <div>
                <button type="button" className="text-expander-ghost" onClick={() => close()}>Готово</button>
                {session.submitLabel && !detached && (
                  <button type="button" className="text-expander-primary" onClick={submit}>
                    <Send size={14} /> {session.submitLabel}
                  </button>
                )}
              </div>
            </footer>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
