'use client';

import { createPortal } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

type Point = { x: number; y: number };

/**
 * A floating panel anchored to a point on screen.
 *
 * Rendered into `document.body` rather than inside the row that opened it, so
 * a menu on a chat row can never be clipped by the list's own scroll box, and
 * closing it never depends on where the click landed.
 */
export function FloatingPanel({
  at, onClose, children, align = 'start', className = '',
}: {
  at: Point;
  onClose: () => void;
  children: React.ReactNode;
  align?: 'start' | 'end';
  className?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<Point>(at);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    const box = element.getBoundingClientRect();
    const margin = 8;
    let x = align === 'end' ? at.x - box.width : at.x;
    let y = at.y;
    if (x + box.width > window.innerWidth - margin) x = window.innerWidth - box.width - margin;
    if (y + box.height > window.innerHeight - margin) y = Math.max(margin, at.y - box.height);
    setPosition({ x: Math.max(margin, x), y: Math.max(margin, y) });
  }, [at.x, at.y, align, mounted]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (!panel.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    // `capture` so a click on another menu's trigger closes this one first.
    document.addEventListener('mousedown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  if (!mounted) return null;
  return createPortal(
    <div ref={panel} className={`floating-panel ${className}`} style={{ left: position.x, top: position.y }} role="menu">
      {children}
    </div>,
    document.body,
  );
}

export function MenuItem({
  label, icon, onClick, danger = false, disabled = false, hint,
}: {
  label: string;
  icon?: React.ReactNode;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`menu-item ${danger ? 'danger' : ''}`}
      disabled={disabled}
      title={hint}
      onClick={onClick}
    >
      <span className="menu-item-icon">{icon}</span>
      <span className="menu-item-label">{label}</span>
    </button>
  );
}

export function MenuSeparator() {
  return <div className="menu-separator" role="separator" />;
}

export function MenuHeading({ children }: { children: React.ReactNode }) {
  return <div className="menu-heading">{children}</div>;
}

/**
 * Opening state for a menu: where it should appear, and how it was asked for.
 * One hook for both the `…` button and the right-click, so both open the very
 * same list in the same place.
 */
export function useAnchoredMenu() {
  const [at, setAt] = useState<Point>();

  const openAt = useCallback((point: Point) => setAt(point), []);
  const openBelow = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const box = element.getBoundingClientRect();
    setAt({ x: box.left, y: box.bottom + 4 });
  }, []);
  const openFromEvent = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setAt({ x: event.clientX, y: event.clientY });
  }, []);
  const close = useCallback(() => setAt(undefined), []);

  return { at, isOpen: at !== undefined, openAt, openBelow, openFromEvent, close };
}

/** A single-line editor used for renaming in place. */
export function InlineTextForm({
  initialValue, placeholder, submitLabel, onSubmit, onCancel, autoFocus = true,
}: {
  initialValue?: string;
  placeholder: string;
  submitLabel?: string;
  onSubmit: (value: string) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [value, setValue] = useState(initialValue ?? '');
  return (
    <form
      className="inline-form"
      onSubmit={(event) => {
        event.preventDefault();
        const clean = value.trim();
        if (clean) onSubmit(clean);
      }}
    >
      <input
        autoFocus={autoFocus}
        value={value}
        placeholder={placeholder}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Escape') onCancel?.(); }}
        aria-label={placeholder}
      />
      <button type="submit" disabled={!value.trim()}>{submitLabel ?? 'ОК'}</button>
      {onCancel && <button type="button" className="ghost" onClick={onCancel}>Отмена</button>}
    </form>
  );
}
