import type { ChatParticipant, ComposerMention, Mention } from './types';

/** The link scheme a mention is rendered with inside message markdown. */
export const MENTION_SCHEME = 'mention:';

/** A public Telegram username: 5–32 characters, letters, digits, underscore. */
const USERNAME = /(^|[^\w@./:])@([A-Za-z][A-Za-z0-9_]{3,31})(?![\w@])/g;

export type MentionIdentity = { userID?: string; username?: string };

export function isMentionOf(mention: Mention, me?: MentionIdentity): boolean {
  if (!me) return false;
  if (mention.userID && me.userID && mention.userID === me.userID) return true;
  return Boolean(mention.username && me.username && mention.username.toLowerCase() === me.username.toLowerCase());
}

/**
 * Every mention in a text: the ones Telegram marked, plus plain `@username`
 * that it has not (a pending bubble, an old cached message). Marked ranges win;
 * a detected one is only added where nothing was marked.
 */
export function allMentions(text: string, marked: Mention[] = []): Mention[] {
  const result = marked
    .filter((mention) => mention.offset >= 0 && mention.length > 0 && mention.offset + mention.length <= text.length)
    .map((mention) => ({ ...mention }));
  const overlaps = (start: number, end: number) =>
    result.some((mention) => start < mention.offset + mention.length && mention.offset < end);

  for (const match of text.matchAll(USERNAME)) {
    const start = (match.index ?? 0) + match[1].length;
    const end = start + 1 + match[2].length;
    if (!overlaps(start, end)) result.push({ offset: start, length: end - start, username: match[2] });
  }
  return result.sort((left, right) => left.offset - right.offset);
}

/**
 * The message text as markdown, with each mention turned into a link the
 * renderer recognises. Only the mention ranges are touched, so the rest of the
 * text — and any markdown in it — reads exactly as before.
 */
export function withMentionLinks(text: string, marked: Mention[] = []): string {
  const mentions = allMentions(text, marked);
  if (mentions.length === 0) return text;
  let output = '';
  let cursor = 0;
  for (const mention of mentions) {
    if (mention.offset < cursor) continue;
    output += text.slice(cursor, mention.offset);
    const label = text.slice(mention.offset, mention.offset + mention.length).replace(/([\\[\]])/g, '\\$1');
    const target = mention.userID ? `${MENTION_SCHEME}id:${mention.userID}` : `${MENTION_SCHEME}user:${mention.username}`;
    output += `[${label}](${target})`;
    cursor = mention.offset + mention.length;
  }
  return output + text.slice(cursor);
}

/** What a mention link points at, or `undefined` for any other link. */
export function parseMentionHref(href?: string): MentionIdentity | undefined {
  if (!href?.startsWith(MENTION_SCHEME)) return undefined;
  const value = href.slice(MENTION_SCHEME.length);
  if (value.startsWith('id:')) return { userID: value.slice(3) };
  if (value.startsWith('user:')) return { username: value.slice(5) };
  return undefined;
}

/** The `@query` the caret is in, if any — the trigger for suggestions. */
export function activeMentionQuery(text: string, caret: number): { start: number; query: string } | undefined {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([\p{L}\p{N}_]{0,32})$/u.exec(before);
  if (!match) return undefined;
  return { start: caret - match[2].length - 1, query: match[2] };
}

/** Participants that fit a typed query, best first. */
export function matchParticipants(participants: ChatParticipant[], query: string, excludeUserID?: string): ChatParticipant[] {
  const needle = query.trim().toLowerCase();
  const ranked = participants
    .filter((participant) => participant.id !== excludeUserID)
    .map((participant) => {
      const name = participant.name.toLowerCase();
      const username = participant.username?.toLowerCase() ?? '';
      let rank = -1;
      if (!needle) rank = 3;
      else if (username.startsWith(needle)) rank = 0;
      else if (name.startsWith(needle) || name.split(/\s+/).some((part) => part.startsWith(needle))) rank = 1;
      else if (username.includes(needle) || name.includes(needle)) rank = 2;
      return { participant, rank };
    })
    .filter((entry) => entry.rank >= 0)
    .sort((left, right) => left.rank - right.rank || Number(left.participant.isBot) - Number(right.participant.isBot));
  return ranked.map((entry) => entry.participant).slice(0, 8);
}

/** A mention of someone without a username, waiting to be placed when the text is sent. */
export type PendingMention = { name: string; userID: string };

/**
 * Replaces `@query` with the chosen person.
 *
 * Someone with a username becomes plain `@username` — Telegram recognises it
 * by itself. Someone without one becomes their name, remembered so it can be
 * sent as a mention that still notifies them.
 */
export function insertMention(
  text: string,
  start: number,
  caret: number,
  participant: ChatParticipant,
): { text: string; caret: number; pending?: PendingMention } {
  const label = participant.username ? `@${participant.username}` : participant.name;
  const next = `${text.slice(0, start)}${label} ${text.slice(caret)}`;
  return {
    text: next,
    caret: start + label.length + 1,
    pending: participant.username ? undefined : { name: participant.name, userID: participant.id },
  };
}

/**
 * Where the remembered name-mentions ended up after editing. Each is looked for
 * in order after the previous one; a name the user has since deleted is
 * simply not sent as a mention.
 */
export function placeMentions(text: string, pending: PendingMention[]): ComposerMention[] {
  const placed: ComposerMention[] = [];
  let from = 0;
  for (const mention of pending) {
    const index = text.indexOf(mention.name, from);
    if (index < 0) continue;
    placed.push({ offset: index, length: mention.name.length, userID: mention.userID });
    from = index + mention.name.length;
  }
  return placed;
}
