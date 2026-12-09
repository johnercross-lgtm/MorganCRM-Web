'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle, LoaderCircle, LogIn, ShieldCheck } from 'lucide-react';

import { aiproject, AiProjectError, CONNECTION_LABEL, formatAge, type ApStatus } from '@/lib/aiproject';

/** Loads once and on demand; keeps the previous data while a reload runs, so the screen never blinks empty. */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[], { every }: { every?: number } = {}) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<AiProjectError | Error | null>(null);
  const [loading, setLoading] = useState(true);
  const loader = useRef(load);
  loader.current = load;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = useCallback(async () => {
    setLoading(true);
    try {
      const next = await loader.current();
      if (alive.current) { setData(next); setError(null); }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e : new Error('Ошибка'));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void run(); }, deps);
  useEffect(() => { if (!every) return; const t = setInterval(() => void run(), every); return () => clearInterval(t); }, [every, run]);
  return { data, error, loading, reload: run };
}

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'bad' | 'warn' }) {
  return <div className={`ap-notice ${tone}`}><AlertTriangle size={14} /><div>{children}</div></div>;
}

export function Empty({ children, busy = false }: { children: ReactNode; busy?: boolean }) {
  return <div className="ap-empty">{busy && <LoaderCircle className="ap-spin" size={16} />}<div>{children}</div></div>;
}

/** The connection light: what state the link to AI Project is in and how old the data is. */
export function ConnectionPill({ status, ageSec, stale }: { status: ApStatus | undefined; ageSec?: number | null; stale?: boolean }) {
  if (!status) return <span className="ap-pill none"><i />Проверяю…</span>;
  const tone = status.connection === 'connected' || status.connection === 'idle' ? (stale ? 'warn' : 'ok') : status.connection === 'offline' ? 'warn' : 'bad';
  const age = ageSec ?? status.ageSec;
  return (
    <span className={`ap-pill ${tone}`} title={status.lastError ?? (status.email ? `Аккаунт: ${status.email}` : '')}>
      <i />{CONNECTION_LABEL[status.connection]}{status.connection === 'connected' || status.connection === 'offline' ? ` · ${stale ? 'старые данные, ' : ''}${formatAge(age)}` : ''}
    </span>
  );
}

/**
 * First-run and recovery screen. Two steps, both explicit: the owner of AI Project has agreed to this connection, then the
 * user signs in. The password goes to the local service for one request and is not kept; only a refresh token is saved,
 * in the macOS Keychain.
 */
export function ConnectPanel({ status, onChanged }: { status: ApStatus; onChanged: () => void }) {
  const [email, setEmail] = useState(status.email ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); setPassword(''); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : 'Ошибка'); setPassword(''); } finally { setBusy(false); }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); void act(() => aiproject.login(email, password)); };

  return (
    <div className="ap-connect">
      <div className="ap-connect-card">
        <div className="ap-connect-icon"><ShieldCheck size={22} /></div>
        <h2>Подключение AI Project</h2>
        <p className="ap-muted">Раздел только читает данные: проекты, задачи, встречи и историю. Ничего не создаёт и не меняет в AI Project.</p>
        <ol className="ap-steps">
          <li className={status.consent ? 'done' : 'now'}>
            <b>1. Согласование</b>
            <span>Доступ идёт через внутренние запросы веб-приложения, официального API у AI Project нет. Подтвердите, что владелец системы с этим согласен.</span>
            <label className="ap-check">
              <input type="checkbox" checked={status.consent} disabled={busy} onChange={(e) => void act(() => aiproject.consent(e.target.checked))} />
              Владелец AI Project согласовал такое подключение
            </label>
          </li>
          <li className={!status.consent ? 'wait' : 'now'}>
            <b>2. Вход</b>
            <span>Отдельная сессия для CRM, не связанная с браузером. Пароль не сохраняется; в связке ключей macOS хранится только токен обновления.</span>
            <form onSubmit={submit} className="ap-login">
              <input type="email" autoComplete="username" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!status.consent || busy} />
              <input type="password" autoComplete="current-password" placeholder="Пароль" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!status.consent || busy} />
              <button type="submit" className="ap-btn primary" disabled={!status.consent || busy || !email || !password}>{busy ? <LoaderCircle className="ap-spin" size={14} /> : <LogIn size={14} />} Войти</button>
            </form>
          </li>
        </ol>
        {status.connection === 'needs-login' && status.lastError && <Notice tone="warn">{status.lastError}</Notice>}
        {error && <Notice tone="bad">{error}</Notice>}
      </div>
    </div>
  );
}
