'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, CheckCircle2, CloudUpload, KeyRound, RefreshCw, Settings2, ShieldCheck } from 'lucide-react';

import { ProjectAccessImport } from './ProjectAccessImport';
import type { Authorization, GoogleCalendarSettings, GoogleCalendarSnapshot } from '@/lib/types';

const DEFAULT_REDIRECT = 'http://127.0.0.1:8081/api/calendar/google/callback';

type Props = {
  authorization: Authorization;
  calendar?: GoogleCalendarSnapshot;
  onSaveCalendar: (settings: GoogleCalendarSettings) => Promise<void>;
  onConnectCalendar: () => void;
  onReloadCalendar: () => void;
};

/** Workspace integrations and access import live in one settings area. */
export function WorkspaceSettings({ authorization, calendar, onSaveCalendar, onConnectCalendar, onReloadCalendar }: Props) {
  const [activeTab, setActiveTab] = useState<'import' | 'connections'>('import');
  const [clientID, setClientID] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [redirectURI, setRedirectURI] = useState(DEFAULT_REDIRECT);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => { if (calendar?.configured) setMessage(''); }, [calendar?.configured]);

  const saveCalendar = async () => {
    if (!clientID.trim() || !clientSecret.trim() || saving) return;
    setSaving(true);
    try {
      await onSaveCalendar({ clientID, clientSecret, redirectURI });
      setClientSecret('');
      setMessage('Настройки сохранены в Keychain. Теперь авторизуйтесь в Google.');
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'Не удалось сохранить настройки календаря.');
    } finally {
      setSaving(false);
    }
  };

  return <main className={`workspace-settings ${activeTab === 'import' ? 'workspace-settings-import' : 'workspace-settings-connections'}`} aria-label="Настройки рабочего пространства">
    <header className="settings-header"><span className="settings-kicker">MORGAN CRM · РАБОЧЕЕ ПРОСТРАНСТВО</span><h1>{activeTab === 'import' ? 'Импорт доступов' : 'Подключения'}</h1><p>{activeTab === 'import' ? 'Сопоставьте доступы с проектами и диалогами перед сохранением.' : 'Подключения и локальная безопасность рабочего пространства.'}</p></header>

    <div className="workspace-settings-tabs" role="tablist" aria-label="Разделы настроек">
      <button type="button" role="tab" aria-selected={activeTab === 'import'} className={activeTab === 'import' ? 'is-active' : ''} onClick={() => setActiveTab('import')}><CloudUpload size={15} />Импорт доступов</button>
      <button type="button" role="tab" aria-selected={activeTab === 'connections'} className={activeTab === 'connections' ? 'is-active' : ''} onClick={() => setActiveTab('connections')}><Settings2 size={15} />Подключения</button>
    </div>

    <div role="tabpanel" aria-label="Импорт доступов" hidden={activeTab !== 'import'}><ProjectAccessImport /></div>
    <div role="tabpanel" aria-label="Подключения" hidden={activeTab !== 'connections'}>
      <section className="settings-card">
        <div className="settings-card-heading"><CalendarDays size={18} /><div><h2>Google Calendar</h2><p>План дня в «Фокусе» синхронизируется только после вашего разрешения.</p></div></div>
        {calendar?.configured ? <div className="integration-status"><span className={calendar.connected ? 'connected' : 'pending'}>{calendar.connected ? <CheckCircle2 size={15} /> : <CalendarDays size={15} />}{calendar.connected ? 'Календарь подключён' : 'Календарь ожидает авторизацию'}</span>{calendar.connected ? <><button type="button" className="settings-secondary" onClick={onReloadCalendar}><RefreshCw size={14} />Обновить</button><button type="button" className="settings-secondary" onClick={onConnectCalendar}>Переподключить Google</button></> : <button type="button" className="settings-primary" onClick={onConnectCalendar}>Авторизоваться в Google</button>}</div> : <div className="calendar-setup-form"><p className="settings-hint">Вставьте OAuth Client ID и Client Secret из Google Cloud. Секрет сохранится только в Keychain этого Mac.</p><label>Client ID<input value={clientID} onChange={(event) => setClientID(event.target.value)} placeholder="…apps.googleusercontent.com" autoComplete="off" /></label><label>Client Secret<input value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} type="password" placeholder="GOCSPX-…" autoComplete="new-password" /></label><label>Адрес возврата Google<input value={redirectURI} onChange={(event) => setRedirectURI(event.target.value)} autoComplete="off" /></label><button type="button" className="settings-primary" onClick={() => void saveCalendar()} disabled={!clientID.trim() || !clientSecret.trim() || saving}>{saving ? 'Сохраняю…' : 'Сохранить и продолжить'}</button></div>}
        {calendar?.error && <p className="settings-error" role="status">{calendar.error}</p>}{message && <p className={message.startsWith('Настройки') ? 'settings-success' : 'settings-error'} role="status">{message}</p>}
      </section>

      <section className="settings-card settings-access-card"><div className="settings-card-heading"><ShieldCheck size={18} /><div><h2>Доступы</h2><p>Статус подключений к данным CRM.</p></div></div><div className="access-row"><span>Telegram</span><b className={authorization.state === 'ready' ? 'access-ready' : ''}>{authorization.state === 'ready' ? authorization.accountName ?? 'Подключён' : 'Не подключён'}</b></div><div className="access-row"><span>CRM</span><b className="access-ready">Локальная база данных</b></div><div className="access-row"><span>Google Calendar</span><b className={calendar?.connected ? 'access-ready' : ''}>{calendar?.connected ? 'Подключён' : 'Нет доступа'}</b></div></section>
      <section className="settings-card settings-security-card"><KeyRound size={18} /><div><h2>Данные и безопасность</h2><p>Доступы проектов хранятся локально: логины в базе MorganCRM, пароли — в Keychain этого Mac. Пароли не передаются в списках проектов.</p></div></section>
    </div>
  </main>;
}
