'use client';

import { createContext, useContext } from 'react';
import type { MentionIdentity } from './mentions';
import type { PersonTarget } from './types';

/**
 * What any message, mention or participant row needs to act on a person:
 * who "you" are, and how to open someone's chat. Provided once by the
 * workspace instead of being threaded through every level of the timeline.
 */
export type PeopleActions = {
  me?: MentionIdentity;
  openPerson: (target: PersonTarget) => Promise<void>;
  /** Keeps a link on the client's card. */
  saveLink?: (chatID: string, title: string, url: string) => Promise<void>;
};

const PeopleContext = createContext<PeopleActions>({ openPerson: async () => undefined });

export const PeopleProvider = PeopleContext.Provider;

export function usePeople(): PeopleActions {
  return useContext(PeopleContext);
}
