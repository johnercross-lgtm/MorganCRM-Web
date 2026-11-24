/**
 * A small, safe Markdown reader for briefs and notes. All text is escaped
 * first and only then wrapped in tags, and links are limited to http(s) and
 * mailto, so a document can never inject markup or script.
 */
const escapeHTML = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(raw: string): string {
  let text = escapeHTML(raw);
  const codes: string[] = [];
  text = text.replace(/`([^`\n]+)`/g, (_, code: string) => { codes.push(code); return `\u0000${codes.length - 1}\u0000`; });
  text = text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (match, label: string, url: string) => {
    const clean = url.replace(/&amp;/g, '&');
    return /^(https?:\/\/|mailto:)/i.test(clean)
      ? `<a href="${escapeHTML(clean)}" target="_blank" rel="noreferrer noopener">${label}</a>`
      : match;
  });
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return text.replace(/\u0000(\d+)\u0000/g, (_, index: string) => `<code>${codes[Number(index)]}</code>`);
}

export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const html: string[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | undefined;
  let fence: string[] | undefined;

  const flushParagraph = () => { if (paragraph.length) { html.push(`<p>${inline(paragraph.join(' '))}</p>`); paragraph = []; } };
  const flushList = () => {
    if (!list) return;
    const tag = list.ordered ? 'ol' : 'ul';
    html.push(`<${tag}>${list.items.map((item) => `<li>${inline(item)}</li>`).join('')}</${tag}>`);
    list = undefined;
  };

  const cells = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
  const isRow = (row: string | undefined) => row !== undefined && /^\s*\|.*\|\s*$/.test(row);
  const isDivider = (row: string | undefined) => row !== undefined && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(row) && row.includes('|');

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!fence && isRow(line) && isDivider(lines[index + 1])) {
      flushParagraph(); flushList();
      const head = cells(line);
      const body: string[][] = [];
      index += 2;
      while (index < lines.length && isRow(lines[index])) { body.push(cells(lines[index])); index += 1; }
      index -= 1;
      html.push(`<table><thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join('')}</tr></thead><tbody>${
        body.map((row) => `<tr>${head.map((_, column) => `<td>${inline(row[column] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (fence) {
      if (/^```/.test(line)) { html.push(`<pre><code>${escapeHTML(fence.join('\n'))}</code></pre>`); fence = undefined; }
      else fence.push(line);
      continue;
    }
    if (/^```/.test(line)) { flushParagraph(); flushList(); fence = []; continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) { flushParagraph(); flushList(); html.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`); continue; }
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) { flushParagraph(); flushList(); html.push('<hr>'); continue; }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      flushParagraph();
      const ordered = Boolean(numbered);
      if (list && list.ordered !== ordered) flushList();
      list ??= { ordered, items: [] };
      list.items.push((bullet ?? numbered)![1]);
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) { flushParagraph(); flushList(); html.push(`<blockquote>${inline(quote[1])}</blockquote>`); continue; }
    if (line.trim() === '') { flushParagraph(); flushList(); continue; }
    flushList();
    paragraph.push(line.trim());
  }
  if (fence) html.push(`<pre><code>${escapeHTML(fence.join('\n'))}</code></pre>`);
  flushParagraph();
  flushList();
  return html.join('\n');
}
