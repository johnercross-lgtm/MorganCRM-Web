import { describe, expect, it } from 'vitest';
import { formatAgendaDate, kyivDateKey, shiftDate } from '@/lib/google-calendar';

describe('Google Calendar day agenda', () => {
  it('keeps the selected calendar day in Europe/Kyiv', () => {
    expect(kyivDateKey(new Date('2026-09-28T22:30:00.000Z'))).toBe('2026-09-29');
    expect(formatAgendaDate('2026-09-29')).toBe('Вторник, 29 сентября');
  });

  it('moves across month and year boundaries without using the browser timezone', () => {
    expect(shiftDate('2026-09-30', 1)).toBe('2026-10-01');
    expect(shiftDate('2027-01-01', -1)).toBe('2026-12-31');
  });
});
