'use client';

import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';

import { azeroth, formatCopper, formatDateTime, parseCopper, PROFESSION_LABELS, type CharacterView, type MarketList, type Position, type RecipesView } from '@/lib/azeroth';
import { Banner, Card, Empty, ItemCell, Money, useLoad } from './ui';

const PROFS = ['tailoring', 'cooking', 'skinning', 'fishing'];

export function Character({ onChanged }: { onChanged: () => void }) {
  const { data, error, reload } = useLoad<CharacterView>(() => azeroth.get('/character'), []);
  const [level, setLevel] = useState('');
  const [money, setMoney] = useState('');
  const [skills, setSkills] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!data) return;
    setLevel(data.level === null ? '' : String(data.level));
    setMoney(data.moneyBase === null ? '' : formatCopper(data.moneyBase));
    setSkills(Object.fromEntries(PROFS.map((p) => [p, data.skills[p] == null ? '' : String(data.skills[p])])));
  }, [data]);

  if (!data) return error ? <p className="az-error">{error}</p> : <Empty busy>Загружаю персонажа…</Empty>;

  const save = async () => {
    setMessage('');
    const moneyCopper = money.trim() ? parseCopper(money) : null;
    if (money.trim() && moneyCopper === null) { setMessage('Деньги: например «150з 20с 5м» или число в медных.'); return; }
    try {
      await azeroth.put('/character', {
        level: level.trim() ? Number(level) : null,
        money: moneyCopper,
        skills: Object.fromEntries(PROFS.map((p) => [p, skills[p]?.trim() ? Number(skills[p]) : null])),
      });
      setMessage('Сохранено.'); reload(); onChanged();
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Ошибка'); }
  };

  return (
    <div className="az-grid az-two">
      <div className="az-grid">
        <Card title="Персонаж">
          <p style={{ margin: '0 0 4px' }}><b style={{ fontSize: 16 }}>{data.name}</b> · {data.race} {data.class}, {data.spec}</p>
          <p className="az-note" style={{ marginTop: 0 }}>{data.market}. Значения ниже вводите вы: сервис ничего не подставляет и не читает игру.</p>
          <div className="az-form">
            <label>Уровень<input className="az-input" inputMode="numeric" value={level} onChange={(e) => setLevel(e.target.value.replace(/\D/g, ''))} placeholder="не указан" /></label>
            <label>Золото (наличные)<input className="az-input" value={money} onChange={(e) => setMoney(e.target.value)} placeholder="не указано" /></label>
            {PROFS.map((p) => <label key={p}>{PROFESSION_LABELS[p]}, навык<input className="az-input" inputMode="numeric" value={skills[p] ?? ''} onChange={(e) => setSkills((s) => ({ ...s, [p]: e.target.value.replace(/\D/g, '') }))} placeholder="не указан" /></label>)}
            <button className="az-btn primary" onClick={() => void save()}>Сохранить</button>
          </div>
          {message && <p className="az-note">{message}</p>}
          <p className="az-note">
            {data.moneyBase !== null ? <>Базовая сумма введена {formatDateTime(data.moneyBaseTs)}. Текущие наличные с учётом журнала: <Money value={data.money} />.</> : 'Деньги не введены — капитал, реализованная прибыль и размер партий считаются без них или помечаются как неизвестные.'}
          </p>
        </Card>
        <KnownRecipes known={data.knownRecipes} onChanged={() => { reload(); onChanged(); }} />
      </div>
      <Inventory positions={data.inventory as Position[]} onChanged={() => { reload(); onChanged(); }} />
    </div>
  );
}

function KnownRecipes({ known, onChanged }: { known: string[]; onChanged: () => void }) {
  const [profession, setProfession] = useState('tailoring');
  const [q, setQ] = useState('');
  const view = useLoad<RecipesView>(() => azeroth.get(`/professions/${profession}/recipes`), [profession]);
  const set = new Set(known);
  const rows = (view.data?.recipes ?? []).filter((r) => !q || r.name.toLowerCase().includes(q.toLowerCase())).slice(0, 80);
  const toggle = async (rkey: string, on: boolean) => { await azeroth.put('/character/recipes', on ? { add: [rkey] } : { remove: [rkey] }); onChanged(); };
  return (
    <Card title={`Известные рецепты (${known.length})`}>
      <div className="az-toolbar">
        <div className="az-seg">{['tailoring', 'cooking'].map((p) => <button key={p} className={profession === p ? 'on' : ''} onClick={() => setProfession(p)}>{PROFESSION_LABELS[p]}</button>)}</div>
        <input className="az-input wide" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск рецепта" />
      </div>
      {!view.data ? <Empty busy>Загружаю рецепты…</Empty> : rows.length === 0 ? <Empty>Рецептов нет (данные рецептов ещё не загружены или фильтр пуст).</Empty> : (
        <div className="az-list">{rows.map((r) => (
          <label key={r.rkey}><input type="checkbox" checked={set.has(r.rkey)} onChange={(e) => void toggle(r.rkey, e.target.checked)} /><span style={{ flex: 1 }}>{r.name}</span><span className="az-note" style={{ margin: 0 }}>навык {r.skill ?? '—'}</span></label>
        ))}</div>
      )}
      <p className="az-note">Отметьте то, что персонаж реально умеет: движок возможностей предлагает только доступные рецепты. Без отметок и навыков рецепты показываются справочно.</p>
    </Card>
  );
}

function Inventory({ positions, onChanged }: { positions: Position[]; onChanged: () => void }) {
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ itemId: number; name: string }[]>([]);
  const [item, setItem] = useState<{ itemId: number; name: string }>();
  const [qty, setQty] = useState('');
  const [basis, setBasis] = useState('');
  const [message, setMessage] = useState('');

  const lookup = async (text: string) => {
    setSearch(text);
    if (text.trim().length < 2) { setFound([]); return; }
    try { const r = await azeroth.get<MarketList>(`/market/items?q=${encodeURIComponent(text.trim())}&limit=8&sort=name&dir=asc`); setFound(r.items.map((i) => ({ itemId: i.itemId, name: i.name }))); } catch { setFound([]); }
  };
  const setQuantity = async (itemId: number, quantity: number, totalCopper?: number | null) => {
    try { await azeroth.post('/inventory/set', { itemId, qty: quantity, totalCopper: totalCopper ?? undefined }); setMessage('Инвентарь обновлён (запись «корректировка» в журнале).'); onChanged(); } catch (e) { setMessage(e instanceof Error ? e.message : 'Ошибка'); }
  };

  return (
    <Card title="Инвентарь">
      {positions.length === 0 ? <Empty>Инвентарь пуст: он собирается из журнала (покупки, добыча, изготовление) и ручных корректировок.</Empty> : (
        <div className="az-table-wrap"><table className="az-table"><thead><tr><th className="l">Предмет</th><th>Шт.</th><th>Себестоимость</th><th /></tr></thead>
          <tbody>{positions.map((p) => (
            <tr key={p.itemId}><td className="l"><ItemCell name={p.name} /></td><td>{p.qty}</td>
              <td className="dim">{p.unknownQty ? `${formatCopper(p.basisKnown)} (+${p.unknownQty} шт. без цены)` : formatCopper(p.basisKnown)}</td>
              <td><button className="az-iconbtn" title="Обнулить количество" onClick={() => { if (confirm(`Убрать «${p.name}» из инвентаря?`)) void setQuantity(p.itemId, 0); }}><Trash2 size={14} /></button></td></tr>))}</tbody></table></div>
      )}
      <h3 style={{ marginTop: 14 }}>Задать количество вручную</h3>
      <div className="az-form">
        <label className="full">Предмет<input className="az-input" value={item ? item.name : search} onChange={(e) => { setItem(undefined); void lookup(e.target.value); }} placeholder="название (английское)" /></label>
        {!item && found.length > 0 && <div className="full az-list">{found.map((f) => <button key={f.itemId} type="button" className="az-btn sm" style={{ justifyContent: 'flex-start' }} onClick={() => { setItem(f); setFound([]); }}>{f.name}</button>)}</div>}
        <label>Сколько всего<input className="az-input" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))} /></label>
        <label>Стоимость добавленного (если знаете)<input className="az-input" value={basis} onChange={(e) => setBasis(e.target.value)} placeholder="неизвестна" /></label>
        <button className="az-btn primary" disabled={!item || qty === ''} onClick={() => { const cost = basis.trim() ? parseCopper(basis) : null; if (basis.trim() && cost === null) { setMessage('Стоимость: например «5з 20с».'); return; } void setQuantity(item!.itemId, Number(qty), cost).then(() => { setItem(undefined); setQty(''); setBasis(''); setSearch(''); }); }}>Применить</button>
      </div>
      {message && <p className="az-note">{message}</p>}
      <Banner>Единицы, добавленные без стоимости, не участвуют в реализованной прибыли: иначе пришлось бы придумывать себестоимость.</Banner>
    </Card>
  );
}
