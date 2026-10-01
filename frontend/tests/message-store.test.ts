import { describe, expect, it } from 'vitest';
import {
  createConversationStore, invariantViolations, type ConversationAction, type ConversationStore, type SendTraceEntry,
} from '@/lib/message-store';
import type { Message, MessagePage } from '@/lib/types';

const CHAT = 'chat-1';
const BASE = 1_800_000_000;

function history(): Message[] {
  return [1, 2, 3].map((index) => ({
    id: String(100 + index), chatID: CHAT, text: `старое ${index}`, date: BASE + index,
    isOutgoing: index % 2 === 0, sendingState: 'sent', reactions: [],
  }));
}

function snapshot(messages: Message[], hasNewer = false): MessagePage {
  const server = messages.filter((message) => Number(message.id) > 0);
  return {
    chatID: CHAT, messages, hasOlder: true, hasNewer,
    oldestID: server[0]?.id, newestID: server.at(-1)?.id,
  };
}

function draft(id: string, text: string, replyTo?: string): Message {
  return {
    id, chatID: CHAT, text, date: BASE + 50, isOutgoing: true, sendingState: 'sending',
    replyToMessageID: replyTo, reactions: [], isOptimistic: true,
  };
}

function temporary(id: string, text: string, replyTo?: string): Message {
  return {
    id, chatID: CHAT, text: text.replace(/\r\n?/g, '\n').trim(), date: BASE + 51, isOutgoing: true,
    sendingState: 'sending', replyToMessageID: replyTo, reactions: [],
  };
}

function final(id: string, text: string, replyTo?: string): Message {
  return { ...temporary(id, text, replyTo), sendingState: 'sent' };
}

class Harness {
  readonly traces: SendTraceEntry[] = [];
  readonly store: ConversationStore = createConversationStore((entry) => this.traces.push(entry));

  constructor(open = true) {
    if (open) this.page(snapshot(history()), 'replace', 'open');
  }

  dispatch(action: ConversationAction) {
    this.store.dispatch(action);
    const state = this.store.getState();
    const outgoing = state.outgoing[CHAT] ?? { sends: [], finalized: new Map() };
    expect(invariantViolations(state.pages[CHAT], outgoing), JSON.stringify(action)).toEqual([]);
  }

  send(draftID: string, text: string, replyTo?: string) {
    this.dispatch({ type: 'send.started', chatID: CHAT, draft: draft(draftID, text, replyTo), text, replyTo });
  }

  http(draftID: string | undefined, message: Message) {
    this.dispatch({ type: 'send.acknowledged', chatID: CHAT, draftID, message });
  }

  httpFailed(draftID: string, reason = 'Нет сети') {
    this.dispatch({ type: 'send.rejected', chatID: CHAT, draftID, reason });
  }

  created(message: Message) {
    this.dispatch({ type: 'live', chatID: CHAT, event: 'created', message });
  }

  succeeded(previousMessageID: string, message: Message) {
    this.dispatch({ type: 'live', chatID: CHAT, event: 'updated', message, previousMessageID });
  }

  failed(previousMessageID: string | undefined, message: Message) {
    this.dispatch({ type: 'live', chatID: CHAT, event: 'failed', message, previousMessageID });
  }

  page(page: MessagePage, direction: 'replace' | 'older' | 'newer' = 'replace', origin = 'test') {
    this.dispatch({ type: 'page', chatID: CHAT, page, direction, origin });
  }

  /** The outgoing rows the timeline draws after the old history. */
  get sent(): string[] {
    return (this.store.getPages()[CHAT]?.messages ?? [])
      .filter((message) => Number(message.id) <= 100 || Number(message.id) > 103 || Number.isNaN(Number(message.id)))
      .map((message) => `${message.id}:${message.sendingState.split(':')[0]}`);
  }

  get pending() {
    return this.store.getState().outgoing[CHAT]?.sends ?? [];
  }
}

describe('one send, one bubble', () => {
  const T = '-1048577';
  const F = '4242';

  it('reproduces the reported duplicate: WebSocket finalization before the HTTP answer, text normalized by TDLib', () => {
    // Before the fix this exact order left `4242:sent` and `-1048577:sending`.
    const world = new Harness();
    world.send('pending-a', 'Привет ');
    world.created(temporary(T, 'Привет '));
    world.succeeded(T, final(F, 'Привет '));
    world.http('pending-a', temporary(T, 'Привет '));

    expect(world.sent).toEqual([`${F}:sent`]);
    expect(world.pending).toEqual([]);
  });

  it('1. HTTP answer before the WebSocket', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    expect(world.sent).toEqual(['pending-a:sending']);
    world.http('pending-a', temporary(T, 'Привет'));
    expect(world.sent).toEqual([`${T}:sending`]);
    world.created(temporary(T, 'Привет'));
    expect(world.sent).toEqual([`${T}:sending`]);
    world.succeeded(T, final(F, 'Привет'));
    expect(world.sent).toEqual([`${F}:sent`]);
    expect(world.pending).toEqual([]);
  });

  it('2. WebSocket before the HTTP answer', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    world.created(temporary(T, 'Привет'));
    expect(world.sent).toEqual([`${T}:sending`]);
    world.http('pending-a', temporary(T, 'Привет'));
    expect(world.sent).toEqual([`${T}:sending`]);
    world.succeeded(T, final(F, 'Привет'));
    expect(world.sent).toEqual([`${F}:sent`]);
  });

  it('3. confirmation before the temporary message is created', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    world.succeeded(T, final(F, 'Привет'));
    world.created(temporary(T, 'Привет'));
    world.http('pending-a', temporary(T, 'Привет'));
    expect(world.sent).toEqual([`${F}:sent`]);
    expect(world.pending).toEqual([]);
  });

  it('4. a stale history page after confirmation restores neither the temporary copy nor loses the final one', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    world.http('pending-a', temporary(T, 'Привет'));
    // Snapshots taken on the server while the message was still temporary,
    // and one taken before the message existed at all.
    const whileSending = snapshot([...history(), temporary(T, 'Привет')]);
    const beforeSend = snapshot(history());
    world.created(temporary(T, 'Привет'));
    world.succeeded(T, final(F, 'Привет'));

    world.page(whileSending, 'older', 'older');
    expect(world.sent).toEqual([`${F}:sent`]);
    world.page(whileSending, 'replace', 'open');
    expect(world.sent).toEqual([`${F}:sent`]);
    world.page(beforeSend, 'replace', 'visibility');
    expect(world.sent).toEqual([`${F}:sent`]);
    world.page(snapshot([...history(), final(F, 'Привет')]), 'replace', 'open');
    expect(world.sent).toEqual([`${F}:sent`]);
  });

  it('4b. a history page that already holds the temporary message absorbs the waiting draft', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    world.page(snapshot([...history(), temporary(T, 'Привет')]), 'replace', 'open');
    expect(world.sent).toEqual([`${T}:sending`]);
    world.http('pending-a', temporary(T, 'Привет'));
    world.succeeded(T, final(F, 'Привет'));
    expect(world.sent).toEqual([`${F}:sent`]);
  });

  it('5. switching chats during a send: the other chat is untouched and coming back shows one message', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    world.store.dispatch({ type: 'page', chatID: 'chat-2', page: { ...snapshot(history()), chatID: 'chat-2' }, direction: 'replace', origin: 'open' });
    world.created(temporary(T, 'Привет'));
    world.succeeded(T, final(F, 'Привет'));
    world.http('pending-a', temporary(T, 'Привет'));
    // Coming back re-opens the chat with a snapshot.
    world.page(snapshot([...history(), final(F, 'Привет')]), 'replace', 'open');

    expect(world.sent).toEqual([`${F}:sent`]);
    expect(world.store.getPages()['chat-2'].messages.map((message) => message.id)).toEqual(['101', '102', '103']);
  });

  it('6. two sends with identical text stay two messages in every answer order', () => {
    const world = new Harness();
    world.send('pending-a', 'Ок');
    world.send('pending-b', 'Ок');
    expect(world.sent).toEqual(['pending-a:sending', 'pending-b:sending']);
    // The second request reached the server first.
    world.created(temporary('-2', 'Ок'));
    world.created(temporary('-1', 'Ок'));
    world.http('pending-b', temporary('-2', 'Ок'));
    world.succeeded('-2', final('502', 'Ок'));
    world.succeeded('-1', final('503', 'Ок'));
    world.http('pending-a', temporary('-1', 'Ок'));

    expect(world.sent.sort()).toEqual(['502:sent', '503:sent']);
    expect(world.pending).toEqual([]);
  });

  it('7. a WebSocket reconnect that lost the confirmation is repaired by the resync page', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    world.created(temporary(T, 'Привет'));
    world.http('pending-a', temporary(T, 'Привет'));
    // Socket drops: updateMessageSendSucceeded never reaches this browser.
    world.page(snapshot([...history(), final(F, 'Привет')]), 'replace', 'resync');
    expect(world.sent).toEqual([`${F}:sent`]);
    expect(world.pending).toEqual([]);
  });

  it('7b. a reconnect that lost every event of a send still ends with one message', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет\n');
    world.http('pending-a', temporary(T, 'Привет\n'));
    world.page(snapshot([...history(), final(F, 'Привет\n')]), 'replace', 'resync');
    expect(world.sent).toEqual([`${F}:sent`]);
  });

  it('8. quick chat and main window: repeated deliveries and parallel opens of one chat draw it once', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    const withTemporary = snapshot([...history(), temporary(T, 'Привет')]);
    // Both timelines call ensureOpen; both snapshots are applied.
    world.page(withTemporary, 'replace', 'open');
    world.created(temporary(T, 'Привет'));
    world.created(temporary(T, 'Привет'));
    world.page(withTemporary, 'replace', 'open');
    world.http('pending-a', temporary(T, 'Привет'));
    world.succeeded(T, final(F, 'Привет'));
    world.succeeded(T, final(F, 'Привет'));
    world.created(temporary(T, 'Привет'));
    expect(world.sent).toEqual([`${F}:sent`]);
  });

  it('keeps a real HTTP failure visible and retryable, and a retry becomes one message', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    world.httpFailed('pending-a', 'Нет сети');
    expect(world.sent).toEqual(['pending-a:failed']);
    world.page(snapshot(history()), 'replace', 'visibility');
    expect(world.sent).toEqual(['pending-a:failed']);

    world.send('pending-a', 'Привет');
    expect(world.sent).toEqual(['pending-a:sending']);
    world.http('pending-a', temporary(T, 'Привет'));
    world.succeeded(T, final(F, 'Привет'));
    expect(world.sent).toEqual([`${F}:sent`]);
  });

  it('shows a Telegram send failure in place of the spinner, even when the failed message has a new id', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    world.created(temporary(T, 'Привет'));
    world.http('pending-a', temporary(T, 'Привет'));
    world.failed(T, { ...temporary('-1048578', 'Привет'), sendingState: 'failed:PEER_FLOOD' });
    expect(world.sent).toEqual(['-1048578:failed']);
    // A late creation or answer for the replaced id changes nothing.
    world.created(temporary(T, 'Привет'));
    world.http('pending-a', temporary(T, 'Привет'));
    expect(world.sent).toEqual(['-1048578:failed']);
  });

  it('a message TDLib drops while sending is not drawn again by a late answer', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    world.created(temporary(T, 'Привет'));
    world.dispatch({ type: 'deleted', chatID: CHAT, messageID: T });
    world.http('pending-a', temporary(T, 'Привет'));
    expect(world.sent).toEqual([]);
  });

  it('media: the answer after the confirmation does not bring the temporary copy back', () => {
    const world = new Harness();
    const photo = { ...temporary(T, ''), media: { kind: 'photo' } } as Message;
    world.created(photo);
    world.succeeded(T, { ...photo, id: F, sendingState: 'sent' });
    world.http(undefined, photo);
    expect(world.sent).toEqual([`${F}:sent`]);
  });

  it('a message from another device is shown, not swallowed by a waiting draft with different text', () => {
    const world = new Harness();
    world.send('pending-a', 'Привет');
    world.created(temporary('-9', 'Другое'));
    expect(world.sent).toEqual(['pending-a:sending', '-9:sending']);
    world.succeeded('-9', final('900', 'Другое'));
    world.http('pending-a', temporary(T, 'Привет'));
    world.succeeded(T, final(F, 'Привет'));
    expect(world.sent.sort()).toEqual([`${F}:sent`, '900:sent']);
  });

  it('diagnostics carry identifiers and states only', () => {
    const world = new Harness();
    world.send('pending-a', 'секретный текст');
    world.created(temporary(T, 'секретный текст'));
    world.succeeded(T, final(F, 'секретный текст'));
    world.http('pending-a', temporary(T, 'секретный текст'));
    const serialized = JSON.stringify(world.traces);
    expect(serialized).not.toContain('секретный');
    const answer = world.traces.at(-1)!;
    expect(answer).toMatchObject({ source: 'http', action: 'send.acknowledged', tempID: T, finalID: F });
    expect(answer.after).toMatchObject({ [T]: 'absent', [F]: 'sent', 'pending-a': 'absent' });
  });
});

/**
 * Stress: random concurrent sends, random delivery order across the HTTP and
 * WebSocket channels, stale history snapshots, duplicated and lost events.
 */
describe('send reconciliation under random delivery', () => {
  function random(seed: number) {
    let value = seed >>> 0;
    return () => {
      value = (value + 0x6d2b79f5) >>> 0;
      let t = value;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
  }

  type Step = { at: number; run: (world: Harness) => void };

  function scenario(seed: number) {
    const next = random(seed);
    const pick = <T,>(items: T[]) => items[Math.floor(next() * items.length)];
    const count = 1 + Math.floor(next() * 3);
    const texts = ['Привет', 'Привет ', 'Ок', 'a\r\nb', ' Ок\n'];
    const sends = Array.from({ length: count }, (_, index) => ({
      draftID: `pending-${index}`, text: pick(texts), temp: String(-1_000 - index), final: String(5_000 + index),
      replyTo: next() < 0.2 ? '102' : undefined,
    }));
    const steps: Step[] = [];
    const lostWebSocket = next() < 0.15;
    // Browser time: send i starts at i; the server handles them in any order.
    sends.forEach((send, index) => steps.push({ at: index, run: (w) => w.send(send.draftID, send.text, send.replyTo) }));
    const serverOrder = [...sends].sort(() => next() - 0.5);
    let serverClock = count;
    const serverEvents: Array<{ at: number; kind: 'created' | 'final'; send: (typeof sends)[number] }> = [];
    for (const send of serverOrder) {
      serverClock += next() * 3;
      serverEvents.push({ at: serverClock, kind: 'created', send });
    }
    for (const send of serverOrder) {
      const created = serverEvents.find((event) => event.send === send && event.kind === 'created')!;
      serverEvents.push({ at: created.at + 0.5 + next() * 6, kind: 'final', send });
    }
    serverEvents.sort((left, right) => left.at - right.at);
    // One WebSocket: server order, some latency, occasional duplicate.
    let wsClock = 0;
    for (const event of serverEvents) {
      wsClock = Math.max(wsClock, event.at + next() * 2);
      if (lostWebSocket && next() < 0.5) continue;
      const { send } = event;
      const deliver = event.kind === 'created'
        ? (w: Harness) => w.created(temporary(send.temp, send.text, send.replyTo))
        : (w: Harness) => w.succeeded(send.temp, final(send.final, send.text, send.replyTo));
      steps.push({ at: wsClock, run: deliver });
      if (next() < 0.1) steps.push({ at: wsClock + 0.01, run: deliver });
    }
    // HTTP answers: produced after `created` on the server, delivered anywhere later.
    for (const send of sends) {
      const created = serverEvents.find((event) => event.send === send && event.kind === 'created')!;
      steps.push({ at: created.at + next() * 10, run: (w) => w.http(send.draftID, temporary(send.temp, send.text, send.replyTo)) });
    }
    // History snapshots: taken at a server moment, applied later.
    const snapshots = Math.floor(next() * 3);
    for (let index = 0; index < snapshots; index += 1) {
      const takenAt = next() * (serverClock + 8);
      const rows = serverOrder.flatMap((send) => {
        const finalAt = serverEvents.find((event) => event.send === send && event.kind === 'final')!.at;
        const createdAt = serverEvents.find((event) => event.send === send && event.kind === 'created')!.at;
        if (takenAt >= finalAt) return [final(send.final, send.text, send.replyTo)];
        if (takenAt >= createdAt) return [temporary(send.temp, send.text, send.replyTo)];
        return [];
      });
      const direction = pick(['replace', 'older'] as const);
      steps.push({ at: takenAt + next() * 6, run: (w) => w.page(snapshot([...history(), ...rows]), direction, 'stress') });
    }
    // A lost socket is followed by a resync of the current server state.
    const end = Math.max(...steps.map((step) => step.at)) + 1;
    if (lostWebSocket) {
      steps.push({ at: end, run: (w) => w.page(snapshot([...history(), ...sends.map((send) => final(send.final, send.text, send.replyTo))]), 'replace', 'resync') });
    }
    steps.sort((left, right) => left.at - right.at);
    return { sends, steps };
  }

  it('ends with exactly one sent message per send across 5 000 random schedules', () => {
    for (let seed = 1; seed <= 5_000; seed += 1) {
      const { sends, steps } = scenario(seed);
      const world = new Harness();
      try {
        for (const step of steps) step.run(world);
        expect(world.sent.sort()).toEqual(sends.map((send) => `${send.final}:sent`).sort());
        expect(world.pending).toEqual([]);
      } catch (error) {
        throw new Error(`seed ${seed}: ${(error as Error).message}`);
      }
    }
  });
});
