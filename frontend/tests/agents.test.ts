import { describe, expect, it } from 'vitest';
import { PROJECT_SECTIONS, baseName, formatSize, joinPath, parentPath, sectionOf } from '@/lib/agents';

describe('agent paths', () => {
  it('joins, splits and names paths relative to the root', () => {
    expect(joinPath('Palmy', '', 'docs', 'a.md')).toBe('Palmy/docs/a.md');
    expect(parentPath('Palmy/docs/a.md')).toBe('Palmy/docs');
    expect(parentPath('Palmy')).toBe('');
    expect(baseName('Palmy/docs/a.md')).toBe('a.md');
    expect(baseName('Palmy')).toBe('Palmy');
  });

  it('finds the section a path belongs to', () => {
    expect(sectionOf('Palmy/docs/a.md', 'Palmy')).toBe('docs');
    expect(sectionOf('Palmy/brief', 'Palmy')).toBe('brief');
    expect(sectionOf('Palmy/audit-2026', 'Palmy')).toBeUndefined();
    expect(sectionOf('Palmy', 'Palmy')).toBeUndefined();
    expect(PROJECT_SECTIONS.map((section) => section.id)).toEqual(['brief', 'bridge', 'docs', 'knowledge', 'artifacts', 'archive']);
  });

  it('writes sizes the way people read them', () => {
    expect(formatSize(12)).toBe('12 Б');
    expect(formatSize(2048)).toBe('2 КБ');
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 МБ');
    expect(formatSize(undefined)).toBe('');
  });
});
