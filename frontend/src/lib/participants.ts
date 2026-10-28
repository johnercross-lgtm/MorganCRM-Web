import { api } from './api';
import type { ChatParticipant } from './types';

/**
 * Members of a group, asked for once per chat and kept for a few minutes.
 * The composer asks on every `@`; the header asks when its list opens.
 */
const cache = new Map<string, { at: number; request: Promise<ChatParticipant[]> }>();
const LIFETIME = 5 * 60_000;

export function loadChatParticipants(chatID: string): Promise<ChatParticipant[]> {
  const cached = cache.get(chatID);
  if (cached && Date.now() - cached.at < LIFETIME) return cached.request;
  const request = api.participants(chatID).catch((error) => {
    cache.delete(chatID);
    throw error;
  });
  cache.set(chatID, { at: Date.now(), request });
  return request;
}

/** Asks the open composer of `chatID` to insert a mention of this person. */
export function requestMention(chatID: string, participant: ChatParticipant): void {
  window.dispatchEvent(new CustomEvent('morgancrm:mention', { detail: { chatID, participant } }));
}
