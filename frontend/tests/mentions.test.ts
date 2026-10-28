import { describe, expect, it } from 'vitest';
import {
  activeMentionQuery, allMentions, insertMention, isMentionOf, matchParticipants,
  parseMentionHref, placeMentions, withMentionLinks,
} from '@/lib/mentions';
import type { ChatParticipant } from '@/lib/types';

const people: ChatParticipant[] = [
  { id: '1', name: 'Andrii Fedoriak', username: 'AndriiFedoriak', isBot: false },
  { id: '2', name: 'Ольга Точенюк', username: 'olha_tochenyuk', isBot: false },
  { id: '3', name: 'Oleksandr(ES)', isBot: false },
  { id: '4', name: 'Анастасія Бухгалтер MyChatBot', username: 'buhgalter_mychatbot', isBot: true },
];

describe('mentions in a message', () => {
  it('keeps the ranges Telegram marked and finds plain @usernames it did not', () => {
    const text = 'Привет @eugen_ta и Oleksandr(ES)';
    const found = allMentions(text, [{ offset: 19, length: 13, userID: '3' }]);
    expect(found).toEqual([
      { offset: 7, length: 9, username: 'eugen_ta' },
      { offset: 19, length: 13, userID: '3' },
    ]);
  });

  it('does not treat an email or a link as a mention', () => {
    expect(allMentions('пишите на team@mychatbot.app или https://t.me/@foo_bar')).toEqual([]);
  });

  it('turns mentions into links and leaves everything else as written', () => {
    expect(withMentionLinks('Глянь, @olha_tochenyuk, **срочно**'))
      .toBe('Глянь, [@olha_tochenyuk](mention:user:olha_tochenyuk), **срочно**');
    expect(withMentionLinks('Ок [1]', [{ offset: 0, length: 2, userID: '9' }])).toBe('[Ок](mention:id:9) [1]');
  });

  it('reads a mention link back', () => {
    expect(parseMentionHref('mention:id:42')).toEqual({ userID: '42' });
    expect(parseMentionHref('mention:user:eugen_ta')).toEqual({ username: 'eugen_ta' });
    expect(parseMentionHref('https://example.com')).toBeUndefined();
  });

  it('recognises a mention of you by id or by username, case-insensitively', () => {
    const me = { userID: '7', username: 'eugen_ta' };
    expect(isMentionOf({ offset: 0, length: 3, userID: '7' }, me)).toBe(true);
    expect(isMentionOf({ offset: 0, length: 9, username: 'Eugen_TA' }, me)).toBe(true);
    expect(isMentionOf({ offset: 0, length: 9, username: 'someone' }, me)).toBe(false);
  });
});

describe('mentions in the composer', () => {
  it('opens suggestions only for an @ that starts a word', () => {
    expect(activeMentionQuery('Привет @оль', 11)).toEqual({ start: 7, query: 'оль' });
    expect(activeMentionQuery('@', 1)).toEqual({ start: 0, query: '' });
    expect(activeMentionQuery('mail@host', 9)).toBeUndefined();
    expect(activeMentionQuery('@olha готово', 12)).toBeUndefined();
  });

  it('ranks a username prefix first and keeps bots last', () => {
    expect(matchParticipants(people, 'olh').map((p) => p.id)).toEqual(['2']);
    // Latin «a»: Andrii's username starts with it; everyone else only contains it, the bot last.
    expect(matchParticipants(people, 'a').map((p) => p.id)).toEqual(['1', '2', '3', '4']);
    // Cyrillic «а» starts a word only in the bot's name.
    expect(matchParticipants(people, 'ана').map((p) => p.id)).toEqual(['4']);
    expect(matchParticipants(people, '', '1').map((p) => p.id)).toEqual(['2', '3', '4']);
  });

  it('inserts @username for people who have one', () => {
    expect(insertMention('Привет @ol', 7, 10, people[1])).toEqual({ text: 'Привет @olha_tochenyuk ', caret: 23, pending: undefined });
  });

  it('inserts the name and remembers who it is for people without a username', () => {
    const result = insertMention('@ole', 0, 4, people[2]);
    expect(result.text).toBe('Oleksandr(ES) ');
    expect(result.pending).toEqual({ name: 'Oleksandr(ES)', userID: '3' });
  });

  it('finds remembered mentions after editing and drops deleted ones', () => {
    const pending = [{ name: 'Oleksandr(ES)', userID: '3' }, { name: 'Ivan', userID: '5' }];
    expect(placeMentions('Да, Oleksandr(ES), смотрите', pending)).toEqual([{ offset: 4, length: 13, userID: '3' }]);
  });
});
