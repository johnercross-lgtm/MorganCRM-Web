'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

export function GoogleCalendarDescription({
  description,
}: {
  description: string;
}) {
  const [content, setContent] = useState<ReactNode[] | null>(null);

  useEffect(() => {
    const doc = new DOMParser().parseFromString(description, 'text/html');
    const result: ReactNode[] = [];
    let key = 0;

    const walk = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        result.push(node.textContent ?? '');
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const element = node as Element;
      const tag = element.tagName.toLowerCase();

      if (['script', 'style', 'iframe', 'object', 'svg'].includes(tag)) return;

      if (tag === 'br') {
        result.push('\n');
        return;
      }

      if (tag === 'a') {
        const href = element.getAttribute('href') ?? '';

        try {
          const url = new URL(href);

          if (url.protocol === 'https:' || url.protocol === 'http:') {
            result.push(
              <a
                key={key++}
                href={url.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {element.textContent?.trim() || url.href}
              </a>
            );
            return;
          }
        } catch {
          // Invalid links are displayed as ordinary text.
        }
      }

      const block = ['p', 'div', 'li', 'h1', 'h2', 'h3'].includes(tag);

      if (block && result.length) result.push('\n');
      element.childNodes.forEach(walk);
      if (block) result.push('\n');
    };

    doc.body.childNodes.forEach(walk);
    setContent(result);
  }, [description]);

  return (
    <p className="focus-event-hover-description">
      {content ?? ''}
    </p>
  );
}
