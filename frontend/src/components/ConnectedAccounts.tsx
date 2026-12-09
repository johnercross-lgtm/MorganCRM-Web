'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, FolderKanban, LoaderCircle, LogOut, MessageCircleMore, RefreshCw } from 'lucide-react';

import { aiproject, type ApStatus } from '@/lib/aiproject';
import type { WhatsAppStatus } from '@/lib/whatsapp';
import { openAiProject } from './AiProjectChatPanel';

/** The workspace listens for this to open the WhatsApp section. */
export const OPEN_WHATSAPP_EVENT = 'morgancrm:open-whatsapp';
export const openWhatsApp = () => window.dispatchEvent(new CustomEvent(OPEN_WHATSAPP_EVENT));

async function whatsapp<T>(path: string, method = 'GET'): Promise<T> {
  const response = await fetch(`/api/whatsapp${path}`, { method, cache: 'no-store' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: string }).error ?? `Ошибка ${response.status}`);
  return body as T;
}

/**
 * WhatsApp and AI Project accounts in Settings → Connections: who is signed in, and a way to move to another account.
 * Switching signs the current account out first; the next account is then entered in the section itself (QR code or login).
 */
export function ConnectedAccounts() {
  const [wa, setWa] = useState<WhatsAppStatus | null | undefined>();
  const [ap, setAp] = useState<ApStatus | null | undefined>();
  const [busy, setBusy] = useState<'wa' | 'ap' | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    void whatsapp<WhatsAppStatus>('/status').then(setWa).catch(() => setWa(null));
    void aiproject.status().then(setAp).catch(() => setAp(null));
  }, []);
  useEffect(() => { load(); }, [load]);

  const switchWhatsApp = async () => {
    if (!window.confirm('Отключить этот WhatsApp от Morgan CRM и подключить другой? Уже сохранённые здесь сообщения останутся; для нового подключения понадобится QR-код.')) return;
    setBusy('wa'); setError('');
    try { await whatsapp('/logout', 'POST'); await whatsapp('/connect', 'POST').catch(() => undefined); openWhatsApp(); } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось отключить WhatsApp.'); } finally { setBusy(null); load(); }
  };
  const switchAiProject = async () => {
    if (!window.confirm('Выйти из этого аккаунта AI Project и войти под другим? Сохранённый вход будет удалён из Связки ключей.')) return;
    setBusy('ap'); setError('');
    try { await aiproject.logout(); openAiProject(); } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось выйти из AI Project.'); } finally { setBusy(null); load(); }
  };

  const waOn = wa?.phase === 'open';
  const apOn = ap && ap.consent && ap.connection !== 'needs-login' && ap.connection !== 'needs-consent';
  return (
    <>
      <section className="settings-card">
        <div className="settings-card-heading"><MessageCircleMore size={18} /><div><h2>WhatsApp</h2><p>Номер, с которого Morgan CRM читает и отправляет сообщения WhatsApp.</p></div></div>
        <div className="integration-status">
          {wa === undefined ? <span className="pending"><LoaderCircle size={15} className="spin" /> Проверяю…</span>
            : wa === null ? <span className="pending">Сервис WhatsApp не запущен</span>
            : waOn ? <span className="connected"><CheckCircle2 size={15} /> Подключён{wa.me?.name ? ` · ${wa.me.name}` : ''}{wa.me?.id ? ` · +${wa.me.id.split(/[:@]/)[0]}` : ''}</span>
            : <span className="pending">{wa.phase === 'qr' ? 'Ждёт сканирования QR-кода' : wa.phase === 'connecting' ? 'Подключается…' : 'Не подключён'}</span>}
          <button type="button" onClick={openWhatsApp}>Открыть раздел</button>
          {wa && <button type="button" onClick={() => void switchWhatsApp()} disabled={busy !== null}>{busy === 'wa' ? <LoaderCircle size={14} className="spin" /> : <LogOut size={14} />} {waOn ? 'Сменить аккаунт' : 'Подключить другой'}</button>}
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-heading"><FolderKanban size={18} /><div><h2>AI Project</h2><p>Аккаунт корпоративной системы проектов и задач. Вход хранится в Связке ключей этого Mac.</p></div></div>
        <div className="integration-status">
          {ap === undefined ? <span className="pending"><LoaderCircle size={15} className="spin" /> Проверяю…</span>
            : ap === null ? <span className="pending">Сервис AI Project не запущен</span>
            : apOn ? <span className="connected"><CheckCircle2 size={15} /> Подключён · {ap.user?.name || ap.email}{ap.user?.role ? ` (${ap.user.role})` : ''}{ap.email && ap.user?.name ? ` · ${ap.email}` : ''}</span>
            : <span className="pending">{ap.connection === 'needs-consent' ? 'Не подключён' : 'Нужен вход'}</span>}
          <button type="button" onClick={() => openAiProject()}>Открыть раздел</button>
          {ap && <button type="button" onClick={() => void switchAiProject()} disabled={busy !== null}>{busy === 'ap' ? <LoaderCircle size={14} className="spin" /> : <LogOut size={14} />} {apOn ? 'Сменить аккаунт' : 'Войти'}</button>}
          <button type="button" onClick={load} title="Обновить статус"><RefreshCw size={14} /></button>
        </div>
        {error && <p className="settings-error" role="status">{error}</p>}
      </section>
    </>
  );
}
