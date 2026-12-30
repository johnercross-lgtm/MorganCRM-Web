'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, ExternalLink, FolderKanban, X, LoaderCircle, Plug, RefreshCw, Search } from 'lucide-react';

import {
  aiproject, AiProjectError, deadlineLabel, statusTone, type ApCandidate, type ApChatContext, type ApOverview, type ApStatus,
} from '@/lib/aiproject';
import type { Chat, CRMFolder } from '@/lib/types';
import { useAsync } from './aiproject/parts';
import { ProjectDetail } from './aiproject/ProjectDetail';

/** The workspace listens for this to open a project from a conversation's card. */
export const OPEN_AIPROJECT_EVENT = 'morgancrm:open-aiproject';
/** Fired after a task was written from a conversation so every panel rereads its project. */
export const AIPROJECT_CHANGED_EVENT = 'morgancrm:aiproject-changed';
export const openAiProject = (id?: string) => window.dispatchEvent(new CustomEvent(OPEN_AIPROJECT_EVENT, { detail: { id } }));

type Props = { chat: Chat; catalogFolders: CRMFolder[] };

/** The chat's folder and every ancestor: a project linked to "Клиенты" or to the client's own folder applies to the conversation. */
export function folderChain(chat: Chat, folders: CRMFolder[]): string[] {
  const ids = new Set<string>();
  for (const start of [chat.projectID, ...chat.additionalProjectIDs]) {
    let id = start;
    for (let depth = 0; id && depth < 12 && !ids.has(id); depth += 1) { ids.add(id); id = folders.find((f) => f.id === id)?.parentID; }
  }
  return [...ids];
}

/**
 * AI Project inside every conversation's card: the linked corporate project, its open tasks and deadlines, and the controls to
 * link, unlink, refresh or open it. Read-only toward AI Project; a link is only a pair of ids kept by the CRM.
 */
export function AiProjectChatPanel({ chat, catalogFolders }: Props) {
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [choice, setChoice] = useState('');

  const folderIds = useMemo(() => folderChain(chat, catalogFolders), [chat, catalogFolders]);
  const status = useAsync<ApStatus | null>(() => aiproject.status().catch(() => null), [chat.id, version]);
  const s = status.data;
  const ready = Boolean(s && s.consent && s.connection !== 'needs-consent' && s.connection !== 'needs-login');
  const agentName = chat.agentProject?.trim() || chat.detectedProjectName?.trim() || '';
  const context = useAsync<ApChatContext | null>(
    () => (ready ? aiproject.chatContext({ chatId: chat.id, alsoChatIds: chat.migratedFromChatID ? [chat.migratedFromChatID] : [], folderIds, agentName }) : Promise.resolve(null)),
    [ready, chat.id, folderIds.join(','), agentName, version],
  );
  const c = context.data ?? undefined;
  const list = useAsync<ApOverview | null>(() => (picking && ready ? aiproject.overview() : Promise.resolve(null)), [picking, ready]);

  useEffect(() => {
    const reload = () => { void aiproject.overview(true).catch(() => undefined).finally(() => setVersion((v) => v + 1)); };
    window.addEventListener(AIPROJECT_CHANGED_EVENT, reload);
    return () => window.removeEventListener(AIPROJECT_CHANGED_EVENT, reload);
  }, []);
  const [showAll, setShowAll] = useState(false);
  const [card, setCard] = useState<string | null>(null);
  useEffect(() => { setPicking(false); setQuery(''); setChoice(''); setError(''); }, [chat.id]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); setPicking(false); setChoice(''); setVersion((v) => v + 1); } catch (e) { setError(e instanceof Error ? e.message : 'Ошибка'); } finally { setBusy(false); }
  };
  const refresh = () => act(async () => { await aiproject.overview(true); });
  const found: ApCandidate[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list.data?.projects ?? []).filter((p) => !q || `${p.name} ${p.company}`.toLowerCase().includes(q)).slice(0, 8)
      .map((p) => ({ id: p.id, name: p.name, company: p.company, status: p.status, updatedAt: p.updatedAt, openTasks: p.tasks.open, url: p.url }));
  }, [list.data, query]);

  const header = (
    <div className="cc-heading-row">
      <h3 className="cc-heading">AI Project</h3>
      <div className="cc-heading-actions">
        {ready && <button type="button" className="ap-mini" onClick={() => void refresh()} disabled={busy} title="Перечитать из AI Project" aria-label="Обновить"><RefreshCw size={12} className={busy ? 'ap-spin' : ''} /></button>}
        <button type="button" className="ap-mini" onClick={() => openAiProject()} title="Открыть раздел AI Project" aria-label="Открыть раздел AI Project"><FolderKanban size={12} /></button>
      </div>
    </div>
  );

  if (!s) {
    return <section className="cc-section ap-panel">{header}<p className="ap-p-muted">{status.loading ? 'Проверяю подключение…' : 'Сервис AI Project не запущен: перезапустите CRM через launcher.'}</p></section>;
  }
  if (!ready) {
    return (
      <section className="cc-section ap-panel">{header}
        <button type="button" className="ap-p-connect" onClick={() => openAiProject()}><Plug size={14} /><span><b>{s.connection === 'needs-consent' ? 'Подключить AI Project' : 'Войти в AI Project'}</b><small>Показывает проект, задачи и сроки клиента здесь</small></span></button>
      </section>
    );
  }

  const suggestion = c?.suggestion;
  const pickable = suggestion && suggestion.status !== 'none' ? suggestion.candidates : [];
  const err = error || (context.error ? (context.error instanceof AiProjectError && context.error.code === 'needs-login' ? 'Сессия AI Project истекла: войдите заново в разделе.' : context.error.message) : '');

  return (
    <section className="cc-section ap-panel">
      {card && <ProjectOverlay projectID={card} chat={chat} folders={catalogFolders} version={version} onClose={() => setCard(null)} onChanged={() => { window.dispatchEvent(new CustomEvent(AIPROJECT_CHANGED_EVENT)); }} />}
      {header}
      {c?.stale && <p className="ap-p-warn">AI Project недоступен — данные {Math.round(c.ageSec / 60)} мин назад.</p>}
      {err && <p className="ap-p-bad">{err}</p>}
      {!c && !err && <p className="ap-p-muted"><LoaderCircle className="ap-spin" size={12} /> Загружаю…</p>}

      {c?.projects.map((p) => {
        const today = new Date().toISOString().slice(0, 10);
        const viaChat = p.linkedVia.includes('chat');
        return (
          <div key={p.id} className="ap-p-card">
            <button type="button" className="ap-p-title" onClick={() => setCard(p.id)} title={p.name}>
              <span className={`ap-status-dot ${statusTone(p.status)}`} /><b>{p.name}</b>
            </button>
            <div className="ap-p-line">
              <span className={`ap-badge ${statusTone(p.status)}`}>{p.status || '—'}</span>
              <span>{p.tasks.open} открыт.</span>
              {p.tasks.overdue > 0 && <span className="ap-bad">{p.tasks.overdue} просроч.</span>}
              {p.sameNameCount > 1 && <span className="ap-p-warn-inline" title="Есть другой проект с таким же названием">дубль названия</span>}
            </div>
            {p.openTasks.slice(0, showAll ? 50 : 6).map((t) => (
              <button type="button" key={t.id} className={`ap-p-task ${t.overdue ? 'overdue' : ''}`} onClick={() => setCard(p.id)} title={t.title}><span>{t.title}</span><em>{deadlineLabel(t.deadline, today)}</em></button>
            ))}
            {p.openTasks.length > 6 && <button type="button" className="ap-p-more" onClick={() => setShowAll((x) => !x)}>{showAll ? 'Свернуть' : `Показать все (${p.openTasks.length})`}</button>}
            {p.tasks.open === 0 && <div className="ap-p-muted">Открытых задач нет</div>}
            <div className="ap-p-actions">
              <button type="button" className="primary" onClick={() => setCard(p.id)}><Maximize2 size={11} /> Открыть карточку</button>
              <a href={p.url} target="_blank" rel="noopener noreferrer" title="Открыть в AI Project"><ExternalLink size={11} /> AI Project</a>
              {viaChat
                ? <button type="button" disabled={busy} onClick={() => void act(() => aiproject.unlink(p.id, 'chat', chat.id))}>Отвязать</button>
                : <span className="ap-p-muted" title="Связь задана для папки клиента">через папку</span>}
            </div>
          </div>
        );
      })}
      {c && c.missingProjectIds.length > 0 && <p className="ap-p-warn">Связанный проект не найден среди доступных вам в AI Project ({c.missingProjectIds.join(', ')}).</p>}

      {c && c.projects.length === 0 && !picking && (
        <div className="ap-p-empty">
          {pickable.length > 0 ? (
            <>
              <p className="ap-p-muted">{suggestion!.status === 'ambiguous' ? 'Несколько подходящих проектов — выберите свой:' : suggestion!.status === 'exact' ? 'Совпадает по названию:' : 'Похоже на:'}</p>
              {pickable.length === 1
                ? <p className="ap-p-sug"><b>{pickable[0].name}</b><small>{pickable[0].status || '—'} · {pickable[0].id}</small></p>
                : <select value={choice} onChange={(e) => setChoice(e.target.value)} aria-label="Проект AI Project"><option value="">— выберите —</option>{pickable.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.status || '—'} · {x.id}</option>)}</select>}
              <div className="ap-p-actions">
                <button type="button" className="primary" disabled={busy || (pickable.length > 1 && !choice)} onClick={() => void act(() => aiproject.link(pickable.length === 1 ? pickable[0].id : choice, 'chat', chat.id))}>Связать с этим чатом</button>
                <button type="button" onClick={() => setPicking(true)}>Другой проект…</button>
              </div>
            </>
          ) : (
            <>
              <p className="ap-p-muted">Проект AI Project для этого клиента не привязан.</p>
              <div className="ap-p-actions"><button type="button" className="primary" onClick={() => setPicking(true)}>Выбрать проект…</button></div>
            </>
          )}
        </div>
      )}
      {c && c.projects.length > 0 && !picking && <div className="ap-p-actions"><button type="button" onClick={() => setPicking(true)}>Добавить ещё проект…</button></div>}

      {picking && (
        <div className="ap-p-pick">
          <label className="ap-p-search"><Search size={12} /><input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Название или компания" aria-label="Поиск проекта" /></label>
          {list.loading && !list.data && <p className="ap-p-muted"><LoaderCircle className="ap-spin" size={12} /> Загружаю…</p>}
          <div className="ap-p-results">
            {found.map((x) => (
              <button key={x.id} type="button" className={choice === x.id ? 'on' : ''} onClick={() => setChoice(x.id)} title={x.id}>
                <b>{x.name}</b><small>{x.company || '—'} · {x.status || '—'} · {x.id}</small>
              </button>
            ))}
            {!list.loading && found.length === 0 && <p className="ap-p-muted">Ничего не найдено.</p>}
          </div>
          <div className="ap-p-actions">
            <button type="button" className="primary" disabled={!choice || busy} onClick={() => void act(() => aiproject.link(choice, 'chat', chat.id))}>Связать</button>
            <button type="button" onClick={() => { setPicking(false); setChoice(''); }}>Отмена</button>
          </div>
        </div>
      )}
    </section>
  );
}

/** The whole project card in a large layer over the conversation: kanban with drag and drop, tasks, analysis, history. */
function ProjectOverlay({ projectID, chat, folders, version, onClose, onChanged }: { projectID: string; chat: Chat; folders: CRMFolder[]; version: number; onClose: () => void; onChanged: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.ap-modal-back:not(.ap-overlay)')) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  return createPortal(
    <div className="ap-modal-back ap-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ap-overlay-card ap" role="dialog" aria-modal="true" aria-label="Проект AI Project">
        <button type="button" className="ap-overlay-close" onClick={onClose} aria-label="Закрыть" title="Закрыть (Esc)"><X size={15} /></button>
        <ProjectDetail projectID={projectID} folders={folders} chats={[chat]} version={version} onOpenChat={() => onClose()} onChanged={onChanged} />
      </div>
    </div>,
    document.body,
  );
}
