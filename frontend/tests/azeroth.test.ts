import { describe, expect, it } from 'vitest';
import { depthSeries, formatAge, formatBps, formatCopper, linePath, parseCopper, query, tone } from '@/lib/azeroth';

describe('azeroth money', () => {
  it('formats whole copper as gold, silver and copper', () => {
    expect(formatCopper(1234567)).toBe('123з 45с 67м');
    expect(formatCopper(10000)).toBe('1з');
    expect(formatCopper(5)).toBe('5м');
    expect(formatCopper(-250)).toBe('−2с 50м');
    expect(formatCopper(10_050)).toBe('1з 0с 50м');
  });
  it('shows a dash, never zero, when there is no value', () => {
    expect(formatCopper(null)).toBe('—');
    expect(formatCopper(undefined)).toBe('—');
    expect(formatBps(null)).toBe('—');
  });
  it('parses what the user types', () => {
    expect(parseCopper('12з 34с 56м')).toBe(123456);
    expect(parseCopper('2g 5s')).toBe(20500);
    expect(parseCopper('150')).toBe(150);
    expect(parseCopper('abc')).toBeNull();
    expect(parseCopper('5з мусор')).toBeNull();
    expect(parseCopper('')).toBeNull();
  });
  it('formats basis points and tone', () => {
    expect(formatBps(1234)).toBe('12,3%');
    expect(formatBps(-500)).toBe('−5,0%');
    expect(formatBps(500, { sign: true })).toBe('+5,0%');
    expect(tone(5)).toBe('gain'); expect(tone(-5)).toBe('loss'); expect(tone(0)).toBe('flat'); expect(tone(null)).toBe('flat');
  });
});

describe('azeroth helpers', () => {
  it('describes the age of a snapshot', () => {
    expect(formatAge(null, 1000)).toBe('нет данных');
    expect(formatAge(1000 - 30, 1000)).toBe('только что');
    expect(formatAge(1000 - 600, 1000)).toBe('10 мин назад');
    expect(formatAge(1000 - 3 * 3600 - 120, 1000)).toBe('3 ч 2 мин назад');
  });
  it('builds a cumulative depth series', () => {
    expect(depthSeries([{ price: 10, units: 5 }, { price: 12, units: 7 }])).toEqual([{ x: 10, y: 5 }, { x: 12, y: 12 }]);
    expect(depthSeries(null)).toEqual([]);
  });
  it('breaks a chart line at missing values and reports the real range', () => {
    const r = linePath([{ x: 0, y: 10 }, { x: 1, y: null }, { x: 2, y: 30 }], 100, 50);
    expect(r.min).toBe(10); expect(r.max).toBe(30);
    expect((r.d.match(/M/g) ?? []).length).toBe(2);
    expect(linePath([{ x: 0, y: null }], 100, 50).d).toBe('');
  });
  it('builds a query string without empty values', () => {
    expect(query({ q: 'cloth', cls: '', liquid: true, owned: false, limit: 50 })).toBe('?q=cloth&liquid=1&limit=50');
    expect(query({})).toBe('');
  });
});
