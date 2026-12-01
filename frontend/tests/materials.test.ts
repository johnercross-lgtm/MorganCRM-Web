import { describe, expect, it } from 'vitest';
import { extractLinks, hostOf } from '@/lib/materials';

describe('materials helpers', () => {
  it('finds each address once, without sentence punctuation around it', () => {
    expect(extractLinks('Смотри https://example.com/a, и ещё (www.test.org/x). Снова https://example.com/a!')).toEqual([
      'https://example.com/a', 'https://www.test.org/x',
    ]);
    expect(extractLinks('ссылок нет')).toEqual([]);
    expect(extractLinks('«https://t.me/bot?start=1»')).toEqual(['https://t.me/bot?start=1']);
  });

  it('shows the host without www', () => {
    expect(hostOf('https://www.example.com/path')).toBe('example.com');
    expect(hostOf('not a url')).toBe('not a url');
  });
});
