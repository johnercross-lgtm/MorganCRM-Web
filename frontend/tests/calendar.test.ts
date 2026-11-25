import { describe, expect, it } from 'vitest';
import { formatAgendaDate, kyivDateKey, shiftDate } from '@/lib/calendar';

describe('Calendar day agenda', () => {
  it('keeps the selected calendar day in Europe/Kyiv', () => {
    expect(kyivDateKey(new Date('2026-09-28T22:30:00.000Z'))).toBe('2026-09-29');
    expect(formatAgendaDate('2026-09-29')).toBe('Вторник, 29 сентября');
  });

  it('moves across month and year boundaries without using the browser timezone', () => {
    expect(shiftDate('2026-09-30', 1)).toBe('2026-10-01');
    expect(shiftDate('2027-01-01', -1)).toBe('2026-12-31');
  });
});

describe('Calendar month and event helpers', () => {
  it('builds Monday-first six-week grids', async () => {
    const { monthGrid, shiftMonth } = await import('@/lib/calendar');
    const grid = monthGrid('2026-11');
    expect(grid).toHaveLength(42);
    expect(grid[0]).toEqual({ date: '2026-10-26', outside: true });
    expect(grid.find((cell) => cell.date === '2026-11-01')?.outside).toBe(false);
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });

  it('converts Kyiv wall time to an instant across daylight saving', async () => {
    const { kyivToISO } = await import('@/lib/calendar');
    expect(kyivToISO('2026-11-25', '10:00')).toBe('2026-11-25T08:00:00Z');
    expect(kyivToISO('2026-07-01', '10:00')).toBe('2026-07-01T07:00:00Z');
  });

  it('lists every day of a multi-day or overnight event', async () => {
    const { eventDayKeys } = await import('@/lib/calendar');
    expect(eventDayKeys({ startsAt: '2026-11-25', endsAt: '2026-11-27', isAllDay: true })).toEqual(['2026-11-25', '2026-11-26', '2026-11-27']);
    expect(eventDayKeys({ startsAt: '2026-11-25T08:00:00Z', endsAt: '2026-11-25T09:00:00Z', isAllDay: false })).toEqual(['2026-11-25']);
    // Ends exactly at Kyiv midnight: does not spill onto the next day.
    expect(eventDayKeys({ startsAt: '2026-11-25T20:00:00Z', endsAt: '2026-11-25T22:00:00Z', isAllDay: false })).toEqual(['2026-11-25']);
  });
});
