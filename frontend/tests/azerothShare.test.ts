import { describe, expect, it } from 'vitest';
import { opportunitiesHtml, opportunitiesMarkdown, opportunityText } from '../src/lib/azerothShare';
import type { Opportunity } from '../src/lib/azeroth';

const o = { id: 'a', kind: 'recipe', title: 'Сумка <b>', itemId: 1, eligibility: null, capitalCopper: 10000, profitCopper: 5000, roiBps: 5000, grossCopper: 0, feeCopper: 100, depositLossCopper: 50, depth: { unitsWithin5pct: 10 }, soldPerDay: 3, count: 2, outputUnits: 2, risks: ['риск'], steps: ['шаг'], explanation: 'почему', precision: 'book' } as unknown as Opportunity;
const now = new Date('2026-12-05T10:00:00Z');

describe('azeroth share', () => {
  it('builds text', () => {
    const t = opportunityText(o, now);
    expect(t).toContain('Рецепт: Сумка <b>');
    expect(t).toContain('1. шаг');
    expect(t).toContain('• риск');
    expect(t).toContain('не гарантия прибыли');
  });
  it('escapes html', () => {
    const h = opportunitiesHtml([o], now);
    expect(h).toContain('Сумка &lt;b&gt;');
    expect(h).not.toContain('<b>');
  });
  it('builds markdown', () => expect(opportunitiesMarkdown([o], now)).toContain('## Сумка <b>'));
});
