'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ExternalLink, LayoutGrid, LoaderCircle, Slash, X } from 'lucide-react';

import { api } from '@/lib/api';
import type { BotInfo, Message, ReplyMarkup, ReplyMarkupButton, WebAppInput, WebAppLaunch } from '@/lib/types';

const MINIAPP_EVENT = 'morgancrm:miniapp';

/** Opens a Mini App in the shared host (`MiniAppHost`), from anywhere. */
export function openMiniApp(chatID: string, input: Omit<WebAppInput, 'theme'>) {
  window.dispatchEvent(new CustomEvent(MINIAPP_EVENT, { detail: { chatID, input } }));
}

const currentTheme = (): 'light' | 'dark' => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

function safeHTTPS(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch { return undefined; }
}

type Notice = { text: string; tone: 'info' | 'alert' | 'error' } | null;

/** The buttons under a bot's message. */
export function InlineKeyboard({ message, markup }: { message: Message; markup: ReplyMarkup }) {
  const [pending, setPending] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const timer = useRef<number | undefined>(undefined);

  const show = useCallback((next: Notice) => {
    window.clearTimeout(timer.current);
    setNotice(next);
    if (next && next.tone === 'info') timer.current = window.setTimeout(() => setNotice(null), 4500);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const press = async (button: ReplyMarkupButton, key: string) => {
    switch (button.type) {
      case 'url':
      case 'loginUrl': {
        const href = button.value && safeHTTPS(button.value);
        if (href) window.open(href, '_blank', 'noopener,noreferrer');
        else show({ text: 'Эту ссылку нельзя открыть из CRM.', tone: 'error' });
        return;
      }
      case 'webApp':
        if (button.value) openMiniApp(message.chatID, { source: 'button', url: button.value, messageID: message.id });
        return;
      case 'copyText':
        try { await navigator.clipboard.writeText(button.value ?? ''); show({ text: 'Скопировано.', tone: 'info' }); }
        catch { show({ text: 'Не удалось скопировать.', tone: 'error' }); }
        return;
      case 'callback': {
        if (!button.value || pending) return;
        setPending(key);
        try {
          const answer = await api.pressCallback(message.chatID, message.id, button.value);
          if (answer.url) {
            const href = safeHTTPS(answer.url);
            if (href) window.open(href, '_blank', 'noopener,noreferrer');
          }
          if (answer.text) show({ text: answer.text, tone: answer.showAlert ? 'alert' : 'info' });
        } catch (reason) {
          show({ text: reason instanceof Error ? reason.message : 'Бот не ответил.', tone: 'error' });
        } finally { setPending(''); }
        return;
      }
      default:
        show({ text: 'Эта кнопка пока не поддерживается в CRM. Нажмите её в Telegram.', tone: 'info' });
    }
  };

  return (
    <div className="bot-inline" role="group" aria-label="Кнопки бота">
      {markup.rows.map((row, rowIndex) => (
        <div className="bot-inline-row" key={rowIndex}>
          {row.map((button, index) => {
            const key = `${rowIndex}:${index}`;
            const external = button.type === 'url' || button.type === 'loginUrl';
            return (
              <button
                type="button"
                key={key}
                className={`bot-inline-button type-${button.type}`}
                disabled={Boolean(pending) && pending !== key}
                onClick={() => void press(button, key)}
                title={button.text}
              >
                <span>{button.text}</span>
                {pending === key && <LoaderCircle size={12} className="bot-spin" />}
                {external && pending !== key && <ExternalLink size={11} />}
                {button.type === 'webApp' && <LayoutGrid size={11} />}
              </button>
            );
          })}
        </div>
      ))}
      {notice && (
        <div className={`bot-notice tone-${notice.tone}`} role={notice.tone === 'info' ? 'status' : 'alert'}>
          <span>{notice.text}</span>
          <button type="button" aria-label="Закрыть" onClick={() => setNotice(null)}><X size={12} /></button>
        </div>
      )}
    </div>
  );
}

/** A bot's reply keyboard, in place of the system keyboard, above the composer. */
export function ReplyKeyboard({ markup, onPress, onClose }: { markup: ReplyMarkup; onPress: (text: string) => void; onClose: () => void }) {
  const [note, setNote] = useState('');
  return (
    <div className="bot-reply-keyboard" role="group" aria-label="Клавиатура бота">
      <div className="bot-reply-head">
        <span>{markup.placeholder ?? 'Варианты бота'}</span>
        <button type="button" onClick={onClose} aria-label="Скрыть клавиатуру"><X size={13} /></button>
      </div>
      <div className="bot-reply-rows">
        {markup.rows.map((row, rowIndex) => (
          <div className="bot-reply-row" key={rowIndex}>
            {row.map((button, index) => (
              <button
                type="button"
                key={index}
                onClick={() => {
                  if (button.type === 'text') { setNote(''); onPress(button.text); }
                  else if (button.type === 'webApp' && button.value) { setNote(''); openMiniApp('', { source: 'button', url: button.value }); }
                  else setNote('Эта кнопка просит телефон, место или опрос: её можно нажать только в Telegram.');
                }}
              >
                {button.text}
              </button>
            ))}
          </div>
        ))}
      </div>
      {note && <p className="bot-reply-note" role="status">{note}</p>}
    </div>
  );
}

/** Commands and the Open button of the bot this chat is with. */
export function BotBar({ chatID, info, onInsert }: { chatID: string; info: BotInfo; onInsert: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [open]);

  const hasApp = info.hasMainWebApp || Boolean(info.menuButton);
  return (
    <div className="bot-bar" ref={ref}>
      {hasApp && (
        <button
          type="button"
          className="bot-open"
          onClick={() => openMiniApp(chatID, { source: info.hasMainWebApp ? 'main' : 'menu' })}
          title={`Открыть мини-приложение ${info.name ?? ''}`.trim()}
        >
          <LayoutGrid size={14} />{info.menuButton?.text && info.menuButton.text.length < 14 ? info.menuButton.text : 'Открыть'}
        </button>
      )}
      {info.commands.length > 0 && (
        <button type="button" className="bot-commands-button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)} title="Команды бота">
          <Slash size={14} />Команды
        </button>
      )}
      {open && (
        <div className="bot-commands" role="menu">
          {info.commands.map((item) => (
            <button type="button" role="menuitem" key={item.command} onClick={() => { onInsert(`/${item.command}`); setOpen(false); }}>
              <b>/{item.command}</b><span>{item.description}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Hosts known to forbid framing: no point loading them into the frame at all. */
function frameRefused(url: string): boolean {
  try { return new URL(url).hostname.toLowerCase() === 'webappinternal.telegram.org'; } catch { return false; }
}

// ---- Mini App host -------------------------------------------------------------

type BridgeButton = { visible: boolean; active: boolean; text: string; color?: string; textColor?: string; progress: boolean };
const hiddenButton: BridgeButton = { visible: false, active: true, text: '', progress: false };

function themeParams(dark: boolean): Record<string, string> {
  return dark
    ? {
      bg_color: '#212121', text_color: '#ffffff', hint_color: '#aaaaaa', link_color: '#8774e1', button_color: '#8774e1', button_text_color: '#ffffff',
      secondary_bg_color: '#181818', header_bg_color: '#2c2c2c', bottom_bar_bg_color: '#2c2c2c', accent_text_color: '#8774e1',
      section_bg_color: '#2c2c2c', section_header_text_color: '#8d8d8d', section_separator_color: '#3a3a3a', subtitle_text_color: '#aaaaaa', destructive_text_color: '#ff595a',
    }
    : {
      bg_color: '#ffffff', text_color: '#000000', hint_color: '#707579', link_color: '#2481cc', button_color: '#2481cc', button_text_color: '#ffffff',
      secondary_bg_color: '#f1f1f1', header_bg_color: '#ffffff', bottom_bar_bg_color: '#ffffff', accent_text_color: '#2481cc',
      section_bg_color: '#ffffff', section_header_text_color: '#707579', section_separator_color: '#e5e5e5', subtitle_text_color: '#707579', destructive_text_color: '#e53935',
    };
}

type Popup = { title?: string; message: string; buttons: { id: string; type: string; text?: string }[] };

/** Runs Mini Apps: a sandboxed frame plus the part of Telegram's WebApp bridge a desktop host provides. */
export function MiniAppHost({ activeChatID }: { activeChatID?: string }) {
  const [launch, setLaunch] = useState<WebAppLaunch | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [main, setMain] = useState<BridgeButton>(hiddenButton);
  const [secondary, setSecondary] = useState<BridgeButton>(hiddenButton);
  const [back, setBack] = useState(false);
  const [background, setBackground] = useState<string | undefined>();
  const [popup, setPopup] = useState<Popup | null>(null);
  const [blocked, setBlocked] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const launchRef = useRef<WebAppLaunch | null>(null);
  launchRef.current = launch;

  const post = useCallback((eventType: string, eventData?: unknown) => {
    const target = frame.current?.contentWindow;
    const current = launchRef.current;
    if (!target || !current) return;
    let origin = '*';
    try { origin = new URL(current.url).origin; } catch { /* keep wildcard */ }
    target.postMessage(JSON.stringify({ eventType, eventData }), origin);
  }, []);

  const close = useCallback(() => {
    const current = launchRef.current;
    setLaunch(null); setReady(false); setMain(hiddenButton); setSecondary(hiddenButton); setBack(false); setBackground(undefined); setPopup(null); setBlocked(false); setError('');
    if (current && current.launchID !== '0') void api.closeWebApp(current.launchID).catch(() => undefined);
  }, []);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ chatID: string; input: Omit<WebAppInput, 'theme'> }>).detail;
      const chatID = detail.chatID || activeChatID;
      if (!chatID) return;
      setLoading(true); setError(''); setLaunch(null);
      void api.openWebApp(chatID, { ...detail.input, theme: currentTheme() })
        .then((result) => { setBlocked(frameRefused(result.url)); setLaunch(result); })
        .catch((reason) => setError(reason instanceof Error ? reason.message : 'Не удалось открыть мини-приложение.'))
        .finally(() => setLoading(false));
    };
    window.addEventListener(MINIAPP_EVENT, onOpen);
    return () => window.removeEventListener(MINIAPP_EVENT, onOpen);
  }, [activeChatID]);

  useEffect(() => {
    if (!launch) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || typeof event.data !== 'string') return;
      let data: { eventType?: string; eventData?: Record<string, unknown> };
      try { data = JSON.parse(event.data); } catch { return; }
      const type = data.eventType ?? '';
      const payload = (data.eventData ?? {}) as Record<string, unknown>;
      const dark = currentTheme() === 'dark';
      const button = (current: BridgeButton): BridgeButton => ({
        visible: Boolean(payload.is_visible), active: payload.is_active !== false, text: String(payload.text ?? current.text),
        color: typeof payload.color === 'string' ? payload.color : undefined,
        textColor: typeof payload.text_color === 'string' ? payload.text_color : undefined,
        progress: Boolean(payload.is_progress_visible),
      });
      switch (type) {
        case 'iframe_ready': setReady(true); post('theme_changed', { theme_params: themeParams(dark) }); break;
        case 'web_app_ready': setReady(true); break;
        case 'web_app_request_theme': post('theme_changed', { theme_params: themeParams(dark) }); break;
        case 'web_app_request_viewport':
        case 'web_app_expand': {
          const height = frame.current?.clientHeight ?? window.innerHeight;
          post('viewport_changed', { height, width: frame.current?.clientWidth, is_expanded: true, is_state_stable: true });
          break;
        }
        case 'web_app_request_safe_area': post('safe_area_changed', { left: 0, top: 0, right: 0, bottom: 0 }); break;
        case 'web_app_request_content_safe_area': post('content_safe_area_changed', { left: 0, top: 0, right: 0, bottom: 0 }); break;
        case 'web_app_setup_main_button': setMain((current) => button(current)); break;
        case 'web_app_setup_secondary_button': setSecondary((current) => button(current)); break;
        case 'web_app_setup_back_button': setBack(Boolean(payload.is_visible)); break;
        case 'web_app_set_background_color':
        case 'web_app_set_header_color':
          if (typeof payload.color === 'string') setBackground(payload.color);
          break;
        case 'web_app_open_link': {
          const href = typeof payload.url === 'string' ? safeHTTPS(payload.url) : undefined;
          if (href) window.open(href, '_blank', 'noopener,noreferrer');
          break;
        }
        case 'web_app_open_tg_link':
          if (typeof payload.path_full === 'string') window.open(`https://t.me${payload.path_full.startsWith('/') ? '' : '/'}${payload.path_full}`, '_blank', 'noopener,noreferrer');
          break;
        case 'web_app_open_popup': setPopup({ title: payload.title as string | undefined, message: String(payload.message ?? ''), buttons: (payload.buttons as Popup['buttons']) ?? [{ id: '', type: 'close' }] }); break;
        case 'web_app_request_write_access': post('write_access_requested', { status: 'cancelled' }); break;
        case 'web_app_request_phone': post('phone_requested', { status: 'cancelled' }); break;
        case 'web_app_read_text_from_clipboard': post('clipboard_text_received', { req_id: payload.req_id, data: null }); break;
        case 'web_app_invoke_custom_method': post('custom_method_invoked', { req_id: payload.req_id, error: 'METHOD_INVALID' }); break;
        case 'web_app_request_fullscreen': post('fullscreen_failed', { error: 'UNSUPPORTED' }); break;
        case 'web_app_close': close(); break;
        default: break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [launch, post, close]);

  useEffect(() => {
    if (!launch) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !popup) close(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [launch, popup, close]);

  // Telegram's own apps refuse to be framed outside web.telegram.org and never say so:
  // a page that has not greeted the bridge in a few seconds is treated as refused.
  useEffect(() => {
    if (!launch || blocked || ready) return;
    const timer = window.setTimeout(() => setBlocked(true), 8000);
    return () => window.clearTimeout(timer);
  }, [launch, blocked, ready]);

  if (!launch && !loading && !error) return null;

  return createPortal(
    <div className="miniapp-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && launch) close(); }}>
      <section className={`miniapp ${launch?.mode === 'compact' ? 'compact' : ''}`} role="dialog" aria-modal="true" aria-label={launch?.title ?? 'Мини-приложение'} style={background ? { background } : undefined}>
        <header>
          {back ? <button type="button" className="miniapp-icon" onClick={() => post('back_button_pressed')} aria-label="Назад"><ArrowLeft size={16} /></button> : <span className="miniapp-icon-spacer" />}
          <strong>{launch?.title ?? 'Мини-приложение'}</strong>
          <button type="button" className="miniapp-icon" onClick={() => { if (launch) close(); else { setError(''); setLoading(false); } }} aria-label="Закрыть"><X size={16} /></button>
        </header>

        {error && <div className="miniapp-state error" role="alert"><b>Не получилось открыть</b><p>{error}</p><button type="button" onClick={() => setError('')}>Закрыть</button></div>}
        {(loading || (launch && !ready && !blocked)) && !error && <div className="miniapp-state"><LoaderCircle size={20} className="bot-spin" /><p>Открываю мини-приложение…</p></div>}

        {launch && blocked && (
          <div className="miniapp-state" role="status">
            <b>Это приложение нельзя встроить</b>
            <p>Telegram разрешает показывать его только внутри собственных приложений. Откройте его в отдельной вкладке или работайте с ботом командами в чате.</p>
            <button type="button" className="primary" onClick={() => window.open(launch.url, '_blank', 'noopener,noreferrer')}>Открыть во вкладке</button>
          </div>
        )}

        {launch && !blocked && (
          <iframe
            ref={frame}
            className={ready ? 'ready' : ''}
            src={launch.url}
            title={launch.title}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
            referrerPolicy="no-referrer"
            allow="clipboard-write"
          />
        )}

        {(main.visible || secondary.visible) && (
          <footer>
            {secondary.visible && (
              <button type="button" className="miniapp-secondary" style={{ background: secondary.color, color: secondary.textColor }} disabled={!secondary.active} onClick={() => post('secondary_button_pressed')}>
                {secondary.progress ? <LoaderCircle size={14} className="bot-spin" /> : secondary.text}
              </button>
            )}
            {main.visible && (
              <button type="button" className="miniapp-main" style={{ background: main.color, color: main.textColor }} disabled={!main.active} onClick={() => post('main_button_pressed')}>
                {main.progress ? <LoaderCircle size={14} className="bot-spin" /> : main.text}
              </button>
            )}
          </footer>
        )}

        {popup && (
          <div className="miniapp-popup" role="alertdialog">
            <div>
              {popup.title && <b>{popup.title}</b>}
              <p>{popup.message}</p>
              <div className="miniapp-popup-buttons">
                {popup.buttons.map((item, index) => (
                  <button type="button" key={`${item.id}${index}`} className={item.type === 'destructive' ? 'danger' : ''} onClick={() => { post('popup_closed', item.id ? { button_id: item.id } : {}); setPopup(null); }}>
                    {item.text ?? (item.type === 'cancel' ? 'Отмена' : item.type === 'ok' ? 'OK' : 'Закрыть')}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>,
    document.body,
  );
}
