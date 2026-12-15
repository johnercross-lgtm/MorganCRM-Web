import type { BusinessHours } from './types';

export type HoursRow = { day: number; from: string; to: string };

export const DAY_NAMES = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const minutesOf = (value: string) => { const [h, m] = value.split(':').map(Number); return (h || 0) * 60 + (m || 0); };

/** Telegram's weekly intervals → one editable row per day (an interval across midnight is split). */
export function hoursToRows(hours: BusinessHours): HoursRow[] {
  const rows: HoursRow[] = [];
  for (const { startMinute, endMinute } of hours.intervals) {
    let start = startMinute;
    while (start < endMinute) {
      const day = Math.floor(start / 1440);
      const dayEnd = Math.min(endMinute, (day + 1) * 1440);
      rows.push({ day: day % 7, from: clock(start - day * 1440), to: clock(dayEnd - day * 1440 === 1440 ? 1440 : dayEnd - day * 1440) });
      start = dayEnd;
    }
  }
  return rows.sort((a, b) => a.day - b.day || a.from.localeCompare(b.from));
}

/** Editable rows → weekly minutes; rows that touch across midnight are merged back. */
export function rowsToIntervals(rows: HoursRow[]): { startMinute: number; endMinute: number }[] {
  const items = rows
    .map((r) => ({ startMinute: r.day * 1440 + minutesOf(r.from), endMinute: r.day * 1440 + minutesOf(r.to) }))
    .filter((i) => i.endMinute > i.startMinute)
    .sort((a, b) => a.startMinute - b.startMinute);
  const merged: { startMinute: number; endMinute: number }[] = [];
  for (const item of items) {
    const last = merged[merged.length - 1];
    if (last && item.startMinute <= last.endMinute) last.endMinute = Math.max(last.endMinute, item.endMinute);
    else merged.push({ ...item });
  }
  return merged;
}
