import { mergeMessagePage, removeMessages, upsertLiveMessage } from './history';
import type { Message, MessagePage } from './types';

/**
 * One owner for every chat's message window and for the life of each send.
 *
 * A send reaches the browser through three independent channels: the HTTP
 * answer (draft → Telegram's temporary id), the WebSocket (temporary message
 * created, then temporary → final id) and history pages (a snapshot of the
 * server window). None of them arrives in a guaranteed order. Deciding what a
 * send looks like in several places — a pending ref here, a finalized set
 * there, a history merge somewhere else — is what let a response that arrived
 * after its own confirmation put the temporary copy back next to the final
 * one. Every source now goes through `reduceConversation`, which applies it
 * against the latest state, in arrival order.
 *
 * Identity rules:
 * - the HTTP answer is the only authoritative link between a draft and a
 *   Telegram temporary id;
 * - `previousMessageID` on a WebSocket event is the only authoritative link
 *   between a temporary id and its final id — once seen, that temporary id is
 *   finished and nothing may draw it again;
 * - a WebSocket temporary message arriving before the HTTP answer may be
 *   claimed by a waiting draft with the same request, only so the draft does
 *   not sit next to it for those milliseconds. A claim is never used to delete
 *   anything that is not the claimer's own draft, and the HTTP answer
 *   overrides it.
 */

export type OutgoingSend = {
  draftID: string;
  draft: Message;
  text: string;
  replyTo?: string;
  /** Telegram's temporary id for this send, once known. */
  tempID?: string;
  /** `true` when `tempID` came from the HTTP answer rather than a claim. */
  confirmed: boolean;
};

export type OutgoingChat = {
  sends: OutgoingSend[];
  /** Finished temporary ids → the id that replaced them ('' when deleted). */
  finalized: ReadonlyMap<string, string>;
};

export type ConversationState = {
  pages: Record<string, MessagePage>;
  outgoing: Record<string, OutgoingChat>;
};

export type EventSource = 'http' | 'ws' | 'history';

export type ConversationAction =
  | { type: 'send.started'; chatID: string; draft: Message; text: string; replyTo?: string }
  | { type: 'send.acknowledged'; chatID: string; draftID?: string; message: Message }
  | { type: 'send.rejected'; chatID: string; draftID: string; reason: string }
  | { type: 'live'; chatID: string; event: 'created' | 'updated' | 'failed'; message: Message; previousMessageID?: string }
  | { type: 'deleted'; chatID: string; messageID: string }
  | { type: 'page'; chatID: string; page: MessagePage; direction: 'replace' | 'older' | 'newer'; origin: string };

/** Diagnostics only: identifiers and states, never message text. */
export type SendTraceEntry = {
  at: number;
  action: ConversationAction['type'];
  source: EventSource;
  chatID: string;
  draftID?: string;
  tempID?: string;
  finalID?: string;
  origin?: string;
  note: string[];
  before: Record<string, string>;
  after: Record<string, string>;
  pending: Array<{ draftID: string; tempID?: string; confirmed: boolean }>;
  violations: string[];
};

export const EMPTY_CONVERSATION: ConversationState = { pages: {}, outgoing: {} };
const EMPTY_CHAT: OutgoingChat = { sends: [], finalized: new Map() };
const MAX_FINALIZED = 512;

export function isTemporaryTelegramID(id: string): boolean {
  const value = Number(id);
  return Number.isFinite(value) && value < 0;
}

/** Drafts carry a local, non-numeric id until the server names them. */
function isLocalDraftID(id: string): boolean {
  return !Number.isFinite(Number(id));
}

/** TDLib trims the text it sends and drops carriage returns. */
function normalizedText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

function sameRequest(send: OutgoingSend, message: Message): boolean {
  return normalizedText(send.text) === normalizedText(message.text)
    && (send.replyTo ?? '') === (message.replyToMessageID ?? '');
}

class ChatWork {
  page: MessagePage | undefined;
  sends: OutgoingSend[];
  finalized: Map<string, string>;
  readonly note: string[] = [];

  constructor(page: MessagePage | undefined, chat: OutgoingChat) {
    this.page = page;
    this.sends = chat.sends.map((send) => ({ ...send }));
    this.finalized = new Map(chat.finalized);
  }

  owner(tempID: string): OutgoingSend | undefined {
    return this.sends.find((send) => send.tempID === tempID);
  }

  send(draftID: string | undefined): OutgoingSend | undefined {
    return draftID ? this.sends.find((send) => send.draftID === draftID) : undefined;
  }

  has(id: string): boolean {
    return this.page?.messages.some((message) => message.id === id) ?? false;
  }

  remove(...ids: Array<string | undefined>) {
    const set = new Set(ids.filter((id): id is string => Boolean(id)));
    this.page = removeMessages(this.page, set);
  }

  upsert(message: Message) {
    this.page = upsertLiveMessage(this.page, message);
  }

  detach(send: OutgoingSend) {
    this.sends = this.sends.filter((item) => item !== send);
  }

  finish(tempID: string, finalID: string) {
    this.finalized.delete(tempID);
    this.finalized.set(tempID, finalID);
    while (this.finalized.size > MAX_FINALIZED) {
      const oldest = this.finalized.keys().next().value;
      if (oldest === undefined) break;
      this.finalized.delete(oldest);
    }
  }

  /** A waiting draft adopts a temporary message nobody owns yet. */
  claim(message: Message): OutgoingSend | undefined {
    if (!message.isOutgoing || !isTemporaryTelegramID(message.id) || this.owner(message.id)) return undefined;
    const send = this.sends.find((item) => !item.tempID && sameRequest(item, message));
    if (!send) return undefined;
    send.tempID = message.id;
    send.confirmed = false;
    this.note.push(`claimed ${message.id} for ${send.draftID}`);
    return send;
  }

  /** Gives a draft its own bubble back after its claim is withdrawn. */
  release(send: OutgoingSend) {
    this.note.push(`released ${send.tempID ?? '-'} from ${send.draftID}`);
    send.tempID = undefined;
    send.confirmed = false;
    this.upsert(send.draft);
  }
}

export function reduceConversation(
  state: ConversationState,
  action: ConversationAction,
): { state: ConversationState; trace?: SendTraceEntry } {
  const chatID = action.chatID;
  const previous = state.outgoing[chatID] ?? EMPTY_CHAT;
  const work = new ChatWork(state.pages[chatID], previous);
  const watched = new Set<string>();
  let traced = false;
  let source: EventSource = 'ws';
  let draftID: string | undefined;
  let tempID: string | undefined;
  let finalID: string | undefined;
  let origin: string | undefined;

  switch (action.type) {
    case 'send.started': {
      source = 'http';
      traced = true;
      draftID = action.draft.id;
      // A retry reuses its failed draft's identity.
      const retried = work.send(action.draft.id);
      if (retried) work.detach(retried);
      work.sends.push({
        draftID: action.draft.id, draft: action.draft, text: action.text, replyTo: action.replyTo, confirmed: false,
      });
      work.upsert(action.draft);
      break;
    }

    case 'send.acknowledged': {
      source = 'http';
      traced = true;
      const message = action.message;
      const send = work.send(action.draftID);
      draftID = action.draftID;
      watched.add(message.id);
      const finishedAs = work.finalized.get(message.id);
      if (finishedAs !== undefined) {
        // The WebSocket already replaced this temporary message: the answer is
        // stale and must not draw the temporary copy again.
        tempID = message.id;
        finalID = finishedAs || undefined;
        work.note.push('answer after finalization: stale, ignored');
        work.remove(send?.draftID, message.id);
        if (send) work.detach(send);
        for (const other of work.sends.filter((item) => item.tempID === message.id)) work.release(other);
        break;
      }
      if (message.sendingState === 'sending' && isTemporaryTelegramID(message.id)) {
        tempID = message.id;
        for (const other of work.sends.filter((item) => item !== send && item.tempID === message.id)) work.release(other);
        if (send) {
          const withdrawn = send.tempID && send.tempID !== message.id ? send.tempID : undefined;
          send.tempID = message.id;
          send.confirmed = true;
          work.remove(send.draftID);
          work.note.push(`linked ${send.draftID} → ${message.id}`);
          if (withdrawn) {
            // The earlier claim was somebody else's temporary message.
            const row = work.page?.messages.find((item) => item.id === withdrawn);
            const claimer = row ? work.claim(row) : undefined;
            if (claimer) work.remove(claimer.draftID);
          }
        }
        work.upsert(message);
        break;
      }
      // Already final (or already failed) when the server answered.
      finalID = message.id;
      if (send) {
        if (send.tempID && send.tempID !== message.id && !send.confirmed) {
          const row = work.page?.messages.find((item) => item.id === send.tempID);
          send.tempID = undefined;
          const claimer = row ? work.claim(row) : undefined;
          if (claimer) work.remove(claimer.draftID);
        }
        work.remove(send.draftID);
        work.detach(send);
      }
      work.upsert(message);
      break;
    }

    case 'send.rejected': {
      source = 'http';
      traced = true;
      draftID = action.draftID;
      const send = work.send(action.draftID);
      if (!send) {
        work.note.push('no waiting send (already reconciled)');
        break;
      }
      // Only a claim can precede a rejection (a confirmed id arrives in the
      // successful answer). The claimed message is real and stays; the draft
      // comes back, failed, so it can be retried in place.
      tempID = send.tempID;
      work.detach(send);
      work.upsert({ ...send.draft, sendingState: `failed:${action.reason}`, isOptimistic: true });
      break;
    }

    case 'live': {
      const message = action.message;
      const previousID = action.previousMessageID;
      traced = Boolean(previousID) || isTemporaryTelegramID(message.id) || work.sends.length > 0;
      watched.add(message.id);
      if (previousID && previousID !== message.id) {
        tempID = previousID;
        finalID = message.id;
        work.finish(previousID, message.id);
        const send = work.owner(previousID) ?? work.claim({ ...message, id: previousID, sendingState: 'sending' });
        draftID = send?.draftID;
        work.remove(previousID, send?.draftID);
        if (send) work.detach(send);
        work.upsert(message);
        work.note.push(`replaced ${previousID} → ${message.id}`);
        break;
      }
      if (work.finalized.has(message.id)) {
        tempID = message.id;
        work.note.push('late event for a finished temporary id: ignored');
        break;
      }
      if (message.isOutgoing && isTemporaryTelegramID(message.id)) {
        tempID = message.id;
        const send = work.owner(message.id) ?? work.claim(message);
        draftID = send?.draftID;
        if (send) {
          work.remove(send.draftID);
          if (action.event === 'failed') work.detach(send);
        }
      }
      work.upsert(message);
      break;
    }

    case 'deleted': {
      const id = action.messageID;
      watched.add(id);
      if (isTemporaryTelegramID(id)) {
        traced = true;
        tempID = id;
        // TDLib may drop a message being sent instead of confirming it. The
        // tombstone keeps a slower answer or page from drawing it again.
        if (!work.finalized.has(id)) work.finish(id, '');
        const send = work.owner(id);
        if (send) work.detach(send);
      }
      work.remove(id);
      break;
    }

    case 'page': {
      source = 'history';
      origin = action.origin;
      const incoming = action.page;
      const stale = incoming.messages.filter((message) => work.finalized.has(message.id));
      const accepted = incoming.messages.filter((message) => !work.finalized.has(message.id));
      const claimedDrafts: string[] = [];
      for (const message of accepted) {
        const send = work.claim(message);
        if (send) claimedDrafts.push(send.draftID);
      }
      if (stale.length) work.note.push(`dropped stale temporary ${stale.map((item) => item.id).join(',')}`);
      traced = stale.length > 0 || claimedDrafts.length > 0 || work.sends.length > 0;
      const before = work.page;
      work.page = mergeMessagePage(before, { ...incoming, messages: accepted }, action.direction);
      if (action.direction === 'replace' && before) {
        const incomingIDs = new Set(accepted.map((message) => message.id));
        const finals = new Set(work.finalized.values());
        const survivors = before.messages.filter((message) => {
          if (incomingIDs.has(message.id)) return false;
          // A draft the server does not know about yet, or a local failure.
          if (isLocalDraftID(message.id)) {
            return work.sends.some((send) => send.draftID === message.id && !send.tempID)
              || message.sendingState.startsWith('failed');
          }
          // A just-confirmed send that a snapshot taken before it lacks.
          return !incoming.hasNewer && finals.has(message.id);
        });
        for (const message of survivors) work.upsert(message);
        if (survivors.length) work.note.push(`kept ${survivors.map((item) => item.id).join(',')}`);
        if (!incoming.hasNewer) {
          for (const send of [...work.sends]) {
            if (!send.tempID || incomingIDs.has(send.tempID)) continue;
            if (send.confirmed) {
              // The server no longer holds it; its finalization, if still
              // coming, needs no owner.
              work.detach(send);
            } else {
              work.release(send);
            }
          }
        }
      }
      work.remove(...claimedDrafts);
      break;
    }
  }

  for (const send of work.sends) { watched.add(send.draftID); if (send.tempID) watched.add(send.tempID); }
  for (const send of previous.sends) { watched.add(send.draftID); if (send.tempID) watched.add(send.tempID); }
  [draftID, tempID, finalID].forEach((id) => { if (id) watched.add(id); });

  const nextChat: OutgoingChat = { sends: work.sends, finalized: work.finalized };
  const pageChanged = work.page !== state.pages[chatID];
  const chatChanged = !sameOutgoing(previous, nextChat);
  const nextState: ConversationState = pageChanged || chatChanged
    ? {
      pages: pageChanged && work.page ? { ...state.pages, [chatID]: work.page } : state.pages,
      outgoing: chatChanged ? { ...state.outgoing, [chatID]: nextChat } : state.outgoing,
    }
    : state;

  if (!traced) return { state: nextState };
  return {
    state: nextState,
    trace: {
      at: Date.now(),
      action: action.type,
      source,
      chatID,
      draftID,
      tempID,
      finalID,
      origin,
      note: work.note,
      before: rowStates(state.pages[chatID], watched),
      after: rowStates(work.page, watched),
      pending: work.sends.map((send) => ({ draftID: send.draftID, tempID: send.tempID, confirmed: send.confirmed })),
      violations: invariantViolations(work.page, nextChat),
    },
  };
}

function sameOutgoing(left: OutgoingChat, right: OutgoingChat): boolean {
  if (left.finalized.size !== right.finalized.size || left.sends.length !== right.sends.length) return false;
  for (const [key, value] of right.finalized) if (left.finalized.get(key) !== value) return false;
  return right.sends.every((send, index) => {
    const other = left.sends[index];
    return other.draftID === send.draftID && other.tempID === send.tempID && other.confirmed === send.confirmed;
  });
}

function rowStates(page: MessagePage | undefined, ids: Set<string>): Record<string, string> {
  const states: Record<string, string> = {};
  for (const id of ids) {
    const rows = page?.messages.filter((message) => message.id === id) ?? [];
    states[id] = rows.length === 0 ? 'absent' : rows.map((row) => row.sendingState.split(':')[0]).join('+');
  }
  return states;
}

/**
 * What "one send, one bubble" means, checked on the state itself so the
 * diagnostics report the first event that breaks it.
 */
export function invariantViolations(page: MessagePage | undefined, chat: OutgoingChat): string[] {
  const violations: string[] = [];
  const ids = new Map<string, number>();
  for (const message of page?.messages ?? []) ids.set(message.id, (ids.get(message.id) ?? 0) + 1);
  for (const [id, count] of ids) if (count > 1) violations.push(`row ${id} drawn ${count} times`);
  for (const [temp, final] of chat.finalized) {
    if (ids.has(temp)) violations.push(`finished temporary ${temp} still drawn${final ? ` beside ${final}` : ''}`);
  }
  for (const send of chat.sends) {
    if (send.tempID && ids.has(send.draftID) && ids.has(send.tempID)) {
      violations.push(`draft ${send.draftID} drawn beside its temporary ${send.tempID}`);
    }
  }
  return violations;
}

export type ConversationStore = {
  getState: () => ConversationState;
  getPages: () => Record<string, MessagePage>;
  subscribe: (listener: () => void) => () => void;
  dispatch: (action: ConversationAction) => void;
};

/**
 * Applies actions synchronously in arrival order, so an HTTP answer decides
 * against everything the WebSocket already delivered — not against a React
 * state snapshot that has not caught up yet.
 */
export function createConversationStore(trace?: (entry: SendTraceEntry) => void): ConversationStore {
  let state = EMPTY_CONVERSATION;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    getPages: () => state.pages,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispatch: (action) => {
      const result = reduceConversation(state, action);
      if (result.trace) trace?.(result.trace);
      if (result.state === state) return;
      state = result.state;
      for (const listener of listeners) listener();
    },
  };
}

/**
 * Temporary send diagnostics. On in development; in a production build enable
 * with `localStorage.setItem('morgancrm.debug.send', '1')`. The last entries are
 * kept in `window.__morganSendTrace` for copying into a bug report.
 */
export function browserSendTrace(entry: SendTraceEntry) {
  if (typeof window === 'undefined') return;
  let enabled = process.env.NODE_ENV !== 'production';
  try {
    const flag = window.localStorage.getItem('morgancrm.debug.send');
    if (flag === '1') enabled = true;
    if (flag === '0') enabled = false;
  } catch { /* Storage can be unavailable; the default stands. */ }
  if (!enabled) return;
  const buffer = ((window as unknown as { __morganSendTrace?: SendTraceEntry[] }).__morganSendTrace ??= []);
  buffer.push(entry);
  if (buffer.length > 500) buffer.splice(0, buffer.length - 500);
  const log = entry.violations.length ? console.warn : console.debug;
  log('[send-trace]', entry.source, entry.action, entry.origin ?? '', entry);
}
