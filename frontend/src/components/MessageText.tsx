'use client';

import { memo } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { SmartLink } from './LinkActions';
import { MENTION_SCHEME, isMentionOf, parseMentionHref, withMentionLinks } from '@/lib/mentions';
import { usePeople } from '@/lib/people-context';
import type { Mention } from '@/lib/types';

/** Mention links are ours; every other URL still goes through the safe default. */
function urlTransform(url: string): string {
  return url.startsWith(MENTION_SCHEME) ? url : defaultUrlTransform(url);
}

/**
 * A message's text: markdown as before, plus clickable @-mentions and links
 * that carry their own toolkit. A mention of you is highlighted and is not a
 * button — there is no chat with yourself worth opening from it.
 */
export const MessageText = memo(function MessageText({ text, mentions, chatID, className = '' }: {
  text: string;
  mentions?: Mention[];
  chatID?: string;
  className?: string;
}) {
  const people = usePeople();
  return (
    <div className={`message-text message-markdown ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={urlTransform}
        components={{
          a: ({ children, href }) => {
            const person = parseMentionHref(href);
            if (person) {
              const mention: Mention = { offset: 0, length: 0, ...person };
              if (isMentionOf(mention, people.me)) {
                return <span className="mention-link mention-me" title="Это вы">{children}</span>;
              }
              return (
                <button
                  type="button"
                  className="mention-link"
                  title="Открыть личный чат"
                  onClick={(event) => { event.stopPropagation(); void people.openPerson(person); }}
                >
                  {children}
                </button>
              );
            }
            return href ? <SmartLink href={href} chatID={chatID}>{children}</SmartLink> : <>{children}</>;
          },
        }}
      >
        {withMentionLinks(text, mentions)}
      </ReactMarkdown>
    </div>
  );
});
