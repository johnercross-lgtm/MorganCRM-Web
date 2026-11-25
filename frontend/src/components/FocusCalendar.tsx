'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock, Check, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, LoaderCircle, MapPin, Pencil, Plus, Trash2, Video, X,
} from 'lucide-react';

import { CalendarDescription } from './CalendarDescription';
import { api } from '@/lib/api';
import {
  eventDayKeys, formatAgendaDate, formatMonthTitle, kyivDateKey, kyivTimeKey, kyivToISO, monthGrid, monthOf, shiftMonth,
} from '@/lib/calendar';
import type { CalendarEvent, CalendarEventInput, CalendarInfo, CalendarSnapshot } from '@/lib/types';

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const STORAGE_KEY = 'morgancrm.calendar.selected-calendar';
const FALLBACK_COLOR = '#8394ac';

function conferenceName(link: string): string {
  try {
    const host = new URL(link).hostname.toLowerCase();
    if (host.endsWith('meet.google.com')) return 'Google Meet';
    if (host.endsWith('zoom.us')) return 'Zoom';
    if (host.includes('teams.')) return 'Teams';
  } catch { /* fall through */ }
  return 'Видеовстреча';
}

const plural = (count: number, one: string, few: string, many: string) => {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
};

function timeRange(event: CalendarEvent): string {
  return event.isAllDay ? 'Весь день' : `${kyivTimeKey(event.startsAt)}–${kyivTimeKey(event.endsAt)}`;
}

type Props = { calendar?: CalendarSnapshot; onConnect: () => void };

/** The Focus calendar: month grid, the day's agenda, and add / change / delete. */
export function FocusCalendar({ calendar, onConnect }: Props) {
  const today = kyivDateKey();
  const [date, setDate] = useState(today);
  const [month, setMonth] = useState(monthOf(today));
  const [calendars, setCalendars] = useState<CalendarInfo[]>([]);
  const [calendarID, setCalendarID] = useState('all');
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [picker, setPicker] = useState(false);
  const [dialog, setDialog] = useState<{ mode: 'view' | 'edit' | 'create'; event?: CalendarEvent } | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const connected = Boolean(calendar?.connected);

  useEffect(() => {
    try { const saved = window.localStorage.getItem(STORAGE_KEY); if (saved) setCalendarID(saved); } catch { /* private mode */ }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    void api.calendarList().then((next) => {
      if (cancelled) return;
      setCalendars(next);
      setCalendarID((current) => (current === 'all' || next.some((item) => item.id === current) ? current : 'all'));
    }).catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Не удалось загрузить список календарей.'); });
    return () => { cancelled = true; };
  }, [connected]);

  // One request per month: the grid dots and the day list come from the same data.
  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    setLoading(true);
    void api.calendarEvents(month, calendarID).then((agenda) => {
      if (cancelled) return;
      setEvents(agenda.events);
      setError('');
    }).catch((reason) => {
      if (cancelled) return;
      setEvents([]);
      setError(reason instanceof Error ? reason.message : 'Не удалось загрузить события календаря.');
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [connected, month, calendarID, reload]);

  useEffect(() => {
    if (!picker) return;
    const close = (event: PointerEvent) => { if (!pickerRef.current?.contains(event.target as Node)) setPicker(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setPicker(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [picker]);

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of events) {
      for (const key of eventDayKeys(event)) map.set(key, [...(map.get(key) ?? []), event]);
    }
    return map;
  }, [events]);

  const selectDate = (next: string) => { setDate(next); setMonth(monthOf(next)); };
  const goToday = () => selectDate(kyivDateKey());
  const writable = useMemo(() => calendars.filter((item) => item.writable), [calendars]);
  const selectCalendar = (next: string) => {
    setCalendarID(next);
    setPicker(false);
    try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* private mode */ }
  };
  const refresh = useCallback(() => setReload((value) => value + 1), []);

  if (!connected) {
    return (
      <div className="fcal fcal-connect">
        <CalendarClock size={20} />
        <b>Календарь macOS</b>
        <p>{calendar?.error ?? 'Разрешите доступ к Календарю, чтобы видеть план дня и добавлять события.'}</p>
        <button type="button" className="fcal-primary" onClick={onConnect}>Разрешить доступ</button>
      </div>
    );
  }

  const dayEvents = byDay.get(date) ?? [];
  const allDay = dayEvents.filter((event) => event.isAllDay);
  const timed = dayEvents.filter((event) => !event.isAllDay);
  const activeCalendar = calendarID === 'all' ? undefined : calendars.find((item) => item.id === calendarID);
  const isToday = date === today;

  return (
    <div className="fcal">
      <div className="fcal-bar">
        <div className="fcal-title"><strong>{formatMonthTitle(month)}</strong></div>
        <div className="fcal-nav">
          <button type="button" className="fcal-today" onClick={goToday} disabled={date === today}>Сегодня</button>
          <button type="button" className="fcal-icon" aria-label="Предыдущий месяц" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={15} /></button>
          <button type="button" className="fcal-icon" aria-label="Следующий месяц" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={15} /></button>
        </div>
      </div>

      <div className="fcal-grid" role="grid" aria-label={formatMonthTitle(month)}>
        {WEEKDAYS.map((name) => <span key={name} className="fcal-weekday">{name}</span>)}
        {monthGrid(month).map((cell) => {
          const dots = byDay.get(cell.date) ?? [];
          return (
            <button
              type="button"
              key={cell.date}
              className={['fcal-day', cell.outside && 'outside', cell.date === today && 'today', cell.date === date && 'selected'].filter(Boolean).join(' ')}
              aria-label={`${formatAgendaDate(cell.date)}${dots.length ? `, событий: ${dots.length}` : ''}`}
              aria-pressed={cell.date === date}
              onClick={() => selectDate(cell.date)}
            >
              <span>{Number(cell.date.slice(8))}</span>
              {dots.length > 0 && (
                <i className="fcal-dots" aria-hidden="true">
                  {dots.slice(0, 3).map((event, index) => <b key={`${event.id}${index}`} style={{ background: event.calendarColor ?? FALLBACK_COLOR }} />)}
                </i>
              )}
            </button>
          );
        })}
      </div>

      <div className="fcal-day-head">
        <div>
          <strong>{formatAgendaDate(date)}</strong>
          <small>{dayEvents.length ? `${dayEvents.length} ${plural(dayEvents.length, 'событие', 'события', 'событий')}` : 'Свободный день'}</small>
        </div>
        <div className="fcal-picker" ref={pickerRef}>
          <button type="button" className="fcal-pick" aria-haspopup="menu" aria-expanded={picker} onClick={() => setPicker((open) => !open)}>
            <i style={{ background: activeCalendar?.backgroundColor ?? FALLBACK_COLOR }} />
            <span>{activeCalendar?.summary ?? 'Все календари'}</span>
            <ChevronDown size={12} />
          </button>
          {picker && (
            <div className="fcal-menu" role="menu">
              <button type="button" role="menuitemradio" aria-checked={calendarID === 'all'} className={calendarID === 'all' ? 'active' : ''} onClick={() => selectCalendar('all')}>
                <i style={{ background: FALLBACK_COLOR }} /><span>Все календари</span>{calendarID === 'all' && <Check size={13} />}
              </button>
              {calendars.map((item) => (
                <button type="button" key={item.id} role="menuitemradio" aria-checked={calendarID === item.id} className={calendarID === item.id ? 'active' : ''} onClick={() => selectCalendar(item.id)}>
                  <i style={{ background: item.backgroundColor ?? FALLBACK_COLOR }} /><span>{item.summary}</span>{calendarID === item.id && <Check size={13} />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {error && <div className="fcal-error" role="status"><b>Не удалось загрузить календарь</b><small>{error}</small></div>}

      <div className={`fcal-agenda ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
        {allDay.length > 0 && (
          <div className="fcal-allday">
            {allDay.map((event) => (
              <button type="button" key={event.id} style={{ ['--fc-color' as string]: event.calendarColor ?? FALLBACK_COLOR }} onClick={() => setDialog({ mode: 'view', event })}>
                {event.title}
              </button>
            ))}
          </div>
        )}
        {timed.map((event) => {
          const start = new Date(event.startsAt).getTime();
          const end = new Date(event.endsAt).getTime();
          const state = !isToday ? '' : end <= now ? 'past' : start <= now ? 'live' : '';
          return (
            <div
              key={event.id}
              role="button"
              tabIndex={0}
              className={`fcal-event ${state}`}
              style={{ ['--fc-color' as string]: event.calendarColor ?? FALLBACK_COLOR }}
              onClick={() => setDialog({ mode: 'view', event })}
              onKeyDown={(key) => { if (key.key === 'Enter' || key.key === ' ') { key.preventDefault(); setDialog({ mode: 'view', event }); } }}
            >
              <div className="fcal-time"><b>{kyivTimeKey(event.startsAt)}</b><span>{kyivTimeKey(event.endsAt)}</span></div>
              <div className="fcal-bar-color" aria-hidden="true" />
              <div className="fcal-copy">
                <strong>{event.title}{state === 'live' && <em>Сейчас</em>}</strong>
                <small>
                  <i style={{ background: event.calendarColor ?? FALLBACK_COLOR }} />{event.calendarSummary}
                  {event.location && <><MapPin size={10} />{event.location}</>}
                </small>
              </div>
              {event.conferenceLink && (
                <a className="fcal-join" href={event.conferenceLink} target="_blank" rel="noreferrer" onClick={(click) => click.stopPropagation()}>
                  <Video size={12} />Войти
                </a>
              )}
            </div>
          );
        })}
        {!loading && !error && dayEvents.length === 0 && (
          <button type="button" className="fcal-empty" onClick={() => setDialog({ mode: 'create' })}>
            <Plus size={14} />Добавить событие на этот день
          </button>
        )}
      </div>

      <button type="button" className="fcal-add" onClick={() => setDialog({ mode: 'create' })} aria-label="Новое событие" title="Новое событие">
        <Plus size={16} /><span>Событие</span>
        {loading && <LoaderCircle size={12} className="fcal-spin" />}
      </button>

      {dialog && (
        <EventDialog
          key={`${dialog.mode}:${dialog.event?.id ?? 'new'}`}
          mode={dialog.mode}
          event={dialog.event}
          date={date}
          calendars={calendars}
          writable={writable}
          preferred={activeCalendar?.writable ? activeCalendar.id : writable.find((item) => item.primary)?.id ?? writable[0]?.id}
          onMode={(mode) => setDialog((current) => (current ? { ...current, mode } : current))}
          onClose={() => setDialog(null)}
          onChanged={(saved) => { setDialog(null); if (saved) selectDate(saved); refresh(); }}
        />
      )}
    </div>
  );
}

type FormState = {
  title: string; calendarID: string; allDay: boolean;
  startDate: string; startTime: string; endDate: string; endTime: string;
  location: string; notes: string; span: 'this' | 'future';
};

function initialForm(event: CalendarEvent | undefined, date: string, preferred: string | undefined): FormState {
  if (event) {
    const startDate = event.isAllDay ? event.startsAt.slice(0, 10) : kyivDateKey(new Date(event.startsAt));
    const endDate = event.isAllDay ? event.endsAt.slice(0, 10) : kyivDateKey(new Date(event.endsAt));
    return {
      title: event.title === 'Без названия' ? '' : event.title, calendarID: event.calendarID, allDay: event.isAllDay,
      startDate, endDate, startTime: event.isAllDay ? '10:00' : kyivTimeKey(event.startsAt), endTime: event.isAllDay ? '11:00' : kyivTimeKey(event.endsAt),
      location: event.location ?? '', notes: event.description ?? '', span: 'this',
    };
  }
  // A new event starts at the next full hour today, or at 10:00 on another day.
  let startTime = '10:00';
  if (date === kyivDateKey()) {
    const hour = Math.min(22, Number(kyivTimeKey(new Date()).slice(0, 2)) + 1);
    startTime = `${String(hour).padStart(2, '0')}:00`;
  }
  const endTime = `${String(Math.min(23, Number(startTime.slice(0, 2)) + 1)).padStart(2, '0')}:${startTime === '23:00' ? '59' : '00'}`;
  return { title: '', calendarID: preferred ?? '', allDay: false, startDate: date, endDate: date, startTime, endTime, location: '', notes: '', span: 'this' };
}

function EventDialog({ mode, event, date, calendars, writable, preferred, onMode, onClose, onChanged }: {
  mode: 'view' | 'edit' | 'create'; event?: CalendarEvent; date: string; calendars: CalendarInfo[]; writable: CalendarInfo[]; preferred?: string;
  onMode: (mode: 'view' | 'edit' | 'create') => void; onClose: () => void; onChanged: (focusDate?: string) => void;
}) {
  const [form, setForm] = useState(() => initialForm(event, date, preferred));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const escape = (key: KeyboardEvent) => { if (key.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [busy, onClose]);
  useEffect(() => { if (mode !== 'view') titleRef.current?.focus(); }, [mode]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }));
  const canWrite = event ? event.writable : true;
  const calendarOptions = writable.length ? writable : calendars;

  const payload = (): CalendarEventInput | string => {
    if (!form.title.trim()) return 'Введите название события.';
    const startsAt = form.allDay ? form.startDate : kyivToISO(form.startDate, form.startTime);
    const endsAt = form.allDay ? form.endDate : kyivToISO(form.endDate, form.endTime);
    if (form.allDay ? form.endDate < form.startDate : endsAt <= startsAt) return 'Конец события должен быть позже начала.';
    return {
      title: form.title.trim(), calendarID: form.calendarID || undefined, startsAt, endsAt, isAllDay: form.allDay,
      location: form.location, notes: form.notes,
    };
  };

  const save = async () => {
    const body = payload();
    if (typeof body === 'string') { setError(body); return; }
    setBusy(true); setError('');
    try {
      if (event) await api.updateCalendarEvent({ ...body, eventIdentifier: event.eventIdentifier, occurrence: event.startsAt, span: form.span });
      else await api.createCalendarEvent(body);
      onChanged(form.startDate);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить событие.');
      setBusy(false);
    }
  };

  const remove = async (span: 'this' | 'future') => {
    if (!event) return;
    setBusy(true); setError('');
    try {
      await api.deleteCalendarEvent({ eventIdentifier: event.eventIdentifier, occurrence: event.startsAt, span });
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось удалить событие.');
      setBusy(false);
    }
  };

  return (
    <div className="fcal-backdrop" role="presentation" onMouseDown={(click) => { if (click.target === click.currentTarget && !busy) onClose(); }}>
      <section className="fcal-dialog" role="dialog" aria-modal="true" aria-label={mode === 'create' ? 'Новое событие' : event?.title}>
        <header>
          <div style={{ ['--fc-color' as string]: event?.calendarColor ?? FALLBACK_COLOR }}>
            <span className="fcal-kicker"><i />{mode === 'create' ? 'Новое событие' : mode === 'edit' ? 'Изменить событие' : event?.calendarSummary}</span>
            {mode === 'view' && event && <h2>{event.title}</h2>}
          </div>
          <button type="button" className="fcal-icon" onClick={onClose} disabled={busy} aria-label="Закрыть"><X size={15} /></button>
        </header>

        {mode === 'view' && event ? (
          <div className="fcal-view">
            <p><CalendarClock size={14} />
              <span>
                {formatAgendaDate(eventDayKeys(event)[0])}
                {eventDayKeys(event).length > 1 && ` — ${formatAgendaDate(eventDayKeys(event).at(-1) as string)}`}
                <br /><b>{timeRange(event)}</b>
              </span>
            </p>
            {event.location && <p><MapPin size={14} /><span>{event.location}</span></p>}
            {event.recurring && <p className="fcal-note">Повторяющееся событие</p>}
            {event.conferenceLink && <a className="fcal-join big" href={event.conferenceLink} target="_blank" rel="noreferrer"><Video size={14} />Войти в {conferenceName(event.conferenceLink)}</a>}
            {event.description && <div className="fcal-notes"><CalendarDescription description={event.description} /></div>}
            {event.htmlLink && <a className="fcal-link" href={event.htmlLink} target="_blank" rel="noreferrer"><ExternalLink size={12} />Открыть ссылку события</a>}
            {!canWrite && <p className="fcal-note">Календарь только для чтения: изменить событие нельзя.</p>}
            {confirmDelete ? (
              <div className="fcal-confirm">
                <b>Удалить «{event.title}»?</b>
                <div>
                  <button type="button" className="fcal-danger" disabled={busy} onClick={() => void remove('this')}>{event.recurring ? 'Только это' : 'Удалить'}</button>
                  {event.recurring && <button type="button" className="fcal-danger" disabled={busy} onClick={() => void remove('future')}>Это и все следующие</button>}
                  <button type="button" className="fcal-secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>Отмена</button>
                </div>
              </div>
            ) : canWrite && (
              <footer>
                <button type="button" className="fcal-secondary" onClick={() => setConfirmDelete(true)}><Trash2 size={13} />Удалить</button>
                <button type="button" className="fcal-primary" onClick={() => onMode('edit')}><Pencil size={13} />Изменить</button>
              </footer>
            )}
            {error && <p className="fcal-form-error" role="status">{error}</p>}
          </div>
        ) : (
          <form className="fcal-form" onSubmit={(submit) => { submit.preventDefault(); void save(); }}>
            <label>Название<input ref={titleRef} value={form.title} onChange={(change) => set('title', change.target.value)} placeholder="Например, созвон с клиентом" maxLength={200} /></label>
            <label>Календарь
              <select value={form.calendarID} onChange={(change) => set('calendarID', change.target.value)}>
                {!form.calendarID && <option value="">По умолчанию</option>}
                {calendarOptions.map((item) => <option key={item.id} value={item.id}>{item.summary}</option>)}
              </select>
            </label>
            <label className="fcal-check"><input type="checkbox" checked={form.allDay} onChange={(change) => set('allDay', change.target.checked)} />Весь день</label>
            <div className="fcal-row">
              <label>Начало<input type="date" value={form.startDate} onChange={(change) => { set('startDate', change.target.value); if (form.endDate < change.target.value) set('endDate', change.target.value); }} /></label>
              {!form.allDay && <label>&nbsp;<input type="time" value={form.startTime} onChange={(change) => set('startTime', change.target.value)} /></label>}
            </div>
            <div className="fcal-row">
              <label>Конец<input type="date" value={form.endDate} min={form.startDate} onChange={(change) => set('endDate', change.target.value)} /></label>
              {!form.allDay && <label>&nbsp;<input type="time" value={form.endTime} onChange={(change) => set('endTime', change.target.value)} /></label>}
            </div>
            <label>Место или ссылка<input value={form.location} onChange={(change) => set('location', change.target.value)} placeholder="Адрес или ссылка на встречу" /></label>
            <label>Заметки<textarea rows={3} value={form.notes} onChange={(change) => set('notes', change.target.value)} /></label>
            {event?.recurring && (
              <div className="fcal-span" role="radiogroup" aria-label="К каким повторам применить">
                <button type="button" role="radio" aria-checked={form.span === 'this'} className={form.span === 'this' ? 'active' : ''} onClick={() => set('span', 'this')}>Только это</button>
                <button type="button" role="radio" aria-checked={form.span === 'future'} className={form.span === 'future' ? 'active' : ''} onClick={() => set('span', 'future')}>Это и следующие</button>
              </div>
            )}
            {error && <p className="fcal-form-error" role="status">{error}</p>}
            <footer>
              <button type="button" className="fcal-secondary" disabled={busy} onClick={() => (event ? onMode('view') : onClose())}>Отмена</button>
              <button type="submit" className="fcal-primary" disabled={busy}>{busy ? 'Сохраняю…' : event ? 'Сохранить' : 'Добавить'}</button>
            </footer>
          </form>
        )}
      </section>
    </div>
  );
}
