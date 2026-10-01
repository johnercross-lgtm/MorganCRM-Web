import type { Message } from './types';

export type TimelineEntry = {
  key: string;
  message: Message;
  members: Message[];
  caption: string;
};

function canJoinAlbum(message: Message): boolean {
  return Boolean(
    message.mediaAlbumID &&
    !message.serviceText &&
    (message.media?.kind === 'photo' ||
      message.media?.kind === 'video')
  );
}

/**
 * One visual row per Telegram album.
 * Original messages and their IDs remain intact for replies,
 * forwarding, pagination and WebSocket updates.
 */
export function groupMediaAlbums(messages: Message[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];

  for (const message of messages) {
    const previous = entries.at(-1);

    if (
      previous &&
      canJoinAlbum(message) &&
      canJoinAlbum(previous.message) &&
      previous.message.mediaAlbumID === message.mediaAlbumID &&
      previous.message.chatID === message.chatID &&
      previous.message.senderID === message.senderID &&
      previous.message.isOutgoing === message.isOutgoing
    ) {
      previous.members.push(message);

      if (!previous.caption && message.text.trim()) {
        previous.caption = message.text;
      }
      continue;
    }

    entries.push({
      key: message.id,
      message,
      members: [message],
      caption: message.text,
    });
  }

  return entries;
}
