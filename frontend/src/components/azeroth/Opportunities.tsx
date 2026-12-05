'use client';

import { useState } from 'react';
import { Copy, Download, FileText, FlaskConical, Share2 } from 'lucide-react';

import { azeroth, formatBps, formatCount, KIND_LABELS, query, type OpportunitiesResult, type Opportunity, type Status } from '@/lib/azeroth';
import { copyText, downloadText, opportunitiesHtml, opportunitiesMarkdown, opportunitiesText, printHtml, shareText } from '@/lib/azerothShare';
import { Banner, Empty, Money, useLoad } from './ui';

const KINDS: [string, string][] = [['', 'Все'], ['recipe,chain', 'Рецепты'], ['undervalued', 'Дешевле истории'], ['resale', 'Перепродажа'], ['vendor_flip', 'Вендор']];

export function Opportunities({ status, go }: { status: Status | undefined; go: (tab: string) => void }) {
  const [kind, setKind] = useState('');
  const [ignoreCapital, setIgnoreCapital] = useState(false);
  const [message, setMessage] = useState('');
  const { data, error, loading, reload } = useLoad<OpportunitiesResult>(() => azeroth.get(`/opportunities${query({ kind, ignoreCapital })}`), [kind, ignoreCapital, status?.snapshotTs, status?.booksCached], { every: 90_000 });

  const simulate = async (o: Opportunity) => {
    try { await azeroth.post('/simulations', { opportunityId: o.id }); setMessage(`«${o.title}» записана в бумажный портфель. Ничего не куплено.`); } catch (e) { setMessage(e instanceof Error ? e.message : 'Ошибка'); }
  };

  const act = async (what: 'copy' | 'share' | 'pdf' | 'md', list: Opportunity[]) => {
    try {
      if (what === 'copy') { await copyText(opportunitiesText(list)); setMessage(list.length === 1 ? 'Скопировано в буфер.' : `Скопировано предложений: ${list.length}.`); }
      else if (what === 'share') { const r = await shareText(list.length === 1 ? list[0].title : 'Azeroth Capital — возможности', opportunitiesText(list)); setMessage(r === 'copied' ? 'Поделиться здесь нельзя — текст скопирован в буфер.' : 'Готово.'); }
      else if (what === 'pdf') { printHtml(opportunitiesHtml(list)); setMessage('В окне печати выберите «Сохранить как PDF».'); }
      else { downloadText(list.length === 1 ? 'azeroth-opportunity.md' : 'azeroth-opportunities.md', opportunitiesMarkdown(list)); setMessage('Файл .md сохранён.'); }
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Ошибка'); }
  };
  const bar = (list: Opportunity[]) => (<>
    <button className="az-btn sm" onClick={() => void act('copy', list)} title="Скопировать текстом"><Copy size={13} /> Копировать</button>
    <button className="az-btn sm" onClick={() => void act('pdf', list)} title="Печать → Сохранить как PDF"><FileText size={13} /> PDF</button>
    <button className="az-btn sm" onClick={() => void act('share', list)} title="Поделиться"><Share2 size={13} /> Поделиться</button>
    <button className="az-btn sm" onClick={() => void act('md', list)} title="Скачать Markdown"><Download size={13} /> .md</button>
  </>);

  return (
    <div>
      <div className="az-toolbar">
        <div className="az-seg">{KINDS.map(([v, l]) => <button key={v} className={kind === v ? 'on' : ''} onClick={() => setKind(v)}>{l}</button>)}</div>
        <label className="az-check"><input type="checkbox" checked={ignoreCapital} onChange={(e) => setIgnoreCapital(e.target.checked)} />не ограничивать моим капиталом</label>
        <button className="az-btn sm" onClick={() => void azeroth.post('/prepare').then(reload)} title="Догрузить стаканы заявок для кандидатов">Догрузить стаканы</button>
        {data?.items?.length ? <span className="az-bar">{bar(data.items)}<small className="az-note">весь список</small></span> : null}
        {loading && <span className="az-note">считаю…</span>}
      </div>
      {error && <p className="az-error">{error}</p>}
      {message && <Banner>{message}</Banner>}
      {!data ? <Empty busy>Ищу возможности…</Empty> : !data.enabled ? <Banner bad>{data.reason} Живые сигналы отключены, пока данные не обновятся.</Banner> : (
        <>
          {!data.characterReady && <Banner>Навыки и рецепты персонажа не введены — рецептные предложения показаны справочно, без проверки, что их можно сделать. Заполните вкладку «Персонаж».</Banner>}
          {!data.capitalKnown && <Banner>Капитал не указан: размер партии ограничен только объёмом рынка.</Banner>}
          {data.items.length === 0 ? (
            <Empty>Предложений с положительной прибылью по стакану пока нет.{data.needsBooks.length ? ` Загружаю стаканы заявок для ${data.needsBooks.length} кандидатов — это занимает время из-за лимитов источника.` : ''}</Empty>
          ) : (
            <div className="az-opps">
              {data.items.map((o) => (
                <article key={o.id} className="az-opp">
                  <div className="az-opp-head"><span className="az-kind">{KIND_LABELS[o.kind] ?? o.kind}</span><h4>{o.title}</h4>
                    {o.eligibility && o.eligibility.state !== 'known' && <span className="az-flag" title={o.eligibility.note}>{o.eligibility.state === 'unknown_character' ? 'персонаж не указан' : o.eligibility.note}</span>}
                    {o.precision === 'screen' && <span className="az-flag">грубая оценка</span>}
                  </div>
                  <div className="az-opp-nums">
                    <div><small>Нужен капитал</small><b><Money value={o.capitalCopper} /></b></div>
                    <div><small>Прибыль (оценка)</small><b><Money value={o.profitCopper} signed /></b></div>
                    <div><small>Рентабельность</small><b>{formatBps(o.roiBps)}</b></div>
                    <div><small>Партия</small><b>{formatCount(o.count)} → {formatCount(o.outputUnits)} шт.</b></div>
                    <div><small>Продажи/сут ≈</small><b>{o.soldPerDay === null ? '—' : `≥ ${formatCount(o.soldPerDay)}`}</b></div>
                    <div><small>Глубина (+5 %)</small><b>{formatCount(o.depth?.unitsWithin5pct ?? null)}</b></div>
                    <div><small>Комиссия + залог</small><b><Money value={o.feeCopper + o.depositLossCopper} /></b></div>
                  </div>
                  <p style={{ margin: 0, lineHeight: 1.5 }}>{o.explanation}</p>
                  <details><summary>Шаги и риски</summary>
                    <ol>{o.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                    <ul className="risks">{o.risks.map((r, i) => <li key={i}>{r}</li>)}</ul>
                  </details>
                  <div className="az-opp-actions">
                    <button className="az-btn sm" onClick={() => void simulate(o)} title="Записать позицию в бумажный портфель: ничего не покупается"><FlaskConical size={13} /> Симуляция</button>
                    {bar([o])}
                    {o.itemId && <button className="az-btn sm" onClick={() => go('market')}>К рынку</button>}
                  </div>
                </article>
              ))}
            </div>
          )}
          {data.skipped.length > 0 && <details style={{ marginTop: 12 }}><summary className="az-note">Отброшено движком ({data.skipped.length})</summary><ul className="az-note">{data.skipped.slice(0, 20).map((s) => <li key={s.id}><b>{s.title}:</b> {s.reason}</li>)}</ul></details>}
          <p className="az-note">Расчёт детерминированный и идёт по стаканам заявок: комиссия {formatBps(data.rules.feeBps)}, залог {formatBps(data.rules.depositBps)} от цены вендора, партия не больше {formatBps(data.rules.maxVolumeShareBps)} оценочного суточного объёма. Исчезновение лота не считается продажей, объём — нижняя оценка. Это не гарантия прибыли.</p>
        </>
      )}
    </div>
  );
}
