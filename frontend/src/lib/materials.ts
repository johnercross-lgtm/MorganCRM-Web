import type { SharedKind } from './types';

export type MaterialTab = SharedKind | 'groups';

export const MATERIAL_TABS: { id: MaterialTab; title: string }[] = [
  { id: 'media', title: 'Медиа' },
  { id: 'files', title: 'Файлы' },
  { id: 'music', title: 'Музыка' },
  { id: 'voice', title: 'Голосовые' },
  { id: 'links', title: 'Ссылки' },
  { id: 'gifs', title: 'GIF' },
  { id: 'groups', title: 'Группы' },
];

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"'«»]+/gi;

/** Every web address in a message's text, once each, without the punctuation a sentence puts after it. */
export function extractLinks(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const cleaned = match[0].replace(/[.,;:!?)\]}»”’]+$/u, '');
    const href = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    if (!seen.has(href)) { seen.add(href); result.push(href); }
  }
  return result;
}

export function hostOf(href: string): string {
  try { return new URL(href).hostname.replace(/^www\./, ''); } catch { return href; }
}
