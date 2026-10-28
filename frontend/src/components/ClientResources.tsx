'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, CopyCheck, ExternalLink, Eye, EyeOff, KeyRound, Link2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { ClientAccess, ClientAccessInput, UsefulLink, UsefulLinkInput } from '@/lib/types';

export function ClientResources({ chatID }: { chatID: string }) {
  const [accesses, setAccesses] = useState<ClientAccess[]>([]);
  const [links, setLinks] = useState<UsefulLink[]>([]);
  const [creating, setCreating] = useState<'access' | 'link'>();
  const [status, setStatus] = useState('');

  useEffect(() => {
    let active = true;
    setCreating(undefined);
    setStatus('');
    void Promise.all([api.clientAccesses(chatID), api.usefulLinks(chatID)]).then(([nextAccesses, nextLinks]) => {
      if (!active) return;
      setAccesses(nextAccesses);
      setLinks(nextLinks);
    }).catch((error) => active && setStatus(error instanceof Error ? error.message : 'Не удалось загрузить данные клиента.'));
    return () => { active = false; };
  }, [chatID]);

  const report = (message: string) => {
    setStatus(message);
    window.setTimeout(() => setStatus(''), 1_800);
  };

  const [copiedAll, setCopiedAll] = useState(false);
  const copyEveryAccess = async () => {
    try {
      const blocks = await Promise.all(accesses.map(async (access) => formatAccess(
        access,
        access.hasPassword ? (await api.clientAccessPassword(access.id)).value : undefined,
      )));
      await copyText(blocks.join('\n\n'));
      setCopiedAll(true);
      window.setTimeout(() => setCopiedAll(false), 1_600);
      report(accesses.length === 1 ? 'Доступ скопирован' : `Скопировано доступов: ${accesses.length}`);
    } catch (error) { report(error instanceof Error ? error.message : 'Не удалось скопировать доступы.'); }
  };

  return (
    <>
      <ResourceSection
        title="Доступы"
        icon={<KeyRound size={12} />}
        onAdd={() => setCreating('access')}
        addLabel="Добавить доступ"
        extra={accesses.length > 0 && (
          <button type="button" className="cc-copy-all" onClick={() => void copyEveryAccess()} aria-label="Скопировать все доступы">
            {copiedAll ? <CopyCheck size={12} /> : <Copy size={12} />}{copiedAll ? 'Скопировано' : 'Копировать все'}
          </button>
        )}
      >
        {accesses.length === 0 && creating !== 'access' && <p className="cc-muted-line">Доступов пока нет</p>}
        {accesses.map((access) => (
          <AccessCard
            key={access.id}
            access={access}
            onChange={(next) => setAccesses((current) => current.map((entry) => entry.id === next.id ? next : entry))}
            onDelete={() => setAccesses((current) => current.filter((entry) => entry.id !== access.id))}
            onStatus={report}
          />
        ))}
        {creating === 'access' && (
          <AccessForm
            submitLabel="Создать доступ"
            onCancel={() => setCreating(undefined)}
            onSubmit={async (input) => {
              const created = await api.createClientAccess(chatID, input);
              setAccesses((current) => [...current, created]);
              setCreating(undefined);
              report('Доступ сохранён');
            }}
          />
        )}
      </ResourceSection>

      <ResourceSection
        title="Полезные ссылки"
        icon={<Link2 size={12} />}
        onAdd={() => setCreating('link')}
        addLabel="Добавить ссылку"
      >
        {links.length === 0 && creating !== 'link' && <p className="cc-muted-line">Ссылок пока нет</p>}
        {links.map((link) => (
          <UsefulLinkCard
            key={link.id}
            link={link}
            onChange={(next) => setLinks((current) => current.map((entry) => entry.id === next.id ? next : entry))}
            onDelete={() => setLinks((current) => current.filter((entry) => entry.id !== link.id))}
            onStatus={report}
          />
        ))}
        {creating === 'link' && (
          <LinkForm
            submitLabel="Добавить ссылку"
            onCancel={() => setCreating(undefined)}
            onSubmit={async (input) => {
              const created = await api.createUsefulLink(chatID, input);
              setLinks((current) => [...current, created]);
              setCreating(undefined);
              report('Ссылка сохранена');
            }}
          />
        )}
      </ResourceSection>
      {status && <div className="cc-toast" role="status">{status}</div>}
    </>
  );
}

function ResourceSection({ title, icon, onAdd, addLabel, extra, children }: {
  title: string;
  icon: React.ReactNode;
  onAdd: () => void;
  addLabel: string;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="cc-section">
      <div className="cc-heading-row">
        <h3 className="cc-heading">{icon}{title}</h3>
        <div className="cc-heading-actions">
          {extra}
          <button type="button" className="cc-icon-button bordered" onClick={onAdd} aria-label={addLabel} title={addLabel}><Plus size={13} /></button>
        </div>
      </div>
      <div className="cc-resource-list">{children}</div>
    </section>
  );
}

function AccessCard({ access, onChange, onDelete, onStatus }: {
  access: ClientAccess;
  onChange: (access: ClientAccess) => void;
  onDelete: () => void;
  onStatus: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [password, setPassword] = useState<string>();
  const [revealed, setRevealed] = useState(false);

  const readPassword = async () => {
    if (password !== undefined) return password;
    const answer = await api.clientAccessPassword(access.id);
    setPassword(answer.value);
    return answer.value;
  };
  const togglePassword = async () => {
    try {
      if (!revealed) await readPassword();
      setRevealed((current) => !current);
    } catch (error) { onStatus(error instanceof Error ? error.message : 'Не удалось показать пароль.'); }
  };
  const remove = async () => {
    if (!window.confirm(`Удалить доступ «${access.title}»?`)) return;
    await api.deleteClientAccess(access.id);
    onDelete();
    onStatus('Доступ удалён');
  };
  const [copied, setCopied] = useState(false);
  const copyAll = async () => {
    try {
      const secret = access.hasPassword ? await readPassword() : '';
      await copyText(formatAccess(access, secret));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_600);
      onStatus('Доступ скопирован');
    } catch (error) { onStatus(error instanceof Error ? error.message : 'Не удалось скопировать доступ.'); }
  };

  if (editing) {
    return <AccessForm
      access={access}
      submitLabel="Сохранить"
      onCancel={() => setEditing(false)}
      onSubmit={async (input) => {
        const updated = await api.updateClientAccess(access.id, input);
        onChange(updated);
        if (input.password || input.clearPassword) setPassword(input.password ?? '');
        setEditing(false);
        onStatus('Доступ обновлён');
      }}
    />;
  }

  return (
    <article className="cc-resource-card">
      <div className="cc-resource-card-head">
        <strong title={access.title}>{access.title}</strong>
        <div className="cc-resource-actions">
          <button type="button" className="cc-copy-all" onClick={() => void copyAll()} aria-label="Скопировать доступ целиком">
            {copied ? <Check size={12} /> : <Copy size={12} />}{copied ? 'Скопировано' : 'Скопировать всё'}
          </button>
          <button type="button" className="cc-icon-button" onClick={() => setEditing(true)} aria-label={`Изменить ${access.title}`} title="Изменить"><Pencil size={12} /></button>
          <button type="button" className="cc-icon-button danger" onClick={() => void remove()} aria-label={`Удалить ${access.title}`} title="Удалить"><Trash2 size={12} /></button>
        </div>
      </div>
      {access.login && <ResourceValue label="Login" value={access.login} onCopy={() => copyText(access.login)} />}
      {access.hasPassword && (
        <div className="cc-resource-value">
          <small>Password</small>
          <code>{revealed ? password : '••••••••••'}</code>
          <span className="cc-value-actions">
            <button type="button" className="cc-icon-button" onClick={() => void togglePassword()} aria-label={revealed ? 'Скрыть пароль' : 'Показать пароль'} title={revealed ? 'Скрыть' : 'Показать'}>{revealed ? <EyeOff size={12} /> : <Eye size={12} />}</button>
            <button type="button" className="cc-icon-button" onClick={() => void readPassword().then(copyText).then(() => onStatus('Пароль скопирован'))} aria-label="Скопировать пароль" title="Скопировать"><Copy size={12} /></button>
          </span>
        </div>
      )}
      {access.url && <ResourceValue label="URL" value={access.url} onCopy={() => copyText(access.url)} href={access.url} />}
      {access.note && <p className="cc-resource-note">{access.note}</p>}
    </article>
  );
}

function UsefulLinkCard({ link, onChange, onDelete, onStatus }: {
  link: UsefulLink;
  onChange: (link: UsefulLink) => void;
  onDelete: () => void;
  onStatus: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return <LinkForm
      link={link}
      submitLabel="Сохранить"
      onCancel={() => setEditing(false)}
      onSubmit={async (input) => {
        onChange(await api.updateUsefulLink(link.id, input));
        setEditing(false);
        onStatus('Ссылка обновлена');
      }}
    />;
  }
  return (
    <article className="cc-resource-card cc-link-card">
      <a href={link.url} target="_blank" rel="noreferrer"><span><strong>{link.title}</strong><small>{link.url}</small></span><ExternalLink size={13} /></a>
      <div className="cc-resource-actions">
        <button type="button" className="cc-icon-button" onClick={() => void copyText(link.url).then(() => onStatus('Ссылка скопирована'))} aria-label={`Скопировать ${link.title}`} title="Скопировать"><Copy size={12} /></button>
        <button type="button" className="cc-icon-button" onClick={() => setEditing(true)} aria-label={`Изменить ${link.title}`} title="Изменить"><Pencil size={12} /></button>
        <button type="button" className="cc-icon-button danger" title="Удалить" onClick={() => void (async () => {
          if (!window.confirm(`Удалить ссылку «${link.title}»?`)) return;
          await api.deleteUsefulLink(link.id);
          onDelete();
          onStatus('Ссылка удалена');
        })()} aria-label={`Удалить ${link.title}`}><Trash2 size={12} /></button>
      </div>
    </article>
  );
}

function ResourceValue({ label, value, onCopy, href }: { label: string; value: string; onCopy: () => Promise<void>; href?: string }) {
  return (
    <div className="cc-resource-value">
      <small>{label}</small>
      {href ? <a href={href} target="_blank" rel="noreferrer" title={value}>{value}</a> : <code title={value}>{value}</code>}
      <span className="cc-value-actions">
        <button type="button" className="cc-icon-button" onClick={() => void onCopy()} aria-label={`Скопировать ${label}`} title="Скопировать"><Copy size={12} /></button>
      </span>
    </div>
  );
}

function AccessForm({ access, submitLabel, onCancel, onSubmit }: {
  access?: ClientAccess;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (input: ClientAccessInput) => Promise<void>;
}) {
  const [title, setTitle] = useState(access?.title ?? '');
  const [login, setLogin] = useState(access?.login ?? '');
  const [password, setPassword] = useState('');
  const [url, setURL] = useState(access?.url ?? '');
  const [note, setNote] = useState(access?.note ?? '');
  const [clearPassword, setClearPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form className="cc-resource-form" onSubmit={(event) => {
      event.preventDefault();
      setBusy(true); setError('');
      void onSubmit({ title, login, password: password || undefined, clearPassword, url, note })
        .catch((reason) => setError(reason instanceof Error ? reason.message : 'Не удалось сохранить доступ.'))
        .finally(() => setBusy(false));
    }}>
      <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Название доступа" aria-label="Название доступа" required />
      <input value={login} onChange={(event) => setLogin(event.target.value)} placeholder="Login" aria-label="Login" autoComplete="off" />
      <input value={password} onChange={(event) => { setPassword(event.target.value); setClearPassword(false); }} placeholder={access?.hasPassword ? 'Новый пароль (необязательно)' : 'Password'} aria-label="Password" type="password" autoComplete="new-password" />
      {access?.hasPassword && <label className="cc-checkbox"><input type="checkbox" checked={clearPassword} onChange={(event) => { setClearPassword(event.target.checked); if (event.target.checked) setPassword(''); }} /> Удалить сохранённый пароль</label>}
      <input value={url} onChange={(event) => setURL(event.target.value)} placeholder="https://…" aria-label="URL доступа" inputMode="url" />
      <textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Комментарий" aria-label="Комментарий доступа" rows={2} />
      {error && <p className="cc-error" role="status">{error}</p>}
      <div className="cc-form-actions"><button type="button" className="cc-ghost" onClick={onCancel}><X size={12} /> Отмена</button><button type="submit" className="cc-primary" disabled={busy || !title.trim()}>{submitLabel}</button></div>
    </form>
  );
}

function LinkForm({ link, submitLabel, onCancel, onSubmit }: {
  link?: UsefulLink;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (input: UsefulLinkInput) => Promise<void>;
}) {
  const [title, setTitle] = useState(link?.title ?? '');
  const [url, setURL] = useState(link?.url ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form className="cc-resource-form compact" onSubmit={(event) => {
      event.preventDefault(); setBusy(true); setError('');
      void onSubmit({ title, url }).catch((reason) => setError(reason instanceof Error ? reason.message : 'Не удалось сохранить ссылку.')).finally(() => setBusy(false));
    }}>
      <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Название ссылки" aria-label="Название ссылки" required />
      <input value={url} onChange={(event) => setURL(event.target.value)} placeholder="https://…" aria-label="Полезная ссылка" inputMode="url" required />
      {error && <p className="cc-error" role="status">{error}</p>}
      <div className="cc-form-actions"><button type="button" className="cc-ghost" onClick={onCancel}><X size={12} /> Отмена</button><button type="submit" className="cc-primary" disabled={busy || !title.trim() || !url.trim()}>{submitLabel}</button></div>
    </form>
  );
}

/** One access as plain text, the way it is pasted into a message or a vault. */
export function formatAccess(access: ClientAccess, password?: string): string {
  return [
    access.title,
    access.login && `Login: ${access.login}`,
    password && `Password: ${password}`,
    access.url && `URL: ${access.url}`,
    access.note && `Note: ${access.note}`,
  ].filter(Boolean).join('\n');
}

async function copyText(value: string) {
  await navigator.clipboard.writeText(value);
}
