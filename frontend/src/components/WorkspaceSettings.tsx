'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, CheckCircle2, KeyRound, RefreshCw, ShieldCheck } from 'lucide-react';
import type { Authorization, GoogleCalendarSettings, GoogleCalendarSnapshot } from '@/lib/types';

const DEFAULT_REDIRECT = 'http://127.0.0.1:8081/api/calendar/google/callback';

type Props = { authorization: Authorization; calendar?: GoogleCalendarSnapshot; onSaveCalendar: (settings: GoogleCalendarSettings) => Promise<void>; onConnectCalendar: () => void; onReloadCalendar: () => void; };

/** Workspace-wide connections live here; CRM fields remain inside each chat. */
export function WorkspaceSettings({ authorization, calendar, onSaveCalendar, onConnectCalendar, onReloadCalendar }: Props) {
  const [clientID, setClientID] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [redirectURI, setRedirectURI] = useState(DEFAULT_REDIRECT);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { if (calendar?.configured) setMessage(''); }, [calendar?.configured]);
  const saveCalendar = async () => {
    if (!clientID.trim() || !clientSecret.trim() || saving) return;
    setSaving(true);
    try { await onSaveCalendar({ clientID, clientSecret, redirectURI }); setClientSecret(''); setMessage('Настройки сохранены в Keychain. Теперь авторизуйтесь в Google.'); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Не удалось сохранить настройки календаря.'); }
    finally { setSaving(false); }
  };
  return <main className="workspace-settings" aria-label="Настройки рабочего пространства">
    <header className="settings-header"><span className="settings-kicker">MORGAN CRM</span><h1>Настройки</h1><p>Подключения и доступы рабочего пространства.</p></header>
    <section className="settings-card">
      <div className="settings-card-heading"><CalendarDays size={18} /><div><h2>Google Calendar</h2><p>План дня в «Фокусе» синхронизируется только после вашего разрешения.</p></div></div>
      {calendar?.configured ? <div className="integration-status"><span className={calendar.connected ? 'connected' : 'pending'}>{calendar.connected ? <CheckCircle2 size={15} /> : <CalendarDays size={15} />}{calendar.connected ? 'Календарь подключён' : 'Календарь ожидает авторизацию'}</span>{calendar.connected ? <><button type="button" className="settings-secondary" onClick={onReloadCalendar}><RefreshCw size={14} />Обновить</button><button type="button" className="settings-secondary" onClick={onConnectCalendar}>Переподключить Google</button></> : <button type="button" className="settings-primary" onClick={onConnectCalendar}>Авторизоваться в Google</button>}</div> : <div className="calendar-setup-form"><p className="settings-hint">Вставьте OAuth Client ID и Client Secret из Google Cloud. Секрет сохранится только в Keychain этого Mac.</p><label>Client ID<input value={clientID} onChange={(event) => setClientID(event.target.value)} placeholder="…apps.googleusercontent.com" autoComplete="off" /></label><label>Client Secret<input value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} type="password" placeholder="GOCSPX-…" autoComplete="new-password" /></label><label>Адрес возврата Google<input value={redirectURI} onChange={(event) => setRedirectURI(event.target.value)} autoComplete="off" /></label><button type="button" className="settings-primary" onClick={() => void saveCalendar()} disabled={!clientID.trim() || !clientSecret.trim() || saving}>{saving ? 'Сохраняю…' : 'Сохранить и продолжить'}</button></div>}
      {calendar?.error && <p className="settings-error" role="status">{calendar.error}</p>}{message && <p className={message.startsWith('Настройки') ? 'settings-success' : 'settings-error'} role="status">{message}</p>}
    </section>
    <section className="settings-card settings-access-card"><div className="settings-card-heading"><ShieldCheck size={18} /><div><h2>Доступы</h2><p>Статус подключений к данным CRM.</p></div></div><div className="access-row"><span>Telegram</span><b className={authorization.state === 'ready' ? 'access-ready' : ''}>{authorization.state === 'ready' ? authorization.accountName ?? 'Подключён' : 'Не подключён'}</b></div><div className="access-row"><span>CRM</span><b className="access-ready">Локальная база данных</b></div><div className="access-row"><span>Google Calendar</span><b className={calendar?.connected ? 'access-ready' : ''}>{calendar?.connected ? 'Подключён' : 'Нет доступа'}</b></div></section>
    <section className="settings-card settings-security-card"><KeyRound size={18} /><div><h2>Данные и безопасность</h2><p>Доступ к Telegram и Google хранится локально. Карточки, статусы, папки, метки и заметки остаются в базе MorganCRM.</p></div></section>
  </main>;
}
