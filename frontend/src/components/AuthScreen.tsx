'use client';

import { useState } from 'react';
import { ArrowRight, LockKeyhole, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import type { Authorization } from '@/lib/types';

type Props = { status: Authorization; onStatus: (status: Authorization) => void };

const loginStates = new Set([
  'waitingForPhoneNumber', 'waitingForCode', 'waitingForPassword',
  'waitingForEmailAddress', 'waitingForEmailCode', 'waitingForRegistration',
]);

export function AuthScreen({ status, onStatus }: Props) {
  const [apiID, setApiID] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [value, setValue] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');

  const handleCredentials = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setLocalError('');
    try {
      onStatus(await api.credentials(apiID, apiHash));
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Не удалось подключиться.');
    } finally {
      setBusy(false);
    }
  };

  const handleAuthorization = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setLocalError('');
    try {
      onStatus(await api.authorization(value, firstName, lastName));
      setValue('');
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Не удалось продолжить вход.');
    } finally {
      setBusy(false);
    }
  };

  const needsRegistration = status.state === 'waitingForRegistration';
  const needsCredentials = status.state === 'needsCredentials' || !status.credentialsConfigured;

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-brand-mark">M</div>
        <p className="eyebrow">MORGAN CRM</p>
        <h1>{needsCredentials ? 'Подключите Telegram' : 'Вход в Telegram'}</h1>
        <p className="auth-copy">
          {needsCredentials
            ? 'Для безопасного подключения нужны параметры приложения Telegram.'
            : status.prompt ?? 'Продолжите авторизацию Telegram.'}
        </p>

        {needsCredentials ? (
          <form className="auth-form" onSubmit={handleCredentials}>
            <label>API ID<input value={apiID} onChange={(event) => setApiID(event.target.value)} inputMode="numeric" autoComplete="off" required /></label>
            <label>API hash<input type="password" value={apiHash} onChange={(event) => setApiHash(event.target.value)} autoComplete="new-password" required /></label>
            <p className="field-hint">Секреты сохраняются только в связке ключей macOS и не передаются в браузерные хранилища.</p>
            <button className="primary-button auth-submit" disabled={busy}>
              {busy ? 'Подключаем…' : 'Продолжить'} <ArrowRight size={16} />
            </button>
          </form>
        ) : loginStates.has(status.state) ? (
          <form className="auth-form" onSubmit={handleAuthorization}>
            {needsRegistration ? (
              <div className="name-fields">
                <label>Имя<input value={firstName} onChange={(event) => setFirstName(event.target.value)} autoComplete="given-name" required /></label>
                <label>Фамилия<input value={lastName} onChange={(event) => setLastName(event.target.value)} autoComplete="family-name" /></label>
              </div>
            ) : (
              <label>{status.hint || loginPromptLabel(status.state)}
                <input
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  type={status.state === 'waitingForPassword' ? 'password' : 'text'}
                  autoComplete={status.state === 'waitingForPassword' ? 'current-password' : 'one-time-code'}
                  autoFocus
                  required
                />
              </label>
            )}
            <button className="primary-button auth-submit" disabled={busy}>
              {busy ? 'Проверяем…' : 'Продолжить'} <ArrowRight size={16} />
            </button>
          </form>
        ) : (
          <div className="auth-waiting">
            <span className="spinner" />
            <span>{status.prompt ?? 'Ожидаем состояние Telegram…'}</span>
          </div>
        )}

        {(status.error || localError) && <p className="error-banner" role="alert">{localError || status.error}</p>}

        <div className="auth-security">
          <LockKeyhole size={16} />
          <span>Отдельная сессия Web хранится на этом Mac</span>
          <ShieldCheck size={16} className="security-check" />
        </div>
      </div>
    </main>
  );
}

function loginPromptLabel(state: string): string {
  switch (state) {
    case 'waitingForPhoneNumber': return 'Номер телефона';
    case 'waitingForCode': return 'Код подтверждения';
    case 'waitingForPassword': return 'Пароль двухэтапной проверки';
    case 'waitingForEmailAddress': return 'Электронная почта';
    case 'waitingForEmailCode': return 'Код из письма';
    default: return 'Код';
  }
}
