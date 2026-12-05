'use client';

import { azeroth, formatAge, formatBps, formatCopper, formatCount, formatDateTime, KIND_LABELS, type OverviewView, type Status } from '@/lib/azeroth';
import { Banner, Card, Empty, Kpi, LineChart, Money, useLoad } from './ui';

const nowSec = () => Math.floor(Date.now() / 1000);

export function Overview({ status, go }: { status: Status | undefined; go: (tab: string) => void }) {
  const { data, error } = useLoad<OverviewView>(() => azeroth.get('/overview'), [status?.snapshotTs], { every: 120_000 });
  if (!data) return error ? <p className="az-error">{error}</p> : <Empty busy>Считаю обзор…</Empty>;
  const { capital: c, dynamics: dyn, opportunities: op, status: st } = data;
  const now = st.now ?? nowSec();
  const equityPoints = dyn.equity.length ? dyn.equity.map((p) => ({ x: p.ts, y: p.equity })) : dyn.cash.filter((p) => p.cash !== null).map((p) => ({ x: p.ts, y: p.cash }));

  return (
    <div>
      {c.cash === null && <Banner>Начальный капитал не введён. Укажите золото персонажа на вкладке «Персонаж» — без него капитал и реализованная прибыль не считаются, значения не выдумываются.</Banner>}
      <div className="az-grid az-kpis">
        <Kpi label="Капитал (наличные + инвентарь)" value={<Money value={c.equity} />} hint={c.cash === null ? 'нужны наличные' : `наличные ${formatCopper(c.cash)}`} />
        <Kpi label="Стоимость инвентаря" value={<Money value={c.inventoryValue} />} hint={`${formatCount(c.inventoryItems)} позиций, по рынку за вычетом комиссии`} />
        <Kpi label="Реализованная прибыль" value={<Money value={c.realizedNet} signed />} hint="только проданные единицы" />
        <Kpi label="Потенциальная прибыль" value={<Money value={c.potentialProfit} signed />} hint="непроданное, не реализовано" />
        <Kpi label="Рынок" value={st.market} hint={`${st.houseVerified ? 'аукцион подтверждён' : 'аукцион предварительный'} · ${formatAge(st.snapshotTs, now)}`} />
      </div>
      <div className="az-grid az-two">
        <Card title="Динамика капитала">
          {equityPoints.length > 1 ? <LineChart series={[{ name: 'Капитал', points: equityPoints }]} height={170} /> : <Empty>Точки капитала появляются, когда вы вводите деньги и записи журнала. Пока их {equityPoints.length}.</Empty>}
        </Card>
        <Card title="Лучшие возможности">
          {!op.enabled ? <p className="az-note" style={{ margin: 0, color: 'var(--az-loss)' }}>{op.reason ?? 'Сигналы отключены.'}</p>
            : op.top.length === 0 ? <p className="az-note" style={{ margin: 0 }}>Пока нет предложений с положительной прибылью по стакану{op.needsBooks ? `; загружаю стаканы (${op.needsBooks} в очереди)` : ''}.</p>
            : <div style={{ display: 'grid', gap: 8 }}>{op.top.map((o) => (
              <button key={o.id} className="az-btn" style={{ justifyContent: 'space-between', height: 'auto', padding: '7px 10px', textAlign: 'left' }} onClick={() => go('opportunities')}>
                <span><span className="az-kind">{KIND_LABELS[o.kind] ?? o.kind}</span> <b>{o.title}</b></span>
                <span><Money value={o.profitCopper} signed /> · {formatBps(o.roiBps)}</span>
              </button>))}</div>}
          <p className="az-note">Это алгоритмические оценки по снимку рынка, а не гарантированная прибыль. Всего предложений: {op.total}. Бумажных позиций открыто: {data.simulations}.</p>
        </Card>
      </div>
      <div className="az-grid az-two" style={{ marginTop: 12 }}>
        <Card title="Состояние данных">
          <dl className="az-facts">
            <div><dt>Свежесть</dt><dd className={st.freshness.state === 'fresh' ? 'gain' : st.freshness.state === 'aging' ? 'gold' : 'loss'}>{st.freshness.message}</dd></div>
            <div><dt>Снимок</dt><dd>{formatDateTime(st.snapshotTs)}</dd></div>
            <div><dt>Предметов</dt><dd>{formatCount(st.items)}</dd></div>
            <div><dt>Рецептов</dt><dd>{formatCount(st.recipes)}</dd></div>
            <div><dt>Стаканов в кэше</dt><dd>{formatCount(st.booksCached)}</dd></div>
            <div><dt>Хранение</dt><dd>{st.ttlDays} дн.</dd></div>
          </dl>
          {st.lastError && <p className="az-error">Последняя ошибка: {st.lastError}</p>}
        </Card>
        <Card title="Персонаж">
          <p style={{ margin: 0 }}><b>{data.character.name}</b> · {data.character.race} {data.character.class}, {data.character.spec}</p>
          <p className="az-note">{data.character.market}. Уровень: {data.character.level ?? 'не указан'}. Навыки: {Object.values(data.character.skills).some((v) => v !== null) ? 'введены' : 'не введены'}; известных рецептов: {data.character.knownRecipes.length}.</p>
          <button className="az-btn sm" onClick={() => go('character')}>Заполнить персонажа</button>
        </Card>
      </div>
    </div>
  );
}
