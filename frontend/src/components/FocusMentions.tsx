'use client';

import { useMemo, useState } from 'react';
import { AtSign, CheckCheck, CornerUpLeft } from 'lucide-react';
import { ChatAvatar } from './ChatAvatar';
import { formatListTime } from '@/lib/crm';
import { allMentions, isMentionOf, type MentionIdentity } from '@/lib/mentions';
import type { MentionFeedItem } from '@/lib/types';

/**
 * Where you were tagged — and only that.
 *
 * Telegram files two things under mentions: being named with @ (or by name),
 * and a reply to one of your messages. Both are listed, each marked for what
 * it is, newest first; Telegram's own unread state decides the dot.
 */
export function FocusMentions({ items: loaded, me, onOpen, onReadAll }: {
  /** `undefined` while the list is still being gathered. */
  items?: MentionFeedItem[];
  me?: MentionIdentity;
  onOpen: (item: MentionFeedItem) => void;
  onReadAll: (chatIDs: string[]) => void;
}) {
  const [onlyUnread, setOnlyUnread] = useState(false);
  const items = loaded ?? [];
  const unread = items.filter((item) => item.isUnread);
  const shown = onlyUnread ? unread : items;
  const unreadChats = useMemo(() => [...new Set(unread.map((item) => item.chatID))], [unread]);

  return (
    <section className="focus-bento-card focus-bento-mentions" aria-label="Упоминания">
      <div className="bento-card-header">
        <div>
          <h2><AtSign size={14} /> Упоминания</h2>
          <p>Где вас отметили через @ и ответили на ваши сообщения</p>
        </div>
        <div className="mentions-tools">
          <div className="mentions-filter" role="group" aria-label="Показывать">
            <button type="button" className={!onlyUnread ? 'active' : ''} onClick={() => setOnlyUnread(false)}>
              Все <small>{items.length}</small>
            </button>
            <button type="button" className={onlyUnread ? 'active' : ''} onClick={() => setOnlyUnread(true)}>
              Новые <small>{unread.length}</small>
            </button>
          </div>
          {unreadChats.length > 0 && (
            <button type="button" className="mentions-read-all" onClick={() => onReadAll(unreadChats)} title="Отметить все упоминания прочитанными">
              <CheckCheck size={14} /> Прочитано
            </button>
          )}
        </div>
      </div>

      {shown.length ? (
        <div className="mention-feed">
          {shown.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`mention-feed-row ${item.isUnread ? 'unread' : ''}`}
              onClick={() => onOpen(item)}
              title="Открыть сообщение"
            >
              <ChatAvatar id={item.chatID} title={item.chatTitle} fileID={item.chatAvatarFileID} />
              <span className="mention-feed-copy">
                <span className="mention-feed-top">
                  <b>{item.senderName || 'Участник'}</b>
                  <span className="mention-feed-chat">в {item.chatTitle}</span>
                  {item.kind === 'reply' && <em className="mention-kind"><CornerUpLeft size={10} /> ответ вам</em>}
                </span>
                <span className="mention-feed-text"><HighlightedText item={item} me={me} /></span>
              </span>
              <span className="mention-feed-side">
                <time>{formatListTime(item.date)}</time>
                {item.isUnread && <i className="mention-dot" aria-label="Не прочитано" />}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="bento-soft-empty" aria-busy={!loaded}>
          {!loaded ? 'Собираю упоминания из рабочих групп…'
            : onlyUnread ? 'Новых упоминаний нет.' : 'Пока никто вас не отметил в рабочих группах.'}
        </div>
      )}
    </section>
  );
}

/** The snippet with mentions of you emphasised, other mentions softly marked. */
function HighlightedText({ item, me }: { item: MentionFeedItem; me?: MentionIdentity }) {
  const text = item.text.replace(/\s+/g, ' ').trim();
  // The server's ranges are against the original text; whitespace folding
  // would shift them, so detection runs again on the folded snippet.
  const mentions = text === item.text ? allMentions(text, item.mentions) : allMentions(text);
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const mention of mentions) {
    if (mention.offset < cursor) continue;
    parts.push(text.slice(cursor, mention.offset));
    const label = text.slice(mention.offset, mention.offset + mention.length);
    parts.push(
      <mark key={mention.offset} className={isMentionOf(mention, me) ? 'mention-me' : 'mention-other'}>{label}</mark>,
    );
    cursor = mention.offset + mention.length;
  }
  parts.push(text.slice(cursor));
  return <>{parts}</>;
}
