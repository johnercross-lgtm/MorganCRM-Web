import { describe, expect, it } from 'vitest';
import { hoursToRows, rowsToIntervals } from '../src/lib/business';

describe('business hours', () => {
  it('round-trips weekly intervals', () => {
    const intervals = [{ startMinute: 9 * 60, endMinute: 18 * 60 }, { startMinute: 1440 + 10 * 60, endMinute: 1440 + 14 * 60 }];
    const rows = hoursToRows({ enabled: true, timeZone: 'Europe/Kyiv', intervals });
    expect(rows).toEqual([{ day: 0, from: '09:00', to: '18:00' }, { day: 1, from: '10:00', to: '14:00' }]);
    expect(rowsToIntervals(rows)).toEqual(intervals);
  });
  it('splits an interval across midnight and merges it back', () => {
    const intervals = [{ startMinute: 20 * 60, endMinute: 1440 + 2 * 60 }];
    const rows = hoursToRows({ enabled: true, timeZone: 'UTC', intervals });
    expect(rows).toHaveLength(2);
    expect(rowsToIntervals(rows)).toEqual(intervals);
  });
  it('drops empty rows', () => expect(rowsToIntervals([{ day: 0, from: '10:00', to: '10:00' }])).toEqual([]));
});
