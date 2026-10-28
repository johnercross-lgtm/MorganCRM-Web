'use client';

import { useState } from 'react';
import {
  BookmarkPlus, Check, Copy, ExternalLink, FileCode2, MessageCircle, Search, Share2, TextSelect,
} from 'lucide-react';
import { FloatingPanel, MenuItem, MenuSeparator, useAnchoredMenu } from './ui/Menu';
import { usePeople } from '@/lib/people-context';

/** A Telegram username a t.me link points at, when it points at one. */
export function telegramUsernameOf(href: string): string | undefined {
  try {
    const url = new URL(href);
    if (!['t.me', 'telegram.me', 'www.t.me'].includes(url.hostname)) return undefined;
    const first = url.pathname.split('/').filter(Boolean)[0];
    if (!first || first.startsWith('+') || ['joinchat', 'addstickers', 's', 'c', 'share'].includes(first)) return undefined;
    return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(first) ? first : undefined;
  } catch {
    return undefined;
  }
}

export function describeLink(href: string): { host: string; scheme: string } {
  try {
    const url = new URL(href);
    if (url.protocol === 'mailto:') return { host: url.pathname, scheme: 'mail' };
    if (url.protocol === 'tel:') return { host: url.pathname, scheme: 'tel' };
    return { host: url.hostname.replace(/^www\./, ''), scheme: 'web' };
  } catch {
    return { host: href, scheme: 'web' };
  }
}

/**
 * A link in a message that is more than a jump.
 *
 * A plain click opens a small toolkit instead of leaving the app: open, copy
 * the address, copy its text or as Markdown, select it, keep it on the client
 * card, share it — and a t.me link can open right here. ⌘/Ctrl-click and the
 * middle button still open the page directly, the way a browser always has.
 * Links do not drag, so a selection can start or end on one.
 */
export function SmartLink({ href, children, chatID }: { href: string; children: React.ReactNode; chatID?: string }) {
  const menu = useAnchoredMenu();
  const people = usePeople();
  const [done, setDone] = useState<string>();
  const [anchor, setAnchor] = useState<HTMLAnchorElement | null>(null);

  const label = anchor?.textContent?.trim() || href;
  const { host, scheme } = describeLink(href);
  const username = telegramUsernameOf(href);

  const flash = (key: string) => {
    setDone(key);
    window.setTimeout(() => setDone((current) => (current === key ? undefined : current)), 1_400);
  };
  const copy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      flash(key);
    } catch { /* Clipboard refused: the address stays selectable in the card. */ }
  };
  const select = () => {
    if (!anchor) return;
    const range = document.createRange();
    range.selectNodeContents(anchor);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    menu.close();
  };
  const open = () => {
    window.open(href, '_blank', 'noopener,noreferrer');
    menu.close();
  };

  return (
    <>
      <a
        ref={setAnchor}
        href={href}
        target="_blank"
        rel="noreferrer"
        draggable={false}
        className={menu.isOpen ? 'link-active' : undefined}
        title={href}
        onClick={(event) => {
          // A modified or middle click keeps the browser's own behaviour.
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
          // A click that ends a text selection should not pop a menu over it.
          if (window.getSelection()?.toString()) { event.preventDefault(); return; }
          event.preventDefault();
          menu.openAt({ x: event.clientX, y: event.clientY + 8 });
        }}
        onContextMenu={(event) => { event.stopPropagation(); menu.openFromEvent(event); }}
      >
        {children}
      </a>
      {menu.at && (
        <FloatingPanel at={menu.at} onClose={menu.close} className="link-panel">
          <div className="link-card">
            <strong>{host}</strong>
            <span className="link-card-url" title="Адрес можно выделить мышью">{href}</span>
          </div>
          <div className="menu-panel">
            <MenuItem
              label={scheme === 'mail' ? 'Написать письмо' : scheme === 'tel' ? 'Позвонить' : 'Открыть в новой вкладке'}
              icon={<ExternalLink size={13} />}
              hint="⌘-клик открывает сразу"
              onClick={open}
            />
            {username && (
              <MenuItem
                label={`Открыть @${username} в MorganCRM`}
                icon={<MessageCircle size={13} />}
                onClick={() => { void people.openPerson({ username }); menu.close(); }}
              />
            )}
            <MenuSeparator />
            <MenuItem
              label={done === 'url' ? 'Ссылка скопирована' : 'Скопировать ссылку'}
              icon={done === 'url' ? <Check size={13} /> : <Copy size={13} />}
              onClick={() => void copy('url', href)}
            />
            {label !== href && (
              <MenuItem
                label={done === 'text' ? 'Текст скопирован' : 'Скопировать текст ссылки'}
                icon={done === 'text' ? <Check size={13} /> : <Copy size={13} />}
                onClick={() => void copy('text', label)}
              />
            )}
            <MenuItem
              label={done === 'md' ? 'Markdown скопирован' : 'Скопировать как Markdown'}
              icon={done === 'md' ? <Check size={13} /> : <FileCode2 size={13} />}
              onClick={() => void copy('md', `[${label.replace(/([\\[\]])/g, '\\$1')}](${href})`)}
            />
            <MenuItem label="Выделить ссылку" icon={<TextSelect size={13} />} hint="Затем ⌘C или перетаскивание" onClick={select} />
            <MenuSeparator />
            {chatID && people.saveLink && (
              <MenuItem
                label={done === 'saved' ? 'Сохранено в карточку' : 'Сохранить в карточку клиента'}
                icon={done === 'saved' ? <Check size={13} /> : <BookmarkPlus size={13} />}
                onClick={() => {
                  void people.saveLink!(chatID, label !== href ? label : host, href)
                    .then(() => flash('saved'))
                    .catch(() => undefined);
                }}
              />
            )}
            {scheme === 'web' && (
              <MenuItem
                label="Найти в Google"
                icon={<Search size={13} />}
                onClick={() => {
                  window.open(`https://www.google.com/search?q=${encodeURIComponent(href)}`, '_blank', 'noopener,noreferrer');
                  menu.close();
                }}
              />
            )}
            {typeof navigator !== 'undefined' && 'share' in navigator && (
              <MenuItem
                label="Поделиться…"
                icon={<Share2 size={13} />}
                onClick={() => { void navigator.share({ url: href, title: label }).catch(() => undefined); menu.close(); }}
              />
            )}
          </div>
        </FloatingPanel>
      )}
    </>
  );
}
