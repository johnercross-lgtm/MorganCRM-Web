'use client';

import { useState } from 'react';
import { Briefcase, CalendarDays, CheckCircle2, CloudUpload, KeyRound, RefreshCw, Settings2, ShieldCheck } from 'lucide-react';

import { ProjectAccessImport } from './ProjectAccessImport';
import { ConnectedAccounts } from './ConnectedAccounts';
import { BusinessSettings } from './BusinessSettings';
import type { Authorization, CalendarSnapshot } from '@/lib/types';

type Props = {
  authorization: Authorization;
  calendar?: CalendarSnapshot;
  onConnectCalendar: () => void;
  onReloadCalendar: () => void;
};

/** Workspace integrations and access import live in one settings area. */
export function WorkspaceSettings({ authorization, calendar, onConnectCalendar, onReloadCalendar }: Props) {
  const [activeTab, setActiveTab] = useState<'import' | 'connections' | 'business'>('import');
  return <main className={`workspace-settings ${activeTab === 'import' ? 'workspace-settings-import' : 'workspace-settings-connections'}`} aria-label="Настройки рабочего пространства">
    <header className="settings-header"><span className="settings-kicker">MORGAN CRM · РАБОЧЕЕ ПРОСТРАНСТВО</span><h1>{activeTab === 'import' ? 'Импорт доступов' : activeTab === 'business' ? 'Telegram Business' : 'Подключения'}</h1><p>{activeTab === 'import' ? 'Сопоставьте доступы с проектами и диалогами перед сохранением.' : activeTab === 'business' ? 'Быстрые ответы, автоответчик, приветствие и часы работы. Нужен Telegram Premium.' : 'Подключения и локальная безопасность рабочего пространства.'}</p></header>

    <div className="workspace-settings-tabs" role="tablist" aria-label="Разделы настроек">
      <button type="button" role="tab" aria-selected={activeTab === 'import'} className={activeTab === 'import' ? 'is-active' : ''} onClick={() => setActiveTab('import')}><CloudUpload size={15} />Импорт доступов</button>
      <button type="button" role="tab" aria-selected={activeTab === 'connections'} className={activeTab === 'connections' ? 'is-active' : ''} onClick={() => setActiveTab('connections')}><Settings2 size={15} />Подключения</button>
      <button type="button" role="tab" aria-selected={activeTab === 'business'} className={activeTab === 'business' ? 'is-active' : ''} onClick={() => setActiveTab('business')}><Briefcase size={15} />Business</button>
    </div>

    <div role="tabpanel" aria-label="Импорт доступов" hidden={activeTab !== 'import'}><ProjectAccessImport /></div>
    {activeTab === 'business' && <div role="tabpanel" aria-label="Telegram Business"><BusinessSettings /></div>}
    <div role="tabpanel" aria-label="Подключения" hidden={activeTab !== 'connections'}>
      <section className="settings-card">
        <div className="settings-card-heading"><CalendarDays size={18} /><div><h2>Календарь macOS</h2><p>План дня в «Фокусе» берётся из Календаря этого Mac: iCloud, Google и другие аккаунты, добавленные в систему. Ключи и облачные квоты не нужны.</p></div></div>
        <div className="integration-status"><span className={calendar?.connected ? 'connected' : 'pending'}>{calendar?.connected ? <CheckCircle2 size={15} /> : <CalendarDays size={15} />}{calendar?.connected ? 'Календарь подключён' : 'Нужен доступ к Календарю'}</span>{calendar?.connected ? <button type="button" className="settings-secondary" onClick={onReloadCalendar}><RefreshCw size={14} />Обновить</button> : <button type="button" className="settings-primary" onClick={onConnectCalendar}>Разрешить доступ</button>}</div>
        {calendar?.error && <p className="settings-error" role="status">{calendar.error}</p>}
      </section>

      <ConnectedAccounts />

      <section className="settings-card settings-access-card"><div className="settings-card-heading"><ShieldCheck size={18} /><div><h2>Доступы</h2><p>Статус подключений к данным CRM.</p></div></div><div className="access-row"><span>Telegram</span><b className={authorization.state === 'ready' ? 'access-ready' : ''}>{authorization.state === 'ready' ? authorization.accountName ?? 'Подключён' : 'Не подключён'}</b></div><div className="access-row"><span>Telegram Premium</span><b className={authorization.isPremium ? 'access-ready' : ''}>{authorization.isPremium ? 'Активен' : 'Нет'}</b></div><div className="access-row"><span>Расшифровка голосовых</span><b className={authorization.isPremium ? 'access-ready' : ''} title="Использует встроенную расшифровку Telegram">{authorization.isPremium ? 'Доступна' : 'Только с Telegram Premium'}</b></div><div className="access-row"><span>CRM</span><b className="access-ready">Локальная база данных</b></div><div className="access-row"><span>Календарь macOS</span><b className={calendar?.connected ? 'access-ready' : ''}>{calendar?.connected ? 'Подключён' : 'Нет доступа'}</b></div></section>
      <section className="settings-card settings-security-card"><KeyRound size={18} /><div><h2>Данные и безопасность</h2><p>Доступы проектов хранятся локально: логины в базе MorganCRM, пароли — в Keychain этого Mac. Пароли не передаются в списках проектов.</p></div></section>
    </div>
  </main>;
}
