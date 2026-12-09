'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, FolderKanban, LoaderCircle, MessageCircleMore, Plus, RefreshCw, Trash2 } from 'lucide-react';

import { aiproject, type ApStatus } from '@/lib/aiproject';
import type { WhatsAppStatus } from '@/lib/whatsapp';
import { openAiProject } from './AiProjectChatPanel';

/** The workspace listens for this to open the WhatsApp section. */
export const OPEN_WHATSAPP_EVENT = 'morgancrm:open-whatsapp';
export const openWhatsApp = () => window.dispatchEvent(new CustomEvent(OPEN_WHATSAPP_EVENT));

type WaAccount = { id: string; name: string; phone: string; active: boolean; linked: boolean };
type WaAccounts = { accounts: WaAccount[]; status?: WhatsAppStatus };

async function whatsapp<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/whatsapp${path}`, { method, cache: 'no-store', headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error ?? `Ошибка ${response.status}`);
  return data as T;
}

const waTitle = (a: WaAccount) => a.name || (a.phone ? `+${a.phone}` : a.linked ? 'WhatsApp' : 'Новый аккаунт');

/**
 * WhatsApp and AI Project accounts in Settings → Connections. Every account that was signed in stays saved on this Mac, and
 * one click makes it the active one. Adding signs a new one in without signing the others out.
 */
export function ConnectedAccounts() {
  const [wa, setWa] = useState<WaAccounts | null | undefined>();
  const [waStatus, setWaStatus] = useState<WhatsAppStatus | null | undefined>();
  const [ap, setAp] = useState<ApStatus | null | undefined>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const load = useCallback(() => {
    void whatsapp<WaAccounts>('/accounts').then(setWa).catch(() => setWa(null));
    void whatsapp<WhatsAppStatus>('/status').then(setWaStatus).catch(() => setWaStatus(null));
    void aiproject.status().then(setAp).catch(() => setAp(null));
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError('');
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось выполнить действие.'); } finally { setBusy(''); load(); }
  };

  const waOn = waStatus?.phase === 'open';
  const apOn = Boolean(ap && ap.consent && ap.connection !== 'needs-login' && ap.connection !== 'needs-consent');
  const apAccounts = ap?.accounts ?? [];

  return (
    <>
      <section className="settings-card">
        <div className="settings-card-heading"><MessageCircleMore size={18} /><div><h2>WhatsApp</h2><p>Номера WhatsApp, подключённые к Morgan CRM. У каждого номера свои чаты; переключение не отключает остальные.</p></div></div>
        {wa === undefined ? <div className="integration-status"><span className="pending"><LoaderCircle size={15} className="spin" /> Проверяю…</span></div>
          : wa === null ? <div className="integration-status"><span className="pending">Сервис WhatsApp не запущен: перезапустите Morgan CRM</span></div>
          : (
            <ul className="acct-list">
              {wa.accounts.map((a) => (
                <li key={a.id} className={a.active ? 'active' : ''}>
                  <span className="acct-dot" aria-hidden="true" />
                  <span className="acct-main"><b>{waTitle(a)}</b><small>{a.phone ? `+${a.phone}` : ''}{a.active ? (waOn ? ' · подключён' : waStatus?.phase === 'qr' ? ' · ждёт QR-код' : waStatus?.phase === 'connecting' ? ' · подключается…' : ' · не подключён') : a.linked ? ' · сохранён' : ' · не привязан'}</small></span>
                  {a.active ? <button type="button" onClick={openWhatsApp}>Открыть</button>
                    : <button type="button" className="primary" disabled={busy !== ''} onClick={() => void run(`wa-${a.id}`, async () => { await whatsapp('/accounts/switch', 'POST', { id: a.id }); })}>{busy === `wa-${a.id}` ? <LoaderCircle size={13} className="spin" /> : null} Переключиться</button>}
                  <button type="button" className="icon" disabled={busy !== ''} title="Убрать аккаунт (его данные сохранятся в папке removed)" aria-label={`Убрать аккаунт ${waTitle(a)}`}
                    onClick={() => { if (window.confirm(`Убрать «${waTitle(a)}» из Morgan CRM? Устройство будет отвязано, а сохранённые сообщения останутся в папке removed.`)) void run(`wa-rm-${a.id}`, async () => { await whatsapp('/accounts/remove', 'POST', { id: a.id }); }); }}><Trash2 size={13} /></button>
                </li>
              ))}
              {wa.accounts.length === 0 && <li className="acct-empty">Номеров пока нет.</li>}
            </ul>
          )}
        {wa && <div className="integration-status"><span /><button type="button" disabled={busy !== ''} onClick={() => void run('wa-add', async () => { await whatsapp('/accounts/add', 'POST'); openWhatsApp(); })}>{busy === 'wa-add' ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />} Добавить номер</button></div>}
      </section>

      <section className="settings-card">
        <div className="settings-card-heading"><FolderKanban size={18} /><div><h2>AI Project</h2><p>Аккаунты корпоративной системы проектов и задач. Вход хранится в Связке ключей этого Mac; пароль не сохраняется.</p></div></div>
        {ap === undefined ? <div className="integration-status"><span className="pending"><LoaderCircle size={15} className="spin" /> Проверяю…</span></div>
          : ap === null ? <div className="integration-status"><span className="pending">Сервис AI Project не запущен: перезапустите Morgan CRM</span></div>
          : (
            <ul className="acct-list">
              {apAccounts.map((a) => (
                <li key={a.email} className={a.active ? 'active' : ''}>
                  <span className="acct-dot" aria-hidden="true" />
                  <span className="acct-main"><b>{a.name || a.email}</b><small>{a.name ? `${a.email} · ` : ''}{a.active ? (apOn ? <><CheckCircle2 size={11} /> подключён</> : 'нужен вход') : 'сохранён'}</small></span>
                  {a.active ? <button type="button" onClick={() => openAiProject()}>Открыть</button>
                    : <button type="button" className="primary" disabled={busy !== '' || !ap.consent} onClick={() => void run(`ap-${a.email}`, async () => { await aiproject.switchAccount(a.email); })}>{busy === `ap-${a.email}` ? <LoaderCircle size={13} className="spin" /> : null} Переключиться</button>}
                  <button type="button" className="icon" disabled={busy !== ''} title="Выйти и забыть этот аккаунт" aria-label={`Забыть аккаунт ${a.email}`}
                    onClick={() => { if (window.confirm(`Забыть аккаунт ${a.email}? Сохранённый вход будет удалён из Связки ключей.`)) void run(`ap-rm-${a.email}`, async () => { await aiproject.logout(a.active ? undefined : a.email); }); }}><Trash2 size={13} /></button>
                </li>
              ))}
              {apAccounts.length === 0 && <li className="acct-empty">{ap.consent ? 'Вы не вошли ни в один аккаунт.' : 'AI Project не подключён: откройте раздел и подтвердите согласие владельца.'}</li>}
            </ul>
          )}
        {ap && ap.consent && !adding && <div className="integration-status"><span /><button type="button" disabled={busy !== ''} onClick={() => setAdding(true)}><Plus size={14} /> Добавить аккаунт</button><button type="button" onClick={load} title="Обновить статус"><RefreshCw size={14} /></button></div>}
        {ap && ap.consent && adding && (
          <form className="acct-form" onSubmit={(e) => { e.preventDefault(); void run('ap-add', async () => { await aiproject.login(email, password); setPassword(''); setEmail(''); setAdding(false); }); }}>
            <input type="email" autoComplete="off" placeholder="Email аккаунта AI Project" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email аккаунта AI Project" />
            <input type="password" autoComplete="off" placeholder="Пароль (не сохраняется)" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Пароль аккаунта AI Project" />
            <button type="submit" className="primary" disabled={busy !== '' || !email || !password}>{busy === 'ap-add' ? <LoaderCircle size={13} className="spin" /> : null} Войти и добавить</button>
            <button type="button" onClick={() => { setAdding(false); setPassword(''); }}>Отмена</button>
          </form>
        )}
        {error && <p className="settings-error" role="status">{error}</p>}
      </section>
    </>
  );
}
