import { describe, expect, it } from 'vitest';
import { groupMediaAlbums } from '@/lib/album-layout';
import { makeMessage } from './factories';

function photo(
  id: string,
  albumID?: string,
  text = '',
  senderID = '100',
) {
  return makeMessage({
    id,
    text,
    senderID,
    mediaAlbumID: albumID,
    media: {
      kind: 'photo',
      fileID: id,
      name: 'Фото',
    },
  });
}

describe('Telegram album grouping', () => {
  it('groups three photos into one visual entry', () => {
    const entries = groupMediaAlbums([
      photo('1', 'album-a', 'Мои фотографии'),
      photo('2', 'album-a'),
      photo('3', 'album-a'),
    ]);

    expect(entries).toHaveLength(1);
    expect(entries[0].members.map((m) => m.id))
      .toEqual(['1', '2', '3']);
    expect(entries[0].caption).toBe('Мои фотографии');
  });

  it('finds a caption even if it is on the last photo', () => {
    const entries = groupMediaAlbums([
      photo('1', 'album-a'),
      photo('2', 'album-a', 'Подпись снизу'),
    ]);

    expect(entries[0].caption).toBe('Подпись снизу');
  });

  it('does not combine albums from different senders', () => {
    const entries = groupMediaAlbums([
      photo('1', 'album-a', '', '100'),
      photo('2', 'album-a', '', '200'),
    ]);

    expect(entries).toHaveLength(2);
  });

  it('keeps separate albums and ordinary photos separate', () => {
    const entries = groupMediaAlbums([
      photo('1', 'album-a'),
      photo('2', 'album-a'),
      photo('3'),
      photo('4', 'album-b'),
      photo('5', 'album-b'),
    ]);

    expect(entries.map((entry) => entry.members.length))
      .toEqual([2, 1, 2]);
  });

  it('does not combine incoming and outgoing messages', () => {
    const incoming = photo('1', 'album-a');
    const outgoing = {
      ...photo('2', 'album-a'),
      isOutgoing: true,
    };

    expect(groupMediaAlbums([incoming, outgoing]))
      .toHaveLength(2);
  });
});
