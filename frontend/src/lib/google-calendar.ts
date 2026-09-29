export const GOOGLE_CALENDAR_TIME_ZONE = 'Europe/Kyiv';

const dateParts = (value: Date) => Object.fromEntries(
  new Intl.DateTimeFormat('en-CA', {
    timeZone: GOOGLE_CALENDAR_TIME_ZONE,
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
    timeZone: GOOGLE_CALENDAR_TIME_ZONE,
    weekday: 'long', day: 'numeric', month: 'long',
  }).format(value);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function formatAgendaTime(value: string): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: GOOGLE_CALENDAR_TIME_ZONE,
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value));
}
