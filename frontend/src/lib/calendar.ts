export const CALENDAR_TIME_ZONE = 'Europe/Kyiv';

const dateParts = (value: Date) => Object.fromEntries(
  new Intl.DateTimeFormat('en-CA', {
    timeZone: CALENDAR_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(value).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]),
) as Record<'year' | 'month' | 'day', string>;

export function kyivDateKey(value = new Date()): string {
  const { year, month, day } = dateParts(value);
  return `${year}-${month}-${day}`;
}

export function shiftDate(date: string, amount: number): string {
  const instant = new Date(`${date}T12:00:00Z`);
  instant.setUTCDate(instant.getUTCDate() + amount);
  return instant.toISOString().slice(0, 10);
}

export function formatAgendaDate(date: string): string {
  const value = new Date(`${date}T12:00:00Z`);
  const formatted = new Intl.DateTimeFormat('ru-RU', {
    timeZone: CALENDAR_TIME_ZONE,
    weekday: 'long', day: 'numeric', month: 'long',
  }).format(value);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function formatAgendaTime(value: string): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: CALENDAR_TIME_ZONE,
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value));
}

const pad = (value: number) => String(value).padStart(2, '0');

/** `YYYY-MM` of a day key. */
export const monthOf = (date: string) => date.slice(0, 7);

export function shiftMonth(month: string, amount: number): string {
  const [year, number] = month.split('-').map(Number);
  const value = new Date(Date.UTC(year, number - 1 + amount, 1));
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}`;
}

/** Six Monday-first weeks that contain the month: 42 day keys. */
export function monthGrid(month: string): Array<{ date: string; outside: boolean }> {
  const [year, number] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, number - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, index) => {
    const value = new Date(Date.UTC(year, number - 1, index - offset + 1));
    return { date: value.toISOString().slice(0, 10), outside: value.getUTCMonth() !== number - 1 };
  });
}

export function formatMonthTitle(month: string): string {
  const [year, number] = month.split('-').map(Number);
  const title = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year, number - 1, 1)));
  return `${title.charAt(0).toUpperCase()}${title.slice(1)} ${year}`;
}

/** The Kyiv wall-clock time `HH:mm` of an instant. */
export function kyivTimeKey(value: string | Date): string {
  return formatAgendaTime(typeof value === 'string' ? value : value.toISOString());
}

/** The day key an event starts on (all-day events are already plain dates). */
export function eventStartDay(event: { startsAt: string; isAllDay: boolean }): string {
  return event.isAllDay ? event.startsAt.slice(0, 10) : kyivDateKey(new Date(event.startsAt));
}

/** Every day an event touches, so a multi-day event shows on each of them. */
export function eventDayKeys(event: { startsAt: string; endsAt: string; isAllDay: boolean }): string[] {
  const first = eventStartDay(event);
  let last = event.isAllDay ? event.endsAt.slice(0, 10) : kyivDateKey(new Date(new Date(event.endsAt).getTime() - 1000));
  if (last < first) last = first;
  const days = [first];
  for (let day = first; day < last && days.length < 62;) { day = shiftDate(day, 1); days.push(day); }
  return days;
}

/** A Kyiv wall-clock date and time as an ISO instant, DST included. */
export function kyivToISO(date: string, time: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (instant: number) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: CALENDAR_TIME_ZONE, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(new Date(instant)).filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - instant;
  };
  let instant = wall - offsetAt(wall);
  instant = wall - offsetAt(instant);
  return new Date(instant).toISOString().replace('.000Z', 'Z');
}
