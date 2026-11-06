'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound } from 'lucide-react';

import { api } from '@/lib/api';
import type { ProjectAccess } from '@/lib/types';

type Props = { projectID: string; projectTitle: string };

export function ProjectAccesses({ projectID, projectTitle }: Props) {
  const [accesses, setAccesses] = useState<ProjectAccess[]>([]);
  const [loading, setLoading] = useState(true);
  const [revealedAccessID, setRevealedAccessID] = useState<string>();
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    void api.projectAccesses(projectID).then((records) => {
      if (active) setAccesses(records);
    }).catch((reason) => {
      if (active) setMessage(reason instanceof Error ? reason.message : 'Не удалось загрузить доступы проекта.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [projectID]);

  const togglePassword = async (access: ProjectAccess) => {
    if (revealedAccessID === access.id) {
      setRevealedAccessID(undefined);
      setPassword('');
      return;
    }
    try {
      const secret = await api.projectAccessPassword(access.id);
      setPassword(secret.value);
      setRevealedAccessID(access.id);
      setMessage('');
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'Не удалось получить пароль.');
    }
  };

  const copyLogin = async (login: string) => {
    try {
      await navigator.clipboard.writeText(login);
      setMessage('Логин скопирован.');
    } catch {
      setMessage('Браузер не разрешил скопировать логин.');
    }
  };

  const copyPassword = async (accessID: string) => {
    try {
      const secret = await api.projectAccessPassword(accessID);
      await navigator.clipboard.writeText(secret.value);
      setMessage('Пароль скопирован.');
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'Не удалось скопировать пароль.');
    }
  };

  return <section className="projects-section project-access-section" aria-label={`Доступы проекта ${projectTitle}`}>
    <div className="projects-section-head">
      <div><h2><KeyRound size={15} /> Доступы</h2><p>Источник: {accesses[0]?.sourceName ?? 'импорт вручную'}</p></div>
      <span className="projects-section-count">{accesses.length}</span>
    </div>
    {loading ? <p className="project-access-empty">Загружаю доступы…</p>
      : accesses.length === 0 ? <p className="project-access-empty">Доступы появятся после импорта в настройках.</p>
        : <div className="project-access-list">{accesses.map((access) => {
          const isRevealed = revealedAccessID === access.id;
          return <article className="project-access-card" key={access.id}>
            <header><strong>{access.title}</strong><span>Вручную</span></header>
            <div className="project-access-value"><small>Логин</small><code>{access.login || '—'}</code>{!!access.login && <button type="button" onClick={() => void copyLogin(access.login)} aria-label="Скопировать логин" title="Скопировать логин"><Copy size={13} /></button>}</div>
            {access.hasPassword && <div className="project-access-value"><small>Пароль</small><code>{isRevealed ? password : '••••••••••'}</code><button type="button" onClick={() => void togglePassword(access)} aria-label={isRevealed ? 'Скрыть пароль' : 'Показать пароль'} title={isRevealed ? 'Скрыть пароль' : 'Показать пароль'}>{isRevealed ? <EyeOff size={13} /> : <Eye size={13} />}</button><button type="button" onClick={() => void copyPassword(access.id)} aria-label="Скопировать пароль" title="Скопировать пароль"><Copy size={13} /></button></div>}
            {access.lastImportedAt && <footer>Последний импорт: {formatTime(access.lastImportedAt)}</footer>}
          </article>;
        })}</div>}
    {message && <p className="project-access-message" role="status"><Check size={12} />{message}</p>}
  </section>;
}

function formatTime(value: string | number): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'неизвестно' : new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}
