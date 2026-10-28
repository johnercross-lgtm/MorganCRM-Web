'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, GripVertical, Link2, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { FloatingPanel, MenuItem, MenuSeparator, useAnchoredMenu } from './ui/Menu';
import type { FocusLink } from '@/lib/types';

/** Fired by the workspace when the server says the bookmarks changed elsewhere. */
export const FOCUS_LINKS_EVENT = 'morgancrm:focus-links';

/**
 * Accepts what people actually paste: `drive.google.com/x`, ` https://… `,
 * `www.site.com`. Anything that still is not an http(s) address is refused.
 */
export function normalizeLinkInput(raw: string): string | undefined {
  const value = raw.trim();
  if (!value || /\s/.test(value)) return undefined;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

type Draft = { id?: string; url: string; title: string };

/**
 * Working bookmarks that stay in the Focus sidebar: a click opens the site in
 * a new tab, right-click offers copy, edit and remove, and rows can be dragged
 * into a different order. Stored in the CRM, so they survive a reload and are
 * the same in every tab.
 */
export function FocusLinks() {
  const [links, setLinks] = useState<FocusLink[]>();
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState('');
  const [copiedID, setCopiedID] = useState<string>();
  const [dragID, setDragID] = useState<string>();
  const [menuLink, setMenuLink] = useState<FocusLink>();
  const menu = useAnchoredMenu();
  const urlInput = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    void api.focusLinks().then(setLinks).catch(() => setLinks((current) => current ?? []));
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(FOCUS_LINKS_EVENT, load);
    return () => window.removeEventListener(FOCUS_LINKS_EVENT, load);
  }, [load]);

  const save = async () => {
    if (!draft) return;
    const url = normalizeLinkInput(draft.url);
    if (!url) {
      setError('Это не похоже на адрес сайта.');
      urlInput.current?.focus();
      return;
    }
    const title = draft.title.trim() || undefined;
    try {
      if (draft.id) {
        const updated = await api.updateFocusLink(draft.id, { url, title: title ?? linkHost(url) });
        setLinks((current) => current?.map((link) => (link.id === updated.id ? updated : link)));
      } else {
        const created = await api.createFocusLink({ url, title });
        setLinks((current) => [...(current ?? []), created]);
      }
      setDraft(undefined);
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить ссылку.');
    }
  };

  const remove = async (link: FocusLink) => {
    setLinks((current) => current?.filter((item) => item.id !== link.id));
    try {
      await api.deleteFocusLink(link.id);
    } catch {
      load();
    }
  };

  const copy = async (link: FocusLink) => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopiedID(link.id);
      window.setTimeout(() => setCopiedID((current) => (current === link.id ? undefined : current)), 1400);
    } catch { /* The clipboard can be refused; the address stays visible in edit. */ }
  };

  const reorder = (draggedID: string, targetID: string) => {
    if (!links || draggedID === targetID) return;
    const next = [...links];
    const from = next.findIndex((link) => link.id === draggedID);
    const to = next.findIndex((link) => link.id === targetID);
    if (from < 0 || to < 0) return;
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setLinks(next);
    void Promise.all(next.map((link, index) => api.updateFocusLink(link.id, { sortOrder: index }))).catch(load);
  };

  const addDropped = (event: React.DragEvent) => {
    const dropped = event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text/plain');
    const url = normalizeLinkInput(dropped.split('\n')[0] ?? '');
    if (!url) return;
    event.preventDefault();
    void api.createFocusLink({ url }).then((created) => setLinks((current) => [...(current ?? []), created]));
  };

  const editor = draft && (
    <form
      className="focus-link-form"
      onSubmit={(event) => { event.preventDefault(); void save(); }}
      onKeyDown={(event) => { if (event.key === 'Escape') { setDraft(undefined); setError(''); } }}
    >
      <input
        ref={urlInput}
        autoFocus
        value={draft.url}
        placeholder="https://…"
        aria-label="Адрес ссылки"
        onChange={(event) => setDraft({ ...draft, url: event.target.value })}
      />
      <input
        value={draft.title}
        placeholder="Название (необязательно)"
        aria-label="Название ссылки"
        onChange={(event) => setDraft({ ...draft, title: event.target.value })}
      />
      {error && <p className="focus-link-error" role="alert">{error}</p>}
      <div className="focus-link-form-actions">
        <button type="submit" disabled={!draft.url.trim()}>{draft.id ? 'Сохранить' : 'Добавить'}</button>
        <button type="button" className="ghost" onClick={() => { setDraft(undefined); setError(''); }}>Отмена</button>
      </div>
    </form>
  );

  return (
    <section
      className="focus-links"
      aria-label="Активные ссылки"
      onDragOver={(event) => {
        if (!dragID && (event.dataTransfer.types.includes('text/uri-list') || event.dataTransfer.types.includes('text/plain'))) {
          event.preventDefault();
        }
      }}
      onDrop={(event) => { if (!dragID) addDropped(event); }}
    >
      <div className="focus-links-head">
        <span><Link2 size={13} /> Активные ссылки</span>
        <button
          type="button"
          className="focus-links-add"
          aria-label="Добавить ссылку"
          title="Добавить ссылку"
          onClick={() => { setDraft({ url: '', title: '' }); setError(''); }}
        ><Plus size={14} /></button>
      </div>

      {draft && !draft.id && editor}

      {links === undefined ? (
        <div className="focus-links-empty">Загружаю…</div>
      ) : links.length === 0 && !draft ? (
        <button type="button" className="focus-links-empty action" onClick={() => setDraft({ url: '', title: '' })}>
          Добавьте ссылки, к которым возвращаетесь каждый день: доски, таблицы, диски. Можно перетащить адрес сюда.
        </button>
      ) : (
        <ul className="focus-link-list">
          {links.map((link) => (draft?.id === link.id ? (
            <li key={link.id}>{editor}</li>
          ) : (
            <li
              key={link.id}
              className={`focus-link-row ${dragID === link.id ? 'dragging' : ''}`}
              draggable
              onDragStart={(event) => {
                setDragID(link.id);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('application/morgancrm-focus-link', link.id);
              }}
              onDragEnd={() => setDragID(undefined)}
              onDragOver={(event) => { if (dragID) event.preventDefault(); }}
              onDrop={(event) => {
                if (!dragID) return;
                event.preventDefault();
                event.stopPropagation();
                reorder(dragID, link.id);
                setDragID(undefined);
              }}
              onContextMenu={(event) => { setMenuLink(link); menu.openFromEvent(event); }}
            >
              <GripVertical size={12} className="focus-link-grip" aria-hidden="true" />
              <a
                className="focus-link-open"
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                draggable={false}
                title={link.url}
              >
                <span className="focus-link-mark" aria-hidden="true">{link.title.trim().charAt(0).toUpperCase() || '↗'}</span>
                <span className="focus-link-copy">
                  <strong>{link.title}</strong>
                  <small>{linkHost(link.url)}</small>
                </span>
                <ExternalLink size={12} className="focus-link-arrow" aria-hidden="true" />
              </a>
              <span className="focus-link-tools">
                <button type="button" aria-label={`Скопировать ссылку ${link.title}`} title={copiedID === link.id ? 'Скопировано' : 'Скопировать'} onClick={() => void copy(link)}>
                  <Copy size={12} />
                </button>
                <button type="button" aria-label={`Изменить ${link.title}`} title="Изменить" onClick={() => setDraft({ id: link.id, url: link.url, title: link.title })}>
                  <Pencil size={12} />
                </button>
                <button type="button" aria-label={`Убрать ${link.title}`} title="Убрать" onClick={() => void remove(link)}>
                  <Trash2 size={12} />
                </button>
              </span>
              {copiedID === link.id && <span className="focus-link-copied" role="status">Скопировано</span>}
            </li>
          )))}
        </ul>
      )}

      {menu.at && menuLink && (
        <FloatingPanel at={menu.at} onClose={menu.close} align="start">
          <div className="menu-panel">
            <MenuItem label="Открыть" icon={<ExternalLink size={13} />} onClick={() => { window.open(menuLink.url, '_blank', 'noopener,noreferrer'); menu.close(); }} />
            <MenuItem label="Скопировать ссылку" icon={<Copy size={13} />} onClick={() => { void copy(menuLink); menu.close(); }} />
            <MenuItem label="Изменить" icon={<Pencil size={13} />} onClick={() => { setDraft({ id: menuLink.id, url: menuLink.url, title: menuLink.title }); menu.close(); }} />
            <MenuSeparator />
            <MenuItem label="Убрать из Фокуса" danger icon={<Trash2 size={13} />} onClick={() => { void remove(menuLink); menu.close(); }} />
          </div>
        </FloatingPanel>
      )}
    </section>
  );
}
