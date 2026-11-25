import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message, MessagePage, ServerEvent } from '@/lib/types';
import { makeCatalog, makeChat, makeMessage } from './factories';

/**
 * The real workspace, with only the network replaced: HTTP answers and
 * WebSocket frames are released by the test in the order under test.
 */
const socket = vi.hoisted(() => ({
  onEvent: (_event: ServerEvent) => undefined as void,
  onReconnect: (() => undefined) as (() => void) | undefined,
}));

const network = vi.hoisted(() => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  return { deferred, sends: [] as Array<ReturnType<typeof deferred<Message>>>, openPages: [] as MessagePage[] };
});

vi.mock('@/lib/api', async () => {
  const never = () => Promise.reject(new Error('not used in this test'));
  return {
    subscribeToEvents: (onEvent: (event: ServerEvent) => void, onReconnect?: () => void) => {
      socket.onEvent = onEvent;
      socket.onReconnect = onReconnect;
      return () => undefined;
    },
    api: {
      status: () => Promise.resolve({ state: 'ready', credentialsConfigured: true, accountName: 'Менеджер' }),
      chats: () => Promise.resolve([makeChat({ id: 'chat-1', title: 'Клиент' })]),
      catalog: () => Promise.resolve(makeCatalog()),
      focus: never,
      mentionFeed: never,
      calendarSnapshot: never,
      meetingLink: never,
      context: never,
      openChat: () => Promise.resolve(network.openPages.shift() ?? network.openPages[0] ?? page([])),
      closeChat: () => Promise.resolve({ status: 'ok' }),
      setDraft: () => Promise.resolve({ status: 'ok' }),
      history: never,
      messageActions: never,
      availableReactions: never,
      sendMessage: () => {
        const answer = network.deferred<Message>();
        network.sends.push(answer);
        return answer.promise;
      },
      mediaURL: (id: string) => `/api/media/${id}`,
    },
  };
});

// Node's own experimental `localStorage` shadows jsdom's and is unusable here.
const storage = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  },
});
// The send trace is on in development; this suite checks the DOM, not the log.
storage.set('morgancrm.debug.send', '0');

const { MorganCRMWorkspace } = await import('@/components/MorganCRMWorkspace');

const OLD = [makeMessage({ id: '101', text: 'Добрый день' })];
const T = '-1048577';
const F = '4242';

function page(messages: Message[]): MessagePage {
  return { chatID: 'chat-1', messages: [...OLD, ...messages], hasOlder: false, hasNewer: false, oldestID: '101', newestID: '101' };
}

function outgoing(id: string, text: string, sendingState: string): Message {
  return makeMessage({ id, text, isOutgoing: true, sendingState, date: 1_800_000_100 });
}

function emit(event: ServerEvent) {
  act(() => socket.onEvent(event));
}

async function openAndSend(text: string) {
  const user = userEvent.setup();
  render(<MorganCRMWorkspace />);
  await user.click(await screen.findByTitle('Клиент'));
  await screen.findByText('Добрый день');
  await user.type(screen.getByLabelText('Сообщение'), text);
  await user.click(screen.getByLabelText('Отправить сообщение'));
  await waitFor(() => expect(network.sends).toHaveLength(1));
}

function outgoingRows() {
  return [...document.querySelectorAll<HTMLElement>('.message-row.outgoing')].map((row) => ({
    id: row.dataset.messageID ?? row.getAttribute('data-message-id'),
    sending: row.querySelector('[aria-label="Отправляется"]') !== null,
    sent: row.querySelector('[aria-label="Отправлено"]') !== null,
  }));
}

describe('workspace send lifecycle', () => {
  beforeEach(() => {
    network.sends.length = 0;
    network.openPages.length = 0;
    network.openPages.push(page([]));
  });

  it('draws the draft at once and keeps one sent bubble when the confirmation beats the HTTP answer', async () => {
    // Enter-to-send leaves the text exactly as typed; TDLib trims it.
    await openAndSend('Проверка ');
    expect(outgoingRows()).toEqual([{ id: expect.stringMatching(/^pending-/), sending: true, sent: false }]);

    emit({ type: 'message.created', chatID: 'chat-1', message: outgoing(T, 'Проверка', 'sending') });
    emit({ type: 'message.updated', chatID: 'chat-1', message: outgoing(F, 'Проверка', 'sent'), previousMessageID: T });
    await act(async () => { network.sends[0].resolve(outgoing(T, 'Проверка', 'sending')); });
    // A late duplicate of the creation frame.
    emit({ type: 'message.created', chatID: 'chat-1', message: outgoing(T, 'Проверка', 'sending') });

    expect(outgoingRows()).toEqual([{ id: F, sending: false, sent: true }]);
  });

  it('keeps one bubble when the HTTP answer arrives first', async () => {
    await openAndSend('Проверка');
    await act(async () => { network.sends[0].resolve(outgoing(T, 'Проверка', 'sending')); });
    expect(outgoingRows()).toEqual([{ id: T, sending: true, sent: false }]);
    emit({ type: 'message.created', chatID: 'chat-1', message: outgoing(T, 'Проверка', 'sending') });
    emit({ type: 'message.updated', chatID: 'chat-1', message: outgoing(F, 'Проверка', 'sent'), previousMessageID: T });
    expect(outgoingRows()).toEqual([{ id: F, sending: false, sent: true }]);
  });

  it('repairs a confirmation lost while the socket was reconnecting', async () => {
    await openAndSend('Проверка');
    emit({ type: 'message.created', chatID: 'chat-1', message: outgoing(T, 'Проверка', 'sending') });
    await act(async () => { network.sends[0].resolve(outgoing(T, 'Проверка', 'sending')); });
    network.openPages.length = 0;
    network.openPages.push(page([outgoing(F, 'Проверка', 'sent')]));
    await act(async () => { socket.onReconnect?.(); });
    await waitFor(() => expect(outgoingRows()).toEqual([{ id: F, sending: false, sent: true }]));
  });

  it('shows a real send error on the bubble and restores the text', async () => {
    await openAndSend('Проверка');
    await act(async () => { network.sends[0].reject(new Error('Нет соединения с Telegram')); });
    expect(outgoingRows()).toHaveLength(1);
    expect(document.querySelector('.message-row.outgoing.failed')).not.toBeNull();
    expect(screen.getByLabelText('Сообщение')).toHaveValue('Проверка');
  });
});
