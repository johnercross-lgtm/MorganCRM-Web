import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '@/lib/markdown';

describe('markdown reader', () => {
  it('renders headings, lists, emphasis and code', () => {
    const html = renderMarkdown('# Бриф\n\n- Клиент: **Palmy**\n- Цель: `FAQ`\n\n1. Один\n2. Два');
    expect(html).toContain('<h1>Бриф</h1>');
    expect(html).toContain('<ul><li>Клиент: <strong>Palmy</strong></li><li>Цель: <code>FAQ</code></li></ul>');
    expect(html).toContain('<ol><li>Один</li><li>Два</li></ol>');
  });

  it('never lets a document inject markup', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n![i](x" onerror="y)');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('href="javascript');
    expect(html).toContain('&lt;script&gt;');
  });

  it('keeps http links and marks them safe to open', () => {
    expect(renderMarkdown('[сайт](https://example.com/a?b=1&c=2)')).toContain('href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noreferrer noopener"');
  });

  it('keeps fenced code verbatim, escaped', () => {
    expect(renderMarkdown('```\n<b>x</b> **y**\n```')).toBe('<pre><code>&lt;b&gt;x&lt;/b&gt; **y**</code></pre>');
  });

  it('renders tables, padding short rows and escaping cells', () => {
    const html = renderMarkdown('| Проект | Мост |\n|---|---|\n| Palmy | palmy-bridge |\n| <b>x</b> |');
    expect(html).toContain('<th>Проект</th><th>Мост</th>');
    expect(html).toContain('<td>Palmy</td><td>palmy-bridge</td>');
    expect(html).toContain('<td>&lt;b&gt;x&lt;/b&gt;</td><td></td>');
    expect(html).not.toContain('<b>');
  });

  it('joins wrapped lines into one paragraph and splits on blank lines', () => {
    expect(renderMarkdown('one\ntwo\n\nthree')).toBe('<p>one two</p>\n<p>three</p>');
  });
});
