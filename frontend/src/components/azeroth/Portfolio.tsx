'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';

import { azeroth, formatDateTime, formatCount, LEDGER_LABELS, parseCopper, type PortfolioView, type Status } from '@/lib/azeroth';
import { Banner, Card, Empty, ItemCell, Kpi, Money, useLoad } from './ui';
import { ItemPicker, type PickedItem } from './ItemPicker';

const TYPES = ['buy', 'sell', 'loot', 'expense', 'fee', 'deposit_lost'] as const;
const NEEDS_ITEM = new Set(['buy', 'sell', 'loot']);
const NEEDS_TOTAL = new Set(['buy', 'sell', 'expense', 'fee', 'deposit_lost']);

export function Portfolio({ status, onChanged }: { status: Status | undefined; onChanged: () => void }) {
  const { data, error, reload } = useLoad<PortfolioView>(() => azeroth.get('/portfolio'), [status?.snapshotTs]);
  const [type, setType] = useState<(typeof TYPES)[number]>('buy');
  const [item, setItem] = useState<PickedItem>();
  const [qty, setQty] = useState('');
  const [total, setTotal] = useState('');
  const [fee, setFee] = useState('');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState<'journal' | 'positions' | 'paper'>('journal');

  const done = () => { reload(); onChanged(); };
  const submit = async () => {
    setMessage('');
    const totalCopper = total.trim() ? parseCopper(total) : null;
    const feeCopper = fee.trim() ? parseCopper(fee) : null;
    if ((total.trim() && totalCopper === null) || (fee.trim() && feeCopper === null)) { setMessage('Сумма: например «12з 50с» или число в медных.'); return; }
    try {
      await azeroth.post('/ledger', { type, itemId: item?.itemId, qty: qty ? Number(qty) : undefined, totalCopper: totalCopper ?? undefined, feeCopper: type === 'sell' ? feeCopper ?? undefined : undefined, note: note || undefined });
      setItem(undefined); setQty(''); setTotal(''); setFee(''); setNote(''); setMessage('Записано.'); done();
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Ошибка'); }
  };

  if (!data) return error ? <p className="az-error">{error}</p> : <Empty busy>Загружаю портфель…</Empty>;
  const r = data.realized;

  return (
    <div>
      {data.cash === null && <Banner>Наличные не введены (вкладка «Персонаж»): остаток денег и капитал неизвестны. Журнал при этом ведётся.</Banner>}
      <div className="az-grid az-kpis">
        <Kpi label="Наличные" value={<Money value={data.cash} />} hint="введённая сумма + движения журнала" />
        <Kpi label="Инвентарь по рынку" value={<Money value={data.inventoryValue} />} hint={`оценено ${data.inventoryValued} из ${data.inventoryItems} позиций`} />
        <Kpi label="Реализованная прибыль" value={<Money value={r.net} signed />} hint={`продажи ${formatCopper0(r.sellProfit)} − расходы и потери`} />
        <Kpi label="Потенциал (не реализован)" value={<Money value={data.potentialProfit} signed />} hint="только непроданное с известной ценой" />
      </div>
      {data.warnings.length > 0 && <Banner>{data.warnings.slice(0, 4).map((w, i) => <div key={i}>{w}</div>)}</Banner>}
      <div className="az-sections"><div className="az-seg">
        <button className={tab === 'journal' ? 'on' : ''} onClick={() => setTab('journal')}>Журнал</button>
        <button className={tab === 'positions' ? 'on' : ''} onClick={() => setTab('positions')}>Позиции</button>
        <button className={tab === 'paper' ? 'on' : ''} onClick={() => setTab('paper')}>Бумажные сделки ({data.simulations.length})</button>
      </div></div>

      {tab === 'journal' && (
        <div className="az-grid az-two">
          <Card title="Записи">
            {data.entries.length === 0 ? <Empty>Журнал пуст. Записывайте покупки, продажи, добычу, расходы, комиссии и потерянные залоги.</Empty> : (
              <div className="az-table-wrap" style={{ maxHeight: 520, overflowY: 'auto' }}><table className="az-table"><thead><tr><th className="l">Когда</th><th className="l">Тип</th><th className="l">Предмет</th><th>Шт.</th><th>Сумма</th><th>Результат</th><th /></tr></thead>
                <tbody>{data.entries.map((e) => (
                  <tr key={e.id}>
                    <td className="l dim">{formatDateTime(e.ts)}</td><td className="l">{LEDGER_LABELS[e.type] ?? e.type}</td>
                    <td className="l">{e.itemId ? (data.positions.find((p) => p.itemId === e.itemId)?.name ?? `#${e.itemId}`) : (e.note ?? '—')}</td>
                    <td>{e.qty ?? ''}</td><td><Money value={e.totalCopper} /></td>
                    <td>{e.type === 'sell' ? <Money value={e.profit ?? null} signed /> : ''}</td>
                    <td><button className="az-iconbtn" title="Удалить запись" onClick={() => { if (confirm('Удалить запись журнала? Инвентарь и прибыль пересчитаются.')) void azeroth.del(`/ledger/${e.id}`).then(done); }}><Trash2 size={14} /></button></td>
                  </tr>))}</tbody></table></div>
            )}
            <p className="az-note">{data.note}</p>
          </Card>
          <Card title="Новая запись">
            <div className="az-form">
              <label className="full">Тип<select className="az-select" value={type} onChange={(e) => setType(e.target.value as (typeof TYPES)[number])}>{TYPES.map((t) => <option key={t} value={t}>{LEDGER_LABELS[t]}</option>)}</select></label>
              {NEEDS_ITEM.has(type) && <><label className="full">Предмет<ItemPicker value={item} onChange={setItem} /></label><label>Количество<input className="az-input" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))} /></label></>}
              {NEEDS_TOTAL.has(type) && <label>{type === 'buy' ? 'Потрачено всего' : type === 'sell' ? 'Выручка до комиссии' : 'Сумма'}<input className="az-input" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="12з 50с" /></label>}
              {type === 'sell' && <label>Комиссия (если известна)<input className="az-input" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="по умолчанию 5 %" /></label>}
              <label className="full">Заметка<input className="az-input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
              <button className="az-btn primary full" onClick={() => void submit()}>Записать</button>
            </div>
            {message && <p className="az-note">{message}</p>}
            <p className="az-note">Это ваш личный журнал: сервис ничего не покупает и не продаёт. Добыча записывается с нулевой себестоимостью. Изготовление в журнал пока не вводится: записывайте покупку реагентов и продажу готового товара — прибыль по проданным единицам посчитается.</p>
          </Card>
        </div>
      )}

      {tab === 'positions' && (
        data.positions.length === 0 ? <Empty>Позиций нет.</Empty> : (
          <div className="az-table-wrap"><table className="az-table"><thead><tr><th className="l">Предмет</th><th>Шт.</th><th>Себестоимость</th><th>Цена (нетто)</th><th>Стоимость</th><th>Потенциал</th><th className="l">Оценка</th></tr></thead>
            <tbody>{data.positions.map((p) => (
              <tr key={p.itemId}><td className="l"><ItemCell name={p.name} icon={p.icon} /></td><td>{formatCount(p.qty)}</td>
                <td className="dim">{p.knownQty ? <Money value={p.basisKnown} /> : '—'}{p.unknownQty ? ` (+${p.unknownQty} без цены)` : ''}</td>
                <td><Money value={p.unitNet} /></td><td><Money value={p.valueNet} /></td><td><Money value={p.potentialProfit} signed /></td><td className="l dim">{p.valuation}</td></tr>))}</tbody></table></div>
        )
      )}

      {tab === 'paper' && <Paper data={data} onChanged={done} />}
    </div>
  );
}

const formatCopper0 = (v: number) => (v < 0 ? '−' : '') + Math.abs(v).toLocaleString('ru-RU') + ' м';

function Paper({ data, onChanged }: { data: PortfolioView; onChanged: () => void }) {
  const [message, setMessage] = useState('');
  const act = async (fn: () => Promise<unknown>) => { setMessage(''); try { await fn(); onChanged(); } catch (e) { setMessage(e instanceof Error ? e.message : 'Ошибка'); } };
  return (
    <div>
      <Banner>Бумажные сделки — тренировка: позиция записывается по стакану заявок, но ничего не покупается и не попадает в журнал и реализованную прибыль. Новые создаются кнопкой «Симуляция» на вкладке «Возможности».</Banner>
      {data.simulations.length === 0 ? <Empty>Бумажных позиций нет.</Empty> : (
        <div className="az-table-wrap"><table className="az-table"><thead><tr><th className="l">Позиция</th><th className="l">Статус</th><th>Вход</th><th>Выход сегодня (нетто)</th><th>Результат</th><th /></tr></thead>
          <tbody>{data.simulations.map((s) => (
            <tr key={s.id}><td className="l">{s.title}</td><td className="l dim">{s.status === 'open' ? 'открыта' : 'закрыта'}</td><td><Money value={s.entryCost} /></td>
              <td>{s.status === 'open' ? (s.mark?.ok ? <Money value={s.mark.exitNet} /> : <span className="dim" title={s.mark?.reason}>нет оценки</span>) : <Money value={s.exitNet} />}</td>
              <td>{s.status === 'open' ? (s.mark?.ok ? <Money value={s.mark.pnl} signed /> : '—') : <Money value={(s.exitNet ?? 0) - s.entryCost} signed />}</td>
              <td style={{ whiteSpace: 'nowrap' }}>
                {s.status === 'open' && <button className="az-btn sm" disabled={!s.mark?.ok} onClick={() => void act(() => azeroth.post(`/simulations/${s.id}/close`))}>Закрыть</button>}{' '}
                <button className="az-iconbtn" title="Удалить" onClick={() => void act(() => azeroth.del(`/simulations/${s.id}`))}><Trash2 size={14} /></button></td></tr>))}</tbody></table></div>
      )}
      {message && <p className="az-error">{message}</p>}
    </div>
  );
}
