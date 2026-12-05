'use client';

import { useEffect, useState } from 'react';

import { azeroth, formatBps, formatDateTime, type SettingsView, type Status } from '@/lib/azeroth';
import { Banner, Card, Empty, useLoad } from './ui';
import { ItemPicker, type PickedItem } from './ItemPicker';

const NUMBERS: [string, string, string][] = [
  ['ahFeeBps', 'Комиссия аукциона, б.п.', '500 = 5 %. Данные сообщества, в игре не подтверждены.'],
  ['depositBps', 'Залог, б.п. от цены вендора', '6000 = 60 % за 24 ч, возвращается при продаже.'],
  ['staleAfterMinutes', 'Данные устарели через, мин', 'после этого живые сигналы отключаются'],
  ['agingAfterMinutes', 'Данные стареют через, мин', 'предупреждение'],
  ['minSold24', 'Мин. продаж/сут (оценка)', 'ниже — товар считается неликвидным'],
  ['minListed', 'Мин. предложение, шт.', 'ниже — товар считается неликвидным'],
  ['maxVolumeShareBps', 'Доля суточного объёма на партию, б.п.', '1000 = 10 %'],
  ['ttlDays', 'Срок хранения рыночных данных, дн.', 'не больше 30'],
];

interface Verification { ranking: { house: number; label: string; shareBps: number; hits: number; compared: number }[]; best: number | null; current: number; confirmsCurrent: boolean; items: number; note: string }

export function Settings({ status, onChanged }: { status: Status | undefined; onChanged: () => void }) {
  const { data, error, reload } = useLoad<SettingsView>(() => azeroth.get('/settings'), []);
  const [house, setHouse] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [rows, setRows] = useState<{ item?: PickedItem; price: string }[]>([{ price: '' }, { price: '' }, { price: '' }]);
  const [result, setResult] = useState<Verification>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!data) return;
    setHouse(String(data.settings.house));
    setValues(Object.fromEntries(NUMBERS.map(([k]) => [k, String(data.settings[k] ?? '')])));
  }, [data]);

  if (!data) return error ? <p className="az-error">{error}</p> : <Empty busy>Загружаю настройки…</Empty>;
  const s = data.settings as Record<string, unknown>;

  const save = async (patch: Record<string, unknown>, ok = 'Сохранено.') => {
    setMessage('');
    try { await azeroth.put('/settings', patch); setMessage(ok); reload(); onChanged(); } catch (e) { setMessage(e instanceof Error ? e.message : 'Ошибка'); }
  };
  const verify = async () => {
    setBusy(true); setMessage(''); setResult(undefined);
    try {
      const entries = rows.filter((r) => r.item && Number(r.price)).map((r) => ({ itemId: r.item!.itemId, observedMin: Number(r.price) }));
      setResult(await azeroth.post<Verification>('/verify', { entries }));
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Ошибка'); } finally { setBusy(false); }
  };

  return (
    <div className="az-grid az-two">
      <div className="az-grid">
        <Card title="Аукцион (рынок)">
          <p style={{ margin: 0 }}>Регион <b>{String(s.region).toUpperCase()}</b>, дом <b>{String(s.house)}</b> — {s.houseVerified ? <span className="gain">подтверждён вручную</span> : <span className="gold">предварительный (не сверен с игрой)</span>}</p>
          <p className="az-note">Ожидаемый рынок: {status?.expectedMarket ?? 'EU Roleplay, Орда'}. Номер определён по данным агрегаторов; сверьте его ниже по ценам в игре.</p>
          <div className="az-form">
            <label>Номер аукциона<input className="az-input" inputMode="numeric" value={house} onChange={(e) => setHouse(e.target.value.replace(/\D/g, ''))} /></label>
            <label>Регион<select className="az-select" value={String(s.region)} onChange={(e) => void save({ region: e.target.value })}><option value="eu">EU</option><option value="us">US</option></select></label>
            <button className="az-btn" disabled={!house || Number(house) === s.house} onClick={() => void save({ house: Number(house) }, 'Номер изменён, данные перезагружаются.')}>Сменить номер</button>
          </div>
          <label className="az-check" style={{ marginTop: 8 }}><input type="checkbox" checked={Boolean(s.houseVerified)} onChange={(e) => void save({ houseVerified: e.target.checked })} />отметить аукцион как подтверждённый</label>
        </Card>
        <Card title="Ручная сверка цен с игрой">
          <p className="az-note" style={{ marginTop: 0 }}>Откройте аукцион в игре и впишите минимальную цену (в медных монетах) для 3–15 предметов. Сервис сравнит их с ценами всех аукционов региона и покажет, какой номер совпадает.</p>
          {rows.map((r, i) => (
            <div key={i} className="az-form" style={{ gridTemplateColumns: 'minmax(0,1fr) 150px', marginBottom: 6 }}>
              <ItemPicker value={r.item} onChange={(item) => setRows((all) => all.map((x, j) => j === i ? { ...x, item } : x))} />
              <input className="az-input" inputMode="numeric" placeholder="мин. цена, медных" value={r.price} onChange={(e) => setRows((all) => all.map((x, j) => j === i ? { ...x, price: e.target.value.replace(/\D/g, '') } : x))} />
            </div>
          ))}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="az-btn sm" onClick={() => setRows((all) => all.length < 15 ? [...all, { price: '' }] : all)}>+ строка</button>
            <button className="az-btn primary" disabled={busy || rows.filter((r) => r.item && Number(r.price)).length < 3} onClick={() => void verify()}>{busy ? 'Сверяю…' : 'Сверить'}</button>
          </div>
          {result && (
            <div style={{ marginTop: 10 }}>
              <Banner bad={!result.confirmsCurrent}>{result.confirmsCurrent ? `Текущий номер ${result.current} совпадает с вашими ценами (${formatBps(result.ranking[0]?.shareBps)}).` : result.best ? `Лучше всего совпадает номер ${result.best}, текущий — ${result.current}. Проверьте предметы и повторите, либо смените номер.` : 'Совпадений не найдено.'}</Banner>
              <ul className="az-note">{result.ranking.map((x) => <li key={x.house}>{x.label} (№ {x.house}): {x.hits} из {x.compared} · {formatBps(x.shareBps)}</li>)}</ul>
              <p className="az-note">{result.note}</p>
              {result.confirmsCurrent && !s.houseVerified && <button className="az-btn sm" onClick={() => void save({ houseVerified: true })}>Подтвердить номер {result.current}</button>}
            </div>
          )}
        </Card>
        <Card title="Правила расчёта">
          <div className="az-form">
            {NUMBERS.map(([key, label, hint]) => <label key={key} title={hint}>{label}<input className="az-input" inputMode="numeric" value={values[key] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value.replace(/\D/g, '') }))} /></label>)}
            <button className="az-btn primary" onClick={() => void save(Object.fromEntries(NUMBERS.map(([k]) => [k, Number(values[k])])))}>Сохранить правила</button>
          </div>
          {message && <p className="az-note">{message}</p>}
          <div style={{ marginTop: 8, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            {(['tkgg', 'umbral', 'foreverAh'] as const).map((src) => <label key={src} className="az-check"><input type="checkbox" checked={Boolean((s.sources as Record<string, boolean>)?.[src])} onChange={(e) => void save({ sources: { [src]: e.target.checked } })} />{src === 'tkgg' ? 'tk.gg (основной)' : src === 'umbral' ? 'Umbral Market' : 'Forever AH'}</label>)}
          </div>
        </Card>
      </div>
      <div className="az-grid">
        <Card title="Источники и хранение">
          <p className="az-credit">Данные: <a href="https://auctionhouse.tk.gg" target="_blank" rel="noreferrer">tk.gg</a> (основной), <a href="https://umbralmarket.com" target="_blank" rel="noreferrer">Umbral Market</a> (рецепты, история, сверка), <a href="https://forever-ah.com" target="_blank" rel="noreferrer">Forever AH</a> (вторичный). Игровые данные принадлежат Blizzard Entertainment. Ключи Blizzard не используются.</p>
          <p className="az-credit">Рыночные данные и производные агрегаты хранятся не дольше {status?.ttlDays ?? 30} дн. и очищаются автоматически (последняя очистка: {formatDateTime(status?.lastPurge)}). Журнал сделок, сессии и персонаж — ваши данные, они не очищаются. Подробнее — azeroth/docs/SOURCE_TERMS.md.</p>
        </Card>
        <Card title="Последние запросы к источникам">
          {status?.runs?.length ? (
            <table className="az-runs"><thead><tr><th>Время</th><th>Источник</th><th>Запрос</th><th>Статус</th><th>мс</th></tr></thead>
              <tbody>{status.runs.map((r) => <tr key={r.id}><td>{formatDateTime(r.started_at)}</td><td>{r.source}</td><td>{r.endpoint}</td><td className={r.status === 'ok' ? 'gain' : 'loss'} title={r.error ?? ''}>{r.status}{r.http_status ? ` ${r.http_status}` : ''}</td><td>{r.ms ?? ''}</td></tr>)}</tbody></table>
          ) : <Empty>Запросов пока не было.</Empty>}
        </Card>
      </div>
    </div>
  );
}
