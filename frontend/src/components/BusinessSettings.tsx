'use client';

import { useCallback, useEffect, useState } from 'react';
import { Briefcase, Plus, Trash2 } from 'lucide-react';

import { api } from '@/lib/api';
import { DAY_NAMES, hoursToRows, rowsToIntervals, type HoursRow } from '@/lib/business';
import type { BusinessAudience, BusinessAway, BusinessGreeting, BusinessState } from '@/lib/types';

const AUDIENCES: [BusinessAudience, string][] = [['all', 'Всем'], ['new', 'Только новым чатам'], ['existing', 'Только существующим чатам'], ['contacts', 'Только контактам'], ['nonContacts', 'Только не из контактов'], ['custom', 'Особый список (меняется в Telegram)']];

const toLocalInput = (unix?: number) => unix ? new Date(unix * 1000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
const fromLocalInput = (value: string) => value ? Math.floor(new Date(value).getTime() / 1000) : undefined;

/** Telegram Business: quick replies, away/greeting messages, opening hours. Needs Premium. */
export function BusinessSettings() {
  const [state, setState] = useState<BusinessState>();
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [away, setAway] = useState<BusinessAway>();
  const [greeting, setGreeting] = useState<BusinessGreeting>();
  const [hoursOn, setHoursOn] = useState(false);
  const [zone, setZone] = useState('');
  const [rows, setRows] = useState<HoursRow[]>([]);
  const [name, setName] = useState('');
  const [text, setText] = useState('');

  const load = useCallback(async () => {
    try {
      const next = await api.business();
      setState(next); setAway(next.away); setGreeting(next.greeting);
      setHoursOn(next.openingHours.enabled); setZone(next.openingHours.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone);
      setRows(hoursToRows(next.openingHours)); setError('');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Не удалось загрузить настройки Business.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setError(''); setNote('');
    try { await action(); setNote(done); await load(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Не получилось.'); }
  };

  if (!state) return <section className="settings-card">{error ? <p className="biz-error">{error}</p> : <p className="biz-hint">Загружаю…</p>}</section>;
  if (!state.isPremium) {
    return <section className="settings-card"><div className="settings-card-heading"><Briefcase size={18} /><div><h2>Telegram Business</h2><p>Быстрые ответы, автоответчик, приветствие и часы работы доступны только с Telegram Premium. У этого аккаунта Premium не обнаружен.</p></div></div></section>;
  }
  const shortcuts = state.shortcuts;
  const shortcutSelect = (value: number | undefined, onChange: (id: number | undefined) => void) => (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)}>
      <option value="">— выберите быстрый ответ —</option>
      {shortcuts.map((s) => <option key={s.id} value={s.id}>/{s.name}</option>)}
    </select>
  );
  const audienceSelect = (value: BusinessAudience, onChange: (a: BusinessAudience) => void) => (
    <select value={value} onChange={(e) => onChange(e.target.value as BusinessAudience)}>
      {AUDIENCES.map(([v, l]) => <option key={v} value={v} disabled={v === 'custom' && value !== 'custom'}>{l}</option>)}
    </select>
  );

  return (
    <>
      {error && <p className="biz-error" role="alert">{error}</p>}
      {note && <p className="biz-note">{note}</p>}

      <section className="settings-card biz">
        <div className="settings-card-heading"><Briefcase size={18} /><div><h2>Быстрые ответы</h2><p>Заготовки Telegram: в чате кнопка «⚡» вставляет текст или отправляет весь ответ сразу. Они же нужны автоответчику и приветствию.</p></div></div>
        <ul className="biz-list">
          {shortcuts.length === 0 && <li className="biz-hint">Пока нет ни одного быстрого ответа.</li>}
          {shortcuts.map((s) => (
            <li key={s.id}><b>/{s.name}</b><span>{s.text ?? (s.hasMedia ? 'Вложение' : '')}{s.messageCount > 1 ? ` · ещё ${s.messageCount - 1}` : ''}</span>
              <button type="button" title="Удалить" aria-label={`Удалить ${s.name}`} onClick={() => { if (confirm(`Удалить быстрый ответ «${s.name}»?`)) void run(() => api.deleteQuickReply(s.id), 'Удалено.'); }}><Trash2 size={14} /></button></li>
          ))}
        </ul>
        <form className="biz-form" onSubmit={(e) => { e.preventDefault(); void run(() => api.addQuickReply(name, text).then(() => { setName(''); setText(''); }), 'Быстрый ответ добавлен.'); }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Короткое имя, например цена" aria-label="Имя быстрого ответа" />
          <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Текст ответа" rows={2} aria-label="Текст быстрого ответа" />
          <button type="submit" disabled={!name.trim() || !text.trim()}><Plus size={14} /> Добавить</button>
        </form>
      </section>

      {away && <section className="settings-card biz">
        <div className="settings-card-heading"><Briefcase size={18} /><div><h2>Автоответчик</h2><p>Отвечает клиентам, когда вас нет.</p></div></div>
        <label className="biz-check"><input type="checkbox" checked={away.enabled} onChange={(e) => setAway({ ...away, enabled: e.target.checked })} /> Включить</label>
        {away.enabled && <div className="biz-grid">
          <label>Ответ{shortcutSelect(away.shortcutID, (id) => setAway({ ...away, shortcutID: id }))}</label>
          <label>Кому{audienceSelect(away.audience, (audience) => setAway({ ...away, audience }))}</label>
          <label>Когда
            <select value={away.schedule} onChange={(e) => setAway({ ...away, schedule: e.target.value as BusinessAway['schedule'] })}>
              <option value="always">Всегда</option><option value="outsideHours">Вне часов работы</option><option value="custom">В указанный период</option>
            </select></label>
          {away.schedule === 'custom' && <><label>С<input type="datetime-local" value={toLocalInput(away.startDate)} onChange={(e) => setAway({ ...away, startDate: fromLocalInput(e.target.value) })} /></label>
            <label>До<input type="datetime-local" value={toLocalInput(away.endDate)} onChange={(e) => setAway({ ...away, endDate: fromLocalInput(e.target.value) })} /></label></>}
          <label className="biz-check"><input type="checkbox" checked={away.offlineOnly} onChange={(e) => setAway({ ...away, offlineOnly: e.target.checked })} /> Только когда я не в сети</label>
        </div>}
        <button type="button" className="biz-save" onClick={() => void run(() => api.saveBusinessAway(away), 'Автоответчик сохранён.')}>Сохранить</button>
      </section>}

      {greeting && <section className="settings-card biz">
        <div className="settings-card-heading"><Briefcase size={18} /><div><h2>Приветствие</h2><p>Первое сообщение новому клиенту, а также тому, кто давно не писал.</p></div></div>
        <label className="biz-check"><input type="checkbox" checked={greeting.enabled} onChange={(e) => setGreeting({ ...greeting, enabled: e.target.checked })} /> Включить</label>
        {greeting.enabled && <div className="biz-grid">
          <label>Ответ{shortcutSelect(greeting.shortcutID, (id) => setGreeting({ ...greeting, shortcutID: id }))}</label>
          <label>Кому{audienceSelect(greeting.audience, (audience) => setGreeting({ ...greeting, audience }))}</label>
          <label>Повторять после тишины
            <select value={greeting.inactivityDays} onChange={(e) => setGreeting({ ...greeting, inactivityDays: Number(e.target.value) })}>
              {[7, 14, 21, 28].map((d) => <option key={d} value={d}>{d} дней</option>)}
            </select></label>
        </div>}
        <button type="button" className="biz-save" onClick={() => void run(() => api.saveBusinessGreeting(greeting), 'Приветствие сохранено.')}>Сохранить</button>
      </section>}

      <section className="settings-card biz">
        <div className="settings-card-heading"><Briefcase size={18} /><div><h2>Часы работы</h2><p>Показываются в вашем профиле и нужны автоответчику «вне часов работы».</p></div></div>
        <label className="biz-check"><input type="checkbox" checked={hoursOn} onChange={(e) => setHoursOn(e.target.checked)} /> Показывать часы работы</label>
        {hoursOn && <>
          <label className="biz-zone">Часовой пояс<input value={zone} onChange={(e) => setZone(e.target.value)} placeholder="Europe/Kyiv" /></label>
          <ul className="biz-hours">
            {rows.map((r, i) => (
              <li key={i}>
                <select value={r.day} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, day: Number(e.target.value) } : x))}>{DAY_NAMES.map((d, n) => <option key={d} value={n}>{d}</option>)}</select>
                <input type="time" value={r.from} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, from: e.target.value } : x))} />
                <span>–</span>
                <input type="time" value={r.to === '24:00' ? '23:59' : r.to} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, to: e.target.value } : x))} />
                <button type="button" aria-label="Убрать интервал" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setRows([...rows, { day: rows.length ? rows[rows.length - 1].day : 0, from: '09:00', to: '18:00' }])}><Plus size={14} /> Добавить интервал</button>
        </>}
        <button type="button" className="biz-save" onClick={() => void run(() => api.saveBusinessHours({ enabled: hoursOn, timeZone: zone, intervals: rowsToIntervals(rows) }), 'Часы работы сохранены.')}>Сохранить</button>
      </section>
    </>
  );
}
