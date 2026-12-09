'use client';

import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, LoaderCircle, LogOut, RefreshCw, Search, X } from 'lucide-react';

import {
  aiproject, deadlineLabel, filterProjects, sortProjects, statusTone, type ApOverview, type ApProject, type ApStatus, type ProjectFilter,
} from '@/lib/aiproject';
import type { Chat, CRMCatalog } from '@/lib/types';
import { ConnectionPill, ConnectPanel, Empty, Notice, useAsync } from './parts';
import { ProjectDetail } from './ProjectDetail';
import { Links } from './Links';

type Props = {
  chats: Chat[];
  catalog: CRMCatalog;
  onOpenChat: (chatID: string) => void;
  /** A project to open straight away (from a conversation's side panel). */
  focus?: { id: string; nonce: number };
};

type Tab = 'projects' | 'links';

const ONLY: [ProjectFilter['only'], string][] = [['all', 'Все'], ['overdue', 'С просрочкой'], ['open', 'С открытыми задачами'], ['idle', 'Давно без активности']];

function ProjectRow({ project, today, active, onClick }: { project: ApProject; today: string; active: boolean; onClick: () => void }) {
  const t = project.tasks;
  return (
    <button className={`ap-row ${active ? 'on' : ''}`} onClick={onClick}>
      <span className={`ap-status-dot ${statusTone(project.status)}`} title={project.status} />
      <span className="ap-row-main">
        <strong title={project.name}>{project.name}</strong>
        <small>
          {project.company || '—'}
          {project.sameNameCount > 1 && <em className="ap-dup" title="В AI Project есть другой проект с таким же названием"> · дубль названия</em>}
        </small>
      </span>
      <span className="ap-row-side">
        {t.overdue > 0 && <span className="ap-count bad" title="Просроченные задачи">{t.overdue}</span>}
        {t.open > 0 && <span className="ap-count" title="Открытые задачи">{t.open}</span>}
        <small>{project.nextDeadline ? deadlineLabel(project.nextDeadline, today) : project.status}</small>
      </span>
    </button>
  );
}

/** AI Project: the corporate projects of the signed-in user, read-only, inside the CRM. */
export function AiProjectWorkspace({ chats, catalog, onOpenChat, focus }: Props) {
  const [tab, setTab] = useState<Tab>('projects');
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<string | undefined>();
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<ProjectFilter>({ query: '', status: '', responsible: '', scope: 'mine', only: 'all' });

  const status = useAsync<ApStatus>(() => aiproject.status(), [version], { every: 60_000 });
  const s = status.data;
  const ready = Boolean(s && s.consent && s.connection !== 'needs-consent' && s.connection !== 'needs-login');
  const overview = useAsync<ApOverview | null>(() => (ready ? aiproject.overview() : Promise.resolve(null)), [ready, version], { every: 5 * 60_000 });
  const o = overview.data ?? undefined;
  const bump = () => setVersion((v) => v + 1);
  // The status read before the first load says "idle"; read it again once data has arrived so the pill shows real freshness.
  const reloadStatus = status.reload;
  useEffect(() => { if (o?.fetchedAt) void reloadStatus(); }, [o?.fetchedAt, reloadStatus]);

  useEffect(() => { if (focus?.id) { setTab('projects'); setSelected(focus.id); setFilter((f) => ({ ...f, scope: 'all', query: '', status: '', responsible: '', only: 'all' })); } }, [focus?.id, focus?.nonce]);
  // A session that AI Project no longer accepts turns the screen back into the sign-in form.
  useEffect(() => { if (overview.error && 'code' in overview.error && (overview.error as { code?: string }).code === 'needs-login') bump(); }, [overview.error]);

  const refresh = async () => {
    setRefreshing(true);
    try { await aiproject.overview(true); } catch { /* the reload below shows the error */ } finally { setRefreshing(false); bump(); }
  };

  const shown = useMemo(() => (o ? sortProjects(filterProjects(o.projects, filter)) : []), [o, filter]);
  const statuses = o ? Object.entries(o.statuses).sort((a, b) => b[1] - a[1]) : [];
  const set = (patch: Partial<ProjectFilter>) => setFilter((f) => ({ ...f, ...patch }));

  return (
    <div className="ap">
      <header className="ap-head">
        <div className="ap-brand"><b>AI PROJECT</b><small>{o ? `${o.totals.mine} моих из ${o.totals.projects}` : 'корпоративные проекты'}</small></div>
        {ready && (
          <nav className="ap-tabs" aria-label="Разделы AI Project">
            <button className={tab === 'projects' ? 'on' : ''} onClick={() => setTab('projects')}>Проекты</button>
            <button className={tab === 'links' ? 'on' : ''} onClick={() => setTab('links')}>Связи с CRM</button>
          </nav>
        )}
        <div className="ap-head-end">
          <ConnectionPill status={s} ageSec={o?.ageSec} stale={o?.stale} />
          {ready && <button className="ap-btn" onClick={() => void refresh()} disabled={refreshing} title="Перечитать данные из AI Project">{refreshing ? <LoaderCircle className="ap-spin" size={14} /> : <RefreshCw size={14} />} Обновить</button>}
          {s?.connection !== 'needs-consent' && s?.connection !== 'needs-login' && s?.email && (
            <button className="ap-icon" title={`Выйти (${s.email})`} aria-label="Выйти" onClick={() => void aiproject.logout().then(bump)}><LogOut size={14} /></button>
          )}
        </div>
      </header>

      {status.error && !s && <div className="ap-body"><Notice tone="bad">Сервис AI Project не отвечает: {status.error.message}. Перезапустите Morgan CRM через launcher.</Notice></div>}
      {s && !ready && <ConnectPanel status={s} onChanged={bump} />}

      {s && ready && (
        <div className="ap-body">
          {o?.stale && <Notice tone="warn">AI Project недоступен — показаны данные {Math.round(o.ageSec / 60)} мин назад. {o.error?.message}</Notice>}
          {o && !o.deletionsKnown && <Notice tone="warn">Не удалось прочитать списки удалённого в AI Project: среди задач и проектов могут быть уже удалённые.</Notice>}
          {overview.error && !o && <Notice tone="bad">{overview.error.message}</Notice>}

          {tab === 'links' ? (
            o ? <Links projects={o.projects} chats={chats} folders={catalog.folders} version={version} onChanged={bump} /> : <Empty busy>Загружаю проекты…</Empty>
          ) : (
            <div className={`ap-split ${selected ? 'has-detail' : ''}`}>
              <aside className="ap-list">
                <div className="ap-kpis">
                  <div><b>{o?.totals.openTasks ?? '—'}</b><span>открытых задач</span></div>
                  <div className={o && o.totals.overdueTasks > 0 ? 'bad' : ''}><b>{o?.totals.overdueTasks ?? '—'}</b><span>просрочено</span></div>
                </div>
                <div className="ap-search"><Search size={13} /><input value={filter.query} placeholder="Поиск по названию и компании" onChange={(e) => set({ query: e.target.value })} aria-label="Поиск" />{filter.query && <button onClick={() => set({ query: '' })} aria-label="Очистить"><X size={12} /></button>}</div>
                <div className="ap-filters">
                  <div className="ap-segment" role="group" aria-label="Чьи проекты">
                    <button className={filter.scope === 'mine' ? 'on' : ''} onClick={() => set({ scope: 'mine' })} title="Где вы интегратор, менеджер, автор или участник">Мои</button>
                    <button className={filter.scope === 'all' ? 'on' : ''} onClick={() => set({ scope: 'all' })}>Все доступные</button>
                  </div>
                  <select value={filter.status} onChange={(e) => set({ status: e.target.value })} aria-label="Статус">
                    <option value="">Все статусы</option>
                    {statuses.map(([name, n]) => <option key={name} value={name}>{name} ({n})</option>)}
                  </select>
                  <select value={filter.responsible} onChange={(e) => set({ responsible: e.target.value })} aria-label="Ответственный" title="Ответственные берутся из открытых задач">
                    <option value="">Любой ответственный</option>
                    {(o?.responsibles ?? []).map((r) => <option key={r.label} value={r.label}>{r.label} ({r.open}){r.likelyMe ? ' · вы?' : ''}</option>)}
                  </select>
                  <select value={filter.only} onChange={(e) => set({ only: e.target.value as ProjectFilter['only'] })} aria-label="Показать">
                    {ONLY.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </div>
                <div className="ap-list-scroll">
                  {!o && <Empty busy>Загружаю проекты…</Empty>}
                  {o && shown.length === 0 && <Empty>{filter.scope === 'mine' && o.totals.mine === 0 ? 'По полям интегратора, менеджера и участников ваших проектов не нашлось — переключитесь на «Все доступные».' : 'Нет проектов по этим фильтрам.'}</Empty>}
                  {o && shown.map((p) => <ProjectRow key={p.id} project={p} today={o.today} active={p.id === selected} onClick={() => setSelected(p.id)} />)}
                </div>
                <p className="ap-list-foot">{shown.length} из {o?.projects.length ?? 0} · данные AI Project, только чтение</p>
              </aside>
              <section className="ap-main">
                {selected ? (
                  <ProjectDetail key={selected} projectID={selected} folders={catalog.folders} chats={chats} version={version} onOpenChat={onOpenChat} onBack={() => setSelected(undefined)} onChanged={bump} />
                ) : (
                  <Empty>{o ? <>Выберите проект слева. <a href={s.appUrl} target="_blank" rel="noopener noreferrer">Открыть AI Project <ExternalLink size={11} /></a></> : 'Загружаю…'}</Empty>
                )}
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
