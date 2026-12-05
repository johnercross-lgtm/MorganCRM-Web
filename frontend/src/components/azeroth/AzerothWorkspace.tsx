'use client';

import { useState } from 'react';
import { LoaderCircle, RefreshCw } from 'lucide-react';

import { azeroth, formatAge, FRESHNESS_LABELS, type Status } from '@/lib/azeroth';
import { Banner, useLoad } from './ui';
import { Overview } from './Overview';
import { Market } from './Market';
import { Opportunities } from './Opportunities';
import { Professions } from './Professions';
import { Character } from './Character';
import { Portfolio } from './Portfolio';
import { Settings } from './Settings';

const TABS: [string, string][] = [['overview', 'Обзор'], ['market', 'Рынок'], ['opportunities', 'Возможности'], ['professions', 'Профессии'], ['character', 'Персонаж'], ['portfolio', 'Портфель'], ['settings', 'Настройки']];

/** Azeroth Capital: market analytics for the user's character. Read-only toward the game: no automation, no buying or selling. */
export function AzerothWorkspace() {
  const [tab, setTab] = useState('overview');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState('');
  const [version, setVersion] = useState(0);
  const status = useLoad<Status>(() => azeroth.get('/status'), [version], { every: 60_000 });
  const s = status.data;
  const bump = () => setVersion((v) => v + 1);

  const refresh = async () => {
    setRefreshing(true); setRefreshNote('');
    try {
      const result = await azeroth.post<{ market?: { ok?: boolean; reason?: string; created?: boolean } }>('/refresh');
      if (result.market && (result.market.ok === false || result.market.created === false)) setRefreshNote(result.market.reason ?? 'Новый снимок ещё не опубликован: источник обновляется раз в час.');
      bump();
    } catch (e) { setRefreshNote(e instanceof Error ? e.message : 'Ошибка'); } finally { setRefreshing(false); }
  };

  const now = s?.now ?? Math.floor(Date.now() / 1000);
  return (
    <div className="az">
      <header className="az-head">
        <div className="az-brand"><b>AZEROTH CAPITAL</b><small>{s?.market ?? 'Рынок'}</small></div>
        <nav className="az-tabs" aria-label="Разделы Azeroth Capital">{TABS.map(([id, label]) => <button key={id} className={`az-tab ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>{label}</button>)}</nav>
        <div className="az-head-end">
          {s && <span className={`az-pill ${s.freshness.state}`} title={s.freshness.message}><i />{FRESHNESS_LABELS[s.freshness.state]} · {formatAge(s.snapshotTs, now)}</span>}
          <button className="az-btn" onClick={() => void refresh()} disabled={refreshing} title="Запросить новый снимок (источник обновляется раз в час)">{refreshing ? <LoaderCircle className="az-spin" size={14} /> : <RefreshCw size={14} />} Обновить</button>
        </div>
      </header>
      <div className="az-body">
        {status.error && !s && <Banner bad>{status.error}</Banner>}
        {s && !s.houseVerified && tab !== 'settings' && <Banner>Номер аукциона {s.house} предварительный: он определён по данным агрегаторов, не по игре. Сверьте его в «Настройки → Ручная сверка цен».</Banner>}
        {refreshNote && <Banner>{refreshNote}</Banner>}
        {s && s.freshness.state === 'none' && s.refreshing && <Banner>Первая загрузка рынка идёт — это занимает до минуты.</Banner>}
        {tab === 'overview' && <Overview status={s} go={setTab} />}
        {tab === 'market' && <Market status={s} onOpenProfessions={() => setTab('professions')} />}
        {tab === 'opportunities' && <Opportunities status={s} go={setTab} />}
        {tab === 'professions' && <Professions status={s} />}
        {tab === 'character' && <Character onChanged={bump} />}
        {tab === 'portfolio' && <Portfolio status={s} onChanged={bump} />}
        {tab === 'settings' && <Settings status={s} onChanged={bump} />}
      </div>
    </div>
  );
}
