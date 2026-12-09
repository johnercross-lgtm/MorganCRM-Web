'use client';

import { useMemo, useState } from 'react';
import { Check, Folder, Link2Off, MessageSquare } from 'lucide-react';

import { aiproject, type ApCandidate, type ApMatch, type ApProject } from '@/lib/aiproject';
import type { Chat, CRMFolder } from '@/lib/types';
import { Empty, Notice, useAsync } from './parts';

type Target = { kind: 'chat' | 'folder'; ids: string[]; label: string; sub: string };

type Props = { projects: ApProject[]; chats: Chat[]; folders: CRMFolder[]; version: number; onChanged: () => void };

const STATUS_TEXT: Record<ApMatch['status'], string> = { exact: 'Точное совпадение', probable: 'Вероятное совпадение', ambiguous: 'Неоднозначно: выберите проект', none: 'Нет пары в AI Project' };

/**
 * Pairing of AI Project projects with CRM folders and Telegram chats by stable ids. Matches are only suggested: nothing is linked
 * until the user confirms it, ambiguous matches need a choice, and the CRM's own folders and chats are never changed.
 */
export function Links({ projects, chats, folders, version, onChanged }: Props) {
  const [showNone, setShowNone] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({});

  const linked = useMemo(() => {
    const set = new Set<string>();
    for (const p of projects) for (const l of p.links) set.add(`${l.kind}:${l.targetId}`);
    return set;
  }, [projects]);

  const targets = useMemo<Target[]>(() => {
    const byAgent = new Map<string, Chat[]>();
    for (const chat of chats) {
      const name = chat.agentProject?.trim();
      if (!name) continue;
      byAgent.set(name, [...(byAgent.get(name) ?? []), chat]);
    }
    const out: Target[] = [];
    for (const [name, list] of byAgent) {
      const ids = list.filter((c) => !linked.has(`chat:${c.id}`)).map((c) => c.id);
      if (ids.length) out.push({ kind: 'chat', ids, label: name, sub: list.map((c) => c.title).slice(0, 3).join(', ') });
    }
    for (const folder of folders) if (!linked.has(`folder:${folder.id}`)) out.push({ kind: 'folder', ids: [folder.id], label: folder.title, sub: 'папка CRM' });
    return out;
  }, [chats, folders, linked]);

  const matches = useAsync(() => aiproject.match(targets.map((t, i) => ({ key: String(i), name: t.label }))), [targets.length, version]);
  const results = matches.data?.results ?? [];

  const confirm = async (index: number, projectID: string) => {
    const target = targets[index];
    setBusy(String(index)); setError('');
    try { for (const id of target.ids) await aiproject.link(projectID, target.kind, id); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : 'Ошибка'); } finally { setBusy(''); }
  };

  const exact = results.filter((r) => r.status === 'exact');
  const confirmExact = async () => {
    setBusy('all'); setError('');
    try { for (const r of exact) { const t = targets[Number(r.key)]; for (const id of t.ids) await aiproject.link(r.candidates[0].id, t.kind, id); } onChanged(); } catch (e) { setError(e instanceof Error ? e.message : 'Ошибка'); } finally { setBusy(''); }
  };

  const unlink = async (projectID: string, kind: 'chat' | 'folder', targetID: string) => {
    setBusy(`${projectID}${targetID}`); setError('');
    try { await aiproject.unlink(projectID, kind, targetID); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : 'Ошибка'); } finally { setBusy(''); }
  };

  const existing = projects.flatMap((p) => p.links.map((l) => ({ project: p, link: l })));
  const nameOf = (kind: 'chat' | 'folder', id: string) => (kind === 'folder' ? folders.find((f) => f.id === id)?.title : chats.find((c) => c.id === id)?.title) ?? id;

  const rows = results.map((r) => ({ r, t: targets[Number(r.key)] })).filter((x) => x.t && (showNone || x.r.status !== 'none'));
  const candidateLabel = (c: ApCandidate) => `${c.name}${c.company ? ` — ${c.company}` : ''} · ${c.status || '—'} · ${c.id}`;

  return (
    <div className="ap-links">
      <div className="ap-links-head">
        <p className="ap-muted">Связь хранится только как пара идентификаторов (ID проекта в AI Project ↔ папка или чат CRM). Совпадения по названию — это подсказки: ничего не связывается без вашего подтверждения.</p>
        <div className="ap-links-actions">
          <button className="ap-btn primary" disabled={exact.length === 0 || busy !== ''} onClick={() => void confirmExact()}><Check size={13} /> Подтвердить все точные ({exact.length})</button>
          <label className="ap-check"><input type="checkbox" checked={showNone} onChange={(e) => setShowNone(e.target.checked)} /> показывать без пары</label>
        </div>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {matches.error && !matches.data && <Notice tone="bad">{matches.error.message}</Notice>}

      <h3 className="ap-h3">Предложения</h3>
      {rows.length === 0 ? <Empty busy={matches.loading}>{matches.loading ? 'Ищу совпадения…' : 'Новых предложений нет.'}</Empty> : (
        <ul className="ap-suggest">
          {rows.map(({ r, t }) => {
            const index = Number(r.key);
            const choice = picked[r.key] ?? (r.candidates.length === 1 ? r.candidates[0].id : '');
            return (
              <li key={r.key} className={`ap-sg ${r.status}`}>
                <div className="ap-sg-main">
                  <span className="ap-sg-kind">{t.kind === 'folder' ? <Folder size={13} /> : <MessageSquare size={13} />}</span>
                  <div><b title={t.label}>{t.label}</b><small>{t.kind === 'chat' ? `${t.ids.length} чат(ов): ${t.sub}` : t.sub}</small></div>
                </div>
                <div className="ap-sg-match">
                  <span className={`ap-badge ${r.status === 'exact' ? 'good' : r.status === 'none' ? 'muted' : 'warm'}`}>{STATUS_TEXT[r.status]}</span>
                  {r.candidates.length > 1 ? (
                    <select value={choice} onChange={(e) => setPicked({ ...picked, [r.key]: e.target.value })} aria-label="Проект AI Project">
                      <option value="">— выберите проект —</option>
                      {r.candidates.map((c) => <option key={c.id} value={c.id}>{candidateLabel(c)}</option>)}
                    </select>
                  ) : r.candidates[0] ? <span className="ap-sg-name" title={candidateLabel(r.candidates[0])}>{candidateLabel(r.candidates[0])}</span> : null}
                  {r.candidates.length > 0 && <button className="ap-btn" disabled={!choice || busy !== ''} onClick={() => void confirm(index, choice)}>{busy === r.key ? '…' : 'Связать'}</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <h3 className="ap-h3">Уже связано ({existing.length})</h3>
      {existing.length === 0 ? <Empty>Пока нет ни одной связи.</Empty> : (
        <ul className="ap-existing">
          {existing.map(({ project, link }) => (
            <li key={`${project.id}${link.kind}${link.targetId}`}>
              <span className="ap-sg-kind">{link.kind === 'folder' ? <Folder size={13} /> : <MessageSquare size={13} />}</span>
              <b>{nameOf(link.kind, link.targetId)}</b><span className="ap-muted">↔</span><span title={project.id}>{project.name}</span>
              <button className="ap-icon" title="Отвязать" aria-label="Отвязать" disabled={busy !== ''} onClick={() => void unlink(project.id, link.kind, link.targetId)}><Link2Off size={13} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
