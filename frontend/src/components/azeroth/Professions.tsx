'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';

import { azeroth, formatBps, formatCount, formatDateTime, parseCopper, PROFESSION_LABELS, type MarketList, type RecipeRow, type RecipesView, type SessionsView, type Status } from '@/lib/azeroth';
import { Banner, Card, Empty, Grade, ItemCell, Money, useLoad } from './ui';

const SECTIONS = ['tailoring', 'cooking', 'skinning', 'fishing'] as const;
type Section = (typeof SECTIONS)[number];

export function Professions({ status }: { status: Status | undefined }) {
  const [section, setSection] = useState<Section>('tailoring');
  return (
    <div>
      <div className="az-sections">
        <div className="az-seg">{SECTIONS.map((s) => <button key={s} className={section === s ? 'on' : ''} onClick={() => setSection(s)}>{PROFESSION_LABELS[s]}</button>)}</div>
      </div>
      {section === 'tailoring' || section === 'cooking' ? <Recipes profession={section} status={status} /> : <Sessions profession={section} status={status} />}
    </div>
  );
}

function Recipes({ profession, status }: { profession: 'tailoring' | 'cooking'; status: Status | undefined }) {
  const [onlyUsable, setOnlyUsable] = useState(false);
  const [onlyProfit, setOnlyProfit] = useState(true);
  const [onlyLiquid, setOnlyLiquid] = useState(true);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string>();
  const { data, error } = useLoad<RecipesView>(() => azeroth.get(`/professions/${profession}/recipes`), [profession, status?.snapshotTs]);
  if (!data) return error ? <p className="az-error">{error}</p> : <Empty busy>Считаю рецепты…</Empty>;

  const rows = data.recipes.filter((r) => {
    if (q && !r.name.toLowerCase().includes(q.toLowerCase()) && !(r.productName ?? '').toLowerCase().includes(q.toLowerCase())) return false;
    if (onlyUsable && !r.eligibility.usable) return false;
    if (onlyProfit && !(r.feasible && (r.profit ?? 0) > 0)) return false;
    if (onlyLiquid && !(r.feasible && r.grade !== 'low' && r.grade !== 'none')) return false;
    return true;
  });
  const shown = rows.slice(0, 150);

  return (
    <div>
      {!data.freshness.live && <Banner bad>{data.freshness.message}</Banner>}
      <div className="az-toolbar">
        <input className="az-input wide" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Рецепт или продукт" />
        <label className="az-check"><input type="checkbox" checked={onlyProfit} onChange={(e) => setOnlyProfit(e.target.checked)} />с прибылью</label>
        <label className="az-check"><input type="checkbox" checked={onlyLiquid} onChange={(e) => setOnlyLiquid(e.target.checked)} />ликвидные</label>
        <label className="az-check"><input type="checkbox" checked={onlyUsable} onChange={(e) => setOnlyUsable(e.target.checked)} />доступные мне</label>
      </div>
      {data.character.skill === null && <p className="az-note" style={{ marginTop: 0 }}>Навык профессии не указан — доступность рецептов не проверяется (вкладка «Персонаж»).</p>}
      {shown.length === 0 ? <Empty>Нет рецептов по фильтру. Всего рецептов: {data.recipes.length}.</Empty> : (
        <div className="az-table-wrap">
          <table className="az-table">
            <thead><tr><th className="l">Рецепт</th><th>Навык</th><th>Затраты</th><th>Цена продажи</th><th>Прибыль</th><th>ROI</th><th>Продажи/сут ≈</th><th>Ликвидность</th><th className="l">Доступ</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <RecipeLine key={r.rkey} r={r} open={open === r.rkey} toggle={() => setOpen(open === r.rkey ? undefined : r.rkey)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="az-note">Показано {shown.length} из {rows.length} (всего {data.recipes.length}). Расчёт на одно изготовление по минимальным ценам реагентов — предварительный; точный расчёт партии по стакану заявок — на вкладке «Возможности». Прибыль = цена продажи − комиссия {formatBps(data.rules.feeBps)} − затраты − ожидаемая потеря залога. Сначала показываются ликвидные товары.</p>
    </div>
  );
}

function RecipeLine({ r, open, toggle }: { r: RecipeRow; open: boolean; toggle: () => void }) {
  return (
    <>
      <tr className="click" onClick={toggle}>
        <td className="l"><ItemCell name={r.productName ?? r.name} icon={r.productIcon} />{r.known && <span className="az-flag" style={{ color: 'var(--az-gain)' }}>известен</span>}</td>
        <td className="dim">{r.skill ?? '—'}</td>
        {r.feasible ? (
          <>
            <td><Money value={r.cost} /></td><td><Money value={r.salePrice} /></td><td><Money value={r.profit} signed /></td>
            <td className={(r.profit ?? 0) > 0 ? 'gain' : 'loss'}>{formatBps(r.roiBps ?? null)}</td>
            <td className="dim">{r.soldEstimate === null || r.soldEstimate === undefined ? '—' : `≥ ${formatCount(r.soldEstimate)}`}</td><td><Grade grade={r.grade} /></td>
          </>
        ) : <td colSpan={6} className="dim" style={{ textAlign: 'left' }}>{r.reason}</td>}
        <td className="l dim" title={r.eligibility.note}>{r.eligibility.state === 'known' || r.eligibility.state === 'unknown_character' ? r.eligibility.usable ? 'да' : '—' : r.eligibility.note}</td>
      </tr>
      {open && (
        <tr><td colSpan={9} className="l" style={{ whiteSpace: 'normal', background: 'var(--az-panel)' }}>
          <b>Реагенты:</b> {r.reagents.map((x) => `${x.qty}× ${x.name}`).join(', ')}{r.qty > 1 ? ` → ${r.qty} шт. за изготовление` : ''}.
          {r.feasible && <> Комиссия и залог: <Money value={(r.salePrice ?? 0) - (r.net ?? 0) + (r.depositLoss ?? 0)} />. Точность: {r.precision === 'screen' ? 'по минимальным ценам (грубо)' : 'по стакану'}.</>}
        </td></tr>
      )}
    </>
  );
}

interface PickedItem { itemId: number; name: string; qty: number }

function Sessions({ profession, status }: { profession: 'skinning' | 'fishing'; status: Status | undefined }) {
  const { data, error, reload } = useLoad<SessionsView>(() => azeroth.get(`/professions/${profession}/sessions`), [profession, status?.snapshotTs]);
  const [location, setLocation] = useState('');
  const [minutes, setMinutes] = useState('');
  const [revenue, setRevenue] = useState('');
  const [note, setNote] = useState('');
  const [toLedger, setToLedger] = useState(true);
  const [picked, setPicked] = useState<PickedItem[]>([]);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ itemId: number; name: string }[]>([]);
  const [message, setMessage] = useState('');

  const lookup = async (text: string) => {
    setSearch(text);
    if (text.trim().length < 2) { setFound([]); return; }
    try { const r = await azeroth.get<MarketList>(`/market/items?q=${encodeURIComponent(text.trim())}&limit=8&sort=name&dir=asc`); setFound(r.items.map((i) => ({ itemId: i.itemId, name: i.name }))); } catch { setFound([]); }
  };

  const save = async () => {
    setMessage('');
    const revenueActual = revenue.trim() ? parseCopper(revenue) : null;
    if (revenue.trim() && revenueActual === null) { setMessage('Выручка: например «12з 50с» или число в медных.'); return; }
    try {
      const result = await azeroth.post<{ marketValue: number | null; unpriced: number[] }>(`/professions/${profession}/sessions`, {
        profession, location, durationMinutes: Number(minutes), note: note || undefined, revenueActual: revenueActual ?? undefined, addToLedger: toLedger,
        items: picked.map((p) => ({ itemId: p.itemId, qty: p.qty })),
      });
      setMessage(result.marketValue === null && picked.length ? 'Сессия сохранена, но часть добычи без рыночной цены — стоимость по рынку не посчитана.' : 'Сессия сохранена.');
      setLocation(''); setMinutes(''); setRevenue(''); setNote(''); setPicked([]); reload();
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Ошибка'); }
  };

  const stats = data?.stats;
  return (
    <div className="az-grid az-two">
      <div className="az-grid">
        <Card title={`Журнал: ${PROFESSION_LABELS[profession].toLowerCase()}`}>
          <div className="az-kpis az-grid" style={{ marginBottom: 0 }}>
            <div className="az-kpi"><small>Фактически, золота в час</small><b><Money value={stats?.actual?.perHour ?? null} /></b><span>{stats?.actual ? `${stats.actual.sessions} сесс., ${stats.actual.hours} ч` : 'нет сессий с введённой выручкой'}</span></div>
            <div className="az-kpi"><small>По рынку, золота в час</small><b><Money value={stats?.market?.perHour ?? null} /></b><span>{stats?.market ? `${stats.market.sessions} сесс.` : 'нет сессий с оценкой'}</span></div>
          </div>
          <p className="az-note">Считается только по вашим замерам. «Фактически» — выручка, введённая после реальной продажи; «по рынку» — оценка добычи по ценам на момент записи. Мало сессий — не показатель места.</p>
        </Card>
        {stats && stats.locations.length > 0 && (
          <Card title="По локациям">
            <div className="az-table-wrap"><table className="az-table"><thead><tr><th className="l">Локация</th><th>Сессий</th><th>Фактически/ч</th><th>По рынку/ч</th><th className="l">Надёжность</th></tr></thead>
              <tbody>{stats.locations.map((l) => <tr key={l.location}><td className="l">{l.location}</td><td>{l.sessions}</td><td><Money value={l.actual?.perHour ?? null} /></td><td><Money value={l.market?.perHour ?? null} /></td><td className="l dim">{l.enough ? 'достаточно замеров' : 'мало замеров (< 3)'}</td></tr>)}</tbody></table></div>
          </Card>
        )}
        <Card title="Сессии">
          {error && <p className="az-error">{error}</p>}
          {!data ? <Empty busy>Загружаю…</Empty> : data.sessions.length === 0 ? <Empty>Сессий пока нет. Запишите первую справа — данные берутся только из ваших замеров.</Empty> : (
            <div className="az-table-wrap"><table className="az-table"><thead><tr><th className="l">Когда</th><th className="l">Локация</th><th>Мин.</th><th className="l">Добыча</th><th>По рынку</th><th>Фактически</th><th /></tr></thead>
              <tbody>{data.sessions.map((s) => (
                <tr key={s.id}>
                  <td className="l dim">{formatDateTime(s.startedAt)}</td><td className="l">{s.location}</td><td>{Math.round(s.durationSec / 60)}</td>
                  <td className="l" style={{ whiteSpace: 'normal' }}>{s.items.map((i) => `${i.qty}× ${i.name}`).join(', ') || '—'}</td>
                  <td><Money value={s.marketValue} /></td><td><Money value={s.revenueActual} /></td>
                  <td><button className="az-iconbtn" title="Удалить запись" onClick={() => { if (confirm('Удалить запись о сессии?')) void azeroth.del(`/sessions/${s.id}`).then(reload); }}><Trash2 size={14} /></button></td>
                </tr>))}</tbody></table></div>
          )}
        </Card>
      </div>
      <Card title="Новая сессия">
        <div className="az-form">
          <label className="full">Локация<input className="az-input" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="например, Силитус" /></label>
          <label>Длительность, мин<input className="az-input" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))} /></label>
          <label>Фактическая выручка<input className="az-input" value={revenue} onChange={(e) => setRevenue(e.target.value)} placeholder="12з 50с (по желанию)" /></label>
          <label className="full">Добыча: поиск предмета
            <input className="az-input" value={search} onChange={(e) => void lookup(e.target.value)} placeholder="название предмета (английское)" />
          </label>
          {found.length > 0 && <div className="full az-list">{found.map((f) => <button key={f.itemId} type="button" className="az-btn sm" style={{ justifyContent: 'flex-start' }} onClick={() => { setPicked((p) => p.some((x) => x.itemId === f.itemId) ? p : [...p, { ...f, qty: 1 }]); setFound([]); setSearch(''); }}>+ {f.name}</button>)}</div>}
          {picked.map((p) => (
            <div key={p.itemId} className="full" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span style={{ flex: 1 }}>{p.name}</span>
              <input className="az-input" style={{ width: 80 }} inputMode="numeric" value={p.qty} onChange={(e) => setPicked((list) => list.map((x) => x.itemId === p.itemId ? { ...x, qty: Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1) } : x))} />
              <button className="az-iconbtn" onClick={() => setPicked((list) => list.filter((x) => x.itemId !== p.itemId))}><Trash2 size={14} /></button>
            </div>
          ))}
          <label className="full">Заметка<input className="az-input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <label className="az-check full"><input type="checkbox" checked={toLedger} onChange={(e) => setToLedger(e.target.checked)} />добавить добычу в инвентарь (журнал портфеля, с нулевой себестоимостью)</label>
          <button className="az-btn primary full" disabled={!location.trim() || !Number(minutes)} onClick={() => void save()}>Сохранить сессию</button>
        </div>
        {message && <p className="az-note">{message}</p>}
        <p className="az-note">Рынок цены добычи — оценка по снимку, за вычетом комиссии. Автоматического фарма и чтения игры нет: все данные вводите вы.</p>
      </Card>
    </div>
  );
}

