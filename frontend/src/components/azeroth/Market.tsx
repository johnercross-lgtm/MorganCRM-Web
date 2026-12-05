'use client';

import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, Star } from 'lucide-react';

import { azeroth, formatAge, formatBps, formatCopper, formatCount, query, tone, type ItemView, type MarketList, type Status } from '@/lib/azeroth';
import { Banner, Card, DepthChart, Empty, Grade, ItemCell, LineChart, Money, useLoad } from './ui';

const PAGE = 50;
const SORTS: [string, string][] = [['value', 'по ценности'], ['median', 'по цене'], ['listed', 'по предложению'], ['sold', 'по продажам (оценка)'], ['history', 'по отклонению от истории'], ['name', 'по названию']];
const nowSec = () => Math.floor(Date.now() / 1000);

export function Market({ status, onOpenProfessions }: { status: Status | undefined; onOpenProfessions?: () => void }) {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [cls, setCls] = useState('');
  const [sort, setSort] = useState('value');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [favorites, setFavorites] = useState(false);
  const [liquid, setLiquid] = useState(false);
  const [owned, setOwned] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<number>();

  const list = useLoad<MarketList>(
    () => azeroth.get(`/market/items${query({ q: search, cls, sort, dir, favorites, liquid, owned, limit: PAGE, offset: page * PAGE })}`),
    [search, cls, sort, dir, favorites, liquid, owned, page, status?.snapshotTs],
  );

  const header = (key: string, label: string) => (
    <th className="sort" onClick={() => { if (sort === key) setDir(dir === 'desc' ? 'asc' : 'desc'); else { setSort(key); setDir('desc'); } setPage(0); }}>
      {label}{sort === key ? (dir === 'desc' ? ' ↓' : ' ↑') : ''}
    </th>
  );

  const data = list.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;

  return (
    <div className="az-split">
      <div>
        {data && !data.freshness.live && <Banner bad={data.freshness.state !== 'aging'}>{data.freshness.message} Цены ниже — последний известный снимок.</Banner>}
        <form className="az-toolbar" onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); setPage(0); }}>
          <span className="az-input wide" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Search size={14} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Название или номер предмета (Enter)" style={{ flex: 1, border: 0, background: 'transparent', outline: 0, minWidth: 0 }} />
          </span>
          <select className="az-select" value={cls} onChange={(e) => { setCls(e.target.value); setPage(0); }} aria-label="Категория">
            <option value="">Все категории</option>
            {data?.classes.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select className="az-select" value={sort} onChange={(e) => { setSort(e.target.value); setPage(0); }} aria-label="Сортировка">
            {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <label className="az-check"><input type="checkbox" checked={liquid} onChange={(e) => { setLiquid(e.target.checked); setPage(0); }} />ликвидные</label>
          <label className="az-check"><input type="checkbox" checked={favorites} onChange={(e) => { setFavorites(e.target.checked); setPage(0); }} />избранное</label>
          <label className="az-check"><input type="checkbox" checked={owned} onChange={(e) => { setOwned(e.target.checked); setPage(0); }} />мои</label>
        </form>
        {list.error && <p className="az-error">{list.error}</p>}
        {!data ? <Empty busy>Загружаю аукцион…</Empty> : data.total === 0 ? (
          <Empty>{status?.snapshotTs ? 'Ничего не найдено по этому фильтру.' : 'Рыночных данных пока нет: дождитесь первого снимка или нажмите «Обновить».'}</Empty>
        ) : (
          <>
            <div className="az-table-wrap">
              <table className="az-table">
                <thead><tr><th /><th className="l">Предмет</th>{header('ask', 'Мин.')}{header('median', 'Рыночная')}{header('listed', 'Предложение')}{header('sold', 'Продажи/сут ≈')}<th>Ликвидность</th>{header('history', 'К истории')}</tr></thead>
                <tbody>
                  {data.items.map((r) => (
                    <tr key={r.itemId} className="click" onClick={() => setSelected(r.itemId)} style={selected === r.itemId ? { background: 'var(--az-hover)' } : undefined}>
                      <td><button type="button" className={`az-iconbtn ${r.favorite ? 'on' : ''}`} title="В избранное" onClick={(e) => { e.stopPropagation(); void azeroth.post(`/market/favorites/${r.itemId}`).then(list.reload); }}><Star size={14} fill={r.favorite ? 'currentColor' : 'none'} /></button></td>
                      <td className="l"><ItemCell name={r.name} icon={r.icon} quality={r.quality} flag={r.outlier ? (r.outlier === 'low' ? 'лот-одиночка' : 'завышено') : null} />{r.owned > 0 && <span className="az-flag" style={{ color: 'var(--az-gold)' }}>у меня {r.owned}</span>}</td>
                      <td><Money value={r.ask} /></td>
                      <td><Money value={r.median} /></td>
                      <td className="dim">{formatCount(r.listed)}</td>
                      <td className="dim">{r.soldEstimate === null ? '—' : `≥ ${formatCount(r.soldEstimate)}`}</td>
                      <td><Grade grade={r.grade} /></td>
                      <td className={tone(r.vsHistoryBps === null ? null : -r.vsHistoryBps)}>{r.historyDays ? formatBps(r.vsHistoryBps, { sign: true }) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="az-pager">
              <span>{formatCount(data.total)} предметов · снимок {formatAge(data.snapshotTs, status?.now ?? nowSec())}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button className="az-iconbtn" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Назад"><ChevronLeft size={16} /></button>
                {page + 1} / {pages}
                <button className="az-iconbtn" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} aria-label="Вперёд"><ChevronRight size={16} /></button>
              </span>
            </div>
            <p className="az-note">Названия показываются по-английски: бесплатные источники не отдают надёжных русских названий. «Продажи/сут ≈» — нижняя оценка по разности часовых снимков, а не подтверждённые сделки. «К истории» — медиана сейчас против медианы за прошлые дни; «—» значит, что истории пока мало.</p>
          </>
        )}
      </div>
      <aside>{selected ? <ItemDetail itemId={selected} status={status} onChanged={list.reload} onOpenProfessions={onOpenProfessions} /> : <Card><Empty>Выберите предмет в таблице: график цены, глубина стакана и сверка с другими источниками.</Empty></Card>}</aside>
    </div>
  );
}

type Range = '48h' | 'days';
type Cross = { comparisons: { source: string; status: string; note: string; askDiffBps?: number | null; other?: { min: number | null; quantity: number | null } }[]; note: string };

function ItemDetail({ itemId, status, onChanged, onOpenProfessions }: { itemId: number; status: Status | undefined; onChanged: () => void; onOpenProfessions?: () => void }) {
  const [range, setRange] = useState<Range>('48h');
  const detail = useLoad<ItemView>(() => azeroth.get(`/market/items/${itemId}`), [itemId, status?.snapshotTs]);
  const cross = useLoad<Cross>(() => azeroth.get(`/market/items/${itemId}/crosscheck`), [itemId]);
  const d = detail.data;

  const series = useMemo(() => {
    if (!d) return [];
    if (range === 'days') {
      const rows = d.daily as unknown as { day: number; close: number | null; low: number | null }[];
      return [{ name: 'Закрытие дня', points: rows.map((r) => ({ x: r.day, y: r.close })) }, { name: 'Минимум дня', cls: 'line2', points: rows.map((r) => ({ x: r.day, y: r.low })) }];
    }
    const all = d.series as unknown as { ts: number; ask: number | null; median: number | null }[];
    const last = all.at(-1)?.ts ?? 0;
    const rows = all.filter((r) => r.ts >= last - 48 * 3600);
    return [{ name: 'Медиана', points: rows.map((r) => ({ x: r.ts, y: r.median })) }, { name: 'Минимальная', cls: 'line2', points: rows.map((r) => ({ x: r.ts, y: r.ask })) }];
  }, [d, range]);

  if (!d) return <Card>{detail.error ? <p className="az-error">{detail.error}</p> : <Empty busy>Загружаю предмет…</Empty>}</Card>;
  const item = d.item; const row = d.row;
  return (
    <div className="az-detail">
      <Card>
        <h2>
          <ItemCell name={item?.name ?? `#${itemId}`} icon={item?.icon} quality={item?.quality} />
          <button className={`az-iconbtn ${row?.favorite ? 'on' : ''}`} style={{ marginLeft: 'auto' }} title="В избранное" onClick={() => void azeroth.post(`/market/favorites/${itemId}`).then(() => { detail.reload(); onChanged(); })}><Star size={15} fill={row?.favorite ? 'currentColor' : 'none'} /></button>
        </h2>
        <p className="az-note">{[item?.cls, item?.sub].filter(Boolean).join(' · ')}{item?.ilvl ? ` · iLvl ${item.ilvl}` : ''} · русского названия нет</p>
        <dl className="az-facts">
          <div><dt>Минимальная</dt><dd><Money value={row?.ask} /></dd></div>
          <div><dt>Медиана</dt><dd><Money value={row?.median} /></dd></div>
          <div><dt>Рыночная 15 %</dt><dd><Money value={d.marketValue15} /></dd></div>
          <div><dt>Выставлено</dt><dd>{formatCount(row?.listed)}</dd></div>
          <div><dt>Лотов</dt><dd>{formatCount(row?.listings)}</dd></div>
          <div><dt>В пределах +5 %</dt><dd>{formatCount(row?.depth5)}</dd></div>
          <div><dt>Продажи/сут ≈</dt><dd>{row?.soldEstimate === null || row?.soldEstimate === undefined ? '—' : `≥ ${formatCount(row.soldEstimate)}`}</dd></div>
          <div><dt>Ликвидность</dt><dd><Grade grade={row?.grade} /></dd></div>
          <div><dt>Вендор покупает</dt><dd><Money value={item?.vendorSell} /></dd></div>
          <div><dt>Вендор продаёт</dt><dd><Money value={item?.vendorBuy} /></dd></div>
        </dl>
        {row?.outlier && <p className="az-note" style={{ color: 'var(--az-warn)' }}>Минимальная цена {row.outlier === 'low' ? 'сильно ниже медианы — похоже на единичный лот' : 'сильно выше медианы'}: расчёты берут медиану.</p>}
      </Card>
      <Card title="Цена">
        <div className="az-seg" style={{ marginBottom: 8 }}>
          <button className={range === '48h' ? 'on' : ''} onClick={() => setRange('48h')}>48 часов</button>
          <button className={range === 'days' ? 'on' : ''} onClick={() => setRange('days')}>по дням</button>
        </div>
        <LineChart series={series} />
        {d.detailStale && <p className="az-note">Источник сейчас не ответил — показаны сохранённые данные ({formatAge(d.detailFetchedAt, status?.now ?? nowSec())}).</p>}
      </Card>
      <Card title="Глубина рынка (стакан)">
        {d.book ? (
          <>
            <DepthChart book={d.book} />
            <p className="az-note">{formatCount(d.bookTotalUnits)} шт. в стакане{d.bookMore ? `, ещё ${formatCount(d.bookMore)} уровней не показаны` : ''}. Партия покупается по уровням, а не по минимальной цене.</p>
            <div className="az-table-wrap" style={{ marginTop: 8, maxHeight: 180, overflowY: 'auto' }}>
              <table className="az-table"><thead><tr><th className="l">Цена</th><th>Шт.</th><th>Накопл.</th></tr></thead><tbody>{d.book.slice(0, 14).map((l) => <tr key={l.price}><td className="l">{formatCopper(l.price)}</td><td>{formatCount(l.units)}</td><td className="dim">{formatCount(l.cumulative)}</td></tr>)}</tbody></table>
            </div>
          </>
        ) : <Empty>Стакан не загружен (источник не ответил).</Empty>}
      </Card>
      {(d.usedIn.length > 0 || d.madeBy.length > 0) && (
        <Card title="Рецепты">
          {d.madeBy.length > 0 && <p className="az-note" style={{ margin: 0 }}>Создаётся: {d.madeBy.map((r) => r.name).join(', ')}</p>}
          {d.usedIn.length > 0 && <p className="az-note">Реагент в: {d.usedIn.slice(0, 8).map((r) => r.name).join(', ')}{d.usedIn.length > 8 ? '…' : ''}</p>}
          {onOpenProfessions && <button className="az-btn sm" onClick={onOpenProfessions}>Открыть профессии</button>}
        </Card>
      )}
      <Card title="Сверка источников">
        {cross.data ? cross.data.comparisons.map((c) => (
          <p key={c.source} className="az-note" style={{ margin: '0 0 4px' }}>
            <b>{c.source}:</b> {c.status === 'match' || c.status === 'mismatch' ? `мин. ${formatCopper(c.other?.min ?? null)}, разница ${formatBps(c.askDiffBps ?? null, { sign: true })} — ${c.note}` : c.note}
          </p>
        )) : <p className="az-note">{cross.error || 'Сверяю…'}</p>}
        <p className="az-note">{cross.data?.note}</p>
      </Card>
      <p className="az-note">{d.note}</p>
    </div>
  );
}
