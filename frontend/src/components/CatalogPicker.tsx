'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleSlash, Folder, Plus, Search, Star } from 'lucide-react';
import '../app/catalog-picker.css';

export type PickerItem = {
  id: string;
  title: string;
  color?: string;
  /** Indentation level, for folders. */
  depth?: number;
  /** "Parent / Child" shown while searching, so equal names stay apart. */
  path?: string;
  count?: number;
};

type Props = {
  heading: string;
  items: PickerItem[];
  selected: string[];
  /** `single` closes after a choice; `multi` stays open so several can be ticked. */
  mode: 'single' | 'multi';
  kind: 'folder' | 'dot';
  onToggle: (id: string) => void;
  /** The "none" row of a single-choice list. */
  noneLabel?: string;
  onNone?: () => void;
  /** Folders: the first-chosen one is the main one; a star moves it. */
  primaryID?: string;
  onPrimary?: (id: string) => void;
  createNoun: string;
  /** Without it the list only chooses; it never offers to create. */
  onCreate?: (title: string) => Promise<void> | void;
  /** A ready name to create from, offered as one click (a folder named after the dialog). */
  suggestion?: string;
  onClose: () => void;
};

export function matches(item: PickerItem, query: string): boolean {
  const needle = query.trim().toLowerCase().replace(/^#+/, '');
  if (!needle) return true;
  return (item.path ?? item.title).toLowerCase().includes(needle);
}

/**
 * One list for folders, statuses, labels and tags: type to narrow it, ↑↓ and
 * Enter to choose, and a name that does not exist yet becomes a "Создать" row.
 */
export function CatalogPicker({
  heading, items, selected, mode, kind, onToggle, noneLabel, onNone, primaryID, onPrimary, createNoun, onCreate, suggestion, onClose,
}: Props) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const trimmed = query.trim();
  const searching = trimmed.length > 0;
  const visible = useMemo(() => items.filter((item) => matches(item, query)), [items, query]);
  const exact = items.some((item) => item.title.trim().toLowerCase() === trimmed.toLowerCase().replace(/^#+/, ''));
  const canCreate = Boolean(onCreate) && searching && !exact;
  // Rows the keyboard walks: the "none" row (when not searching), matches, then "create".
  const rowCount = (noneLabel && !searching ? 1 : 0) + visible.length + (canCreate ? 1 : 0);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { setCursor(0); }, [query]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [cursor]);

  const create = async () => {
    if (!canCreate || busy) return;
    setBusy(true);
    try {
      await onCreate?.(trimmed.replace(/^#+\s*/, ''));
      setQuery('');
      if (mode === 'single') onClose();
    } finally {
      setBusy(false);
    }
  };

  const suggestionTitle = suggestion?.trim() ?? '';
  const canSuggest = Boolean(onCreate) && suggestionTitle !== '' && !searching
    && !items.some((item) => item.title.trim().toLowerCase() === suggestionTitle.toLowerCase());
  const createSuggestion = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onCreate?.(suggestionTitle);
      if (mode === 'single') onClose();
    } finally {
      setBusy(false);
    }
  };

  const choose = (id: string) => {
    onToggle(id);
    if (mode === 'single') onClose();
  };

  const activate = (index: number) => {
    let at = index;
    if (noneLabel && !searching) {
      if (at === 0) { onNone?.(); if (mode === 'single') onClose(); return; }
      at -= 1;
    }
    if (at < visible.length) choose(visible[at]!.id);
    else void create();
  };

  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setCursor((value) => Math.min(rowCount - 1, value + 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setCursor((value) => Math.max(0, value - 1)); }
    else if (event.key === 'Enter') { event.preventDefault(); if (rowCount > 0) activate(cursor); }
    else if (event.key === 'Escape') { event.nativeEvent.stopImmediatePropagation(); onClose(); }
  };

  const offset = noneLabel && !searching ? 1 : 0;
  const isSelected = (id: string) => selected.includes(id);

  return (
    <div className="catalog-picker" onKeyDown={keys}>
      <label className="catalog-search">
        <Search size={13} />
        <input
          ref={input}
          value={query}
          placeholder={`${heading} — найти или создать`}
          aria-label={`${heading}: поиск`}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>

      {canSuggest && (
        <button type="button" className="catalog-suggest" disabled={busy} onClick={() => void createSuggestion()}>
          <Plus size={13} />
          <span>Создать {createNoun} из диалога: <b>{suggestionTitle}</b></span>
        </button>
      )}

      <div className="catalog-list" ref={list} role="listbox" aria-multiselectable={mode === 'multi'} aria-label={heading}>
        {noneLabel && !searching && (
          <button
            type="button"
            role="option"
            aria-selected={selected.length === 0}
            data-active={cursor === 0}
            className={`catalog-row none ${cursor === 0 ? 'active' : ''}`}
            onMouseEnter={() => setCursor(0)}
            onClick={() => activate(0)}
          >
            <span className="catalog-mark"><CircleSlash size={13} /></span>
            <span className="catalog-title">{noneLabel}</span>
            {selected.length === 0 && <Check size={13} className="catalog-check" />}
          </button>
        )}

        {visible.map((item, index) => {
          const position = index + offset;
          const chosen = isSelected(item.id);
          return (
            <div
              key={item.id}
              role="option"
              aria-selected={chosen}
              tabIndex={-1}
              data-active={cursor === position}
              className={`catalog-row ${chosen ? 'chosen' : ''} ${cursor === position ? 'active' : ''}`}
              style={{ paddingLeft: 8 + (searching ? 0 : (item.depth ?? 0) * 14) }}
              onMouseEnter={() => setCursor(position)}
              onClick={() => choose(item.id)}
            >
              <span className={`catalog-mark ${item.color ? `tone-${item.color}` : ''}`}>
                {kind === 'folder' ? <Folder size={13} /> : <span className="catalog-dot" />}
              </span>
              <span className="catalog-title">
                {searching && item.path ? item.path : item.title}
              </span>
              {typeof item.count === 'number' && item.count > 0 && <span className="catalog-count">{item.count}</span>}
              {onPrimary && chosen && (
                <button
                  type="button"
                  className={`catalog-star ${primaryID === item.id ? 'on' : ''}`}
                  title={primaryID === item.id ? 'Основная папка' : 'Сделать основной'}
                  aria-label={primaryID === item.id ? `«${item.title}» — основная папка` : `Сделать «${item.title}» основной`}
                  onClick={(event) => { event.stopPropagation(); onPrimary(item.id); }}
                >
                  <Star size={12} />
                </button>
              )}
              {chosen && <Check size={13} className="catalog-check" />}
            </div>
          );
        })}

        {visible.length === 0 && !canCreate && <div className="catalog-empty">Ничего нет. Введите название — создам.</div>}

        {canCreate && (
          <button
            type="button"
            className={`catalog-row create ${cursor === visible.length + offset ? 'active' : ''}`}
            data-active={cursor === visible.length + offset}
            disabled={busy}
            onMouseEnter={() => setCursor(visible.length + offset)}
            onClick={() => void create()}
          >
            <span className="catalog-mark"><Plus size={13} /></span>
            <span className="catalog-title">Создать {createNoun} «{trimmed.replace(/^#+\s*/, '')}»</span>
            <kbd>↵</kbd>
          </button>
        )}
      </div>

      {mode === 'multi' && (
        <div className="catalog-foot">
          <span>{selected.length ? `Выбрано: ${selected.length}` : 'Ничего не выбрано'}</span>
          <button type="button" onClick={onClose}>Готово</button>
        </div>
      )}
    </div>
  );
}
