import { formatBps, formatCopper, formatCount, KIND_LABELS, type Opportunity } from './azeroth';

const DISCLAIMER = 'Алгоритмическая оценка по стаканам заявок, не гарантия прибыли. Данные: tk.gg, Umbral Market, Forever AH; игровые данные принадлежат Blizzard Entertainment.';

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function rows(o: Opportunity): [string, string][] {
  return [
    ['Нужен капитал', formatCopper(o.capitalCopper)],
    ['Прибыль (оценка)', formatCopper(o.profitCopper)],
    ['Рентабельность', formatBps(o.roiBps)],
    ['Партия', `${formatCount(o.count)} → ${formatCount(o.outputUnits)} шт.`],
    ['Продажи/сут ≈', o.soldPerDay === null || o.soldPerDay === undefined ? '—' : `≥ ${formatCount(o.soldPerDay)}`],
    ['Глубина (+5 %)', formatCount(o.depth?.unitsWithin5pct ?? null)],
    ['Комиссия + залог', formatCopper(o.feeCopper + o.depositLossCopper)],
  ];
}

export function opportunityText(o: Opportunity, now: Date = new Date()): string {
  const lines = [`${KIND_LABELS[o.kind] ?? o.kind}: ${o.title}`, ''];
  for (const [k, v] of rows(o)) lines.push(`${k}: ${v}`);
  if (o.explanation) lines.push('', o.explanation);
  if (o.steps.length) lines.push('', 'Шаги:', ...o.steps.map((s, i) => `${i + 1}. ${s}`));
  if (o.risks.length) lines.push('', 'Риски:', ...o.risks.map((r) => `• ${r}`));
  lines.push('', `${DISCLAIMER} Снято ${now.toLocaleString('ru-RU')}.`);
  return lines.join('\n');
}

export function opportunitiesText(list: Opportunity[], now: Date = new Date()): string {
  return list.map((o) => opportunityText(o, now)).join('\n\n────────────\n\n');
}

export function opportunitiesMarkdown(list: Opportunity[], now: Date = new Date()): string {
  const body = list.map((o) => {
    const parts = [`## ${o.title}`, `*${KIND_LABELS[o.kind] ?? o.kind}*`, '', ...rows(o).map(([k, v]) => `- **${k}:** ${v}`)];
    if (o.explanation) parts.push('', o.explanation);
    if (o.steps.length) parts.push('', '**Шаги**', '', ...o.steps.map((s, i) => `${i + 1}. ${s}`));
    if (o.risks.length) parts.push('', '**Риски**', '', ...o.risks.map((r) => `- ${r}`));
    return parts.join('\n');
  });
  return `# Azeroth Capital — возможности\n\n${body.join('\n\n---\n\n')}\n\n_${DISCLAIMER} Снято ${now.toLocaleString('ru-RU')}._\n`;
}

export function opportunitiesHtml(list: Opportunity[], now: Date = new Date()): string {
  const cards = list.map((o) => `<section><div class="k">${escapeHtml(KIND_LABELS[o.kind] ?? o.kind)}</div><h2>${escapeHtml(o.title)}</h2>
<table>${rows(o).map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('')}</table>
${o.explanation ? `<p>${escapeHtml(o.explanation)}</p>` : ''}
${o.steps.length ? `<h3>Шаги</h3><ol>${o.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>` : ''}
${o.risks.length ? `<h3>Риски</h3><ul class="r">${o.risks.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>` : ''}</section>`).join('');
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Azeroth Capital — возможности</title><style>
body{font:13px/1.5 -apple-system,Helvetica,Arial,sans-serif;color:#111;margin:24px}
h1{font-size:20px;margin:0 0 4px}.m{color:#666;margin-bottom:16px}
section{border:1px solid #ccc;border-radius:8px;padding:12px 14px;margin:0 0 12px;break-inside:avoid}
.k{font-size:11px;text-transform:uppercase;color:#666}h2{font-size:16px;margin:2px 0 8px}h3{font-size:13px;margin:10px 0 2px}
table{border-collapse:collapse}th{text-align:left;font-weight:500;color:#555;padding:1px 16px 1px 0}td{font-weight:600}
ul.r li{color:#9a5b00}.f{color:#666;font-size:11px;margin-top:14px}
</style></head><body><h1>Azeroth Capital — возможности</h1><div class="m">${escapeHtml(now.toLocaleString('ru-RU'))}</div>${cards}<div class="f">${escapeHtml(DISCLAIMER)}</div></body></html>`;
}

/** Opens the system print dialog (Save as PDF) for an HTML document via a hidden iframe. */
export function printHtml(html: string): void {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.srcdoc = html;
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
  };
  document.body.appendChild(frame);
}

export function downloadText(name: string, text: string, type = 'text/markdown'): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return; } catch { /* permission denied — fall back */ }
  }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
}

/** Web Share where available, otherwise copies. Returns which path was used. */
export async function shareText(title: string, text: string): Promise<'shared' | 'copied'> {
  if (typeof navigator.share === 'function') {
    try { await navigator.share({ title, text }); return 'shared'; } catch (e) { if ((e as Error).name === 'AbortError') return 'shared'; }
  }
  await copyText(text);
  return 'copied';
}
