import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationHeader } from '@/components/ConversationHeader';
import { FocusMentions } from '@/components/FocusMentions';
import { telegramUsernameOf } from '@/components/LinkActions';
import { MessageText } from '@/components/MessageText';
import { MessageTimeline } from '@/components/MessageTimeline';
import { api } from '@/lib/api';
import { PeopleProvider, type PeopleActions } from '@/lib/people-context';
import type { ChatParticipant, MentionFeedItem, MessagePage } from '@/lib/types';
import { makeCatalog, makeChat, makeChatActions, makeMessage } from './factories';

const me = { userID: '7', username: 'eugen_ta' };

function peopleActions(overrides: Partial<PeopleActions> = {}): PeopleActions {
  return {
    me,
    openPerson: vi.fn().mockResolvedValue(undefined),
    saveLink: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

let clipboard: string[];
beforeEach(() => {
  clipboard = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: (value: string) => { clipboard.push(value); return Promise.resolve(); } },
  });
});
afterEach(() => vi.restoreAllMocks());

describe('mentions in a message', () => {
  it('opens a private chat from a mention and from a plain @username', async () => {
    const people = peopleActions();
    render(
      <PeopleProvider value={people}>
        <MessageText text="Привет Oleksandr и @olha_tochenyuk" mentions={[{ offset: 7, length: 9, userID: '3' }]} />
      </PeopleProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Oleksandr' }));
    expect(people.openPerson).toHaveBeenCalledWith({ userID: '3' });
    await userEvent.click(screen.getByRole('button', { name: '@olha_tochenyuk' }));
    expect(people.openPerson).toHaveBeenCalledWith({ username: 'olha_tochenyuk' });
  });

  it('highlights a mention of you instead of offering a chat with yourself', () => {
    render(
      <PeopleProvider value={peopleActions()}>
        <MessageText text="@eugen_ta глянь" />
      </PeopleProvider>,
    );
    expect(screen.getByText('@eugen_ta')).toHaveClass('mention-me');
    expect(screen.queryByRole('button', { name: '@eugen_ta' })).not.toBeInTheDocument();
  });

  it('keeps the rest of the text as markdown', () => {
    render(<PeopleProvider value={peopleActions()}><MessageText text="**важно** @olha_tochenyuk" /></PeopleProvider>);
    expect(screen.getByText('важно').tagName).toBe('STRONG');
  });
});

describe('link toolkit', () => {
  const renderLink = (people = peopleActions()) => {
    render(
      <PeopleProvider value={people}>
        <MessageText text="Таблица: [прайс](https://docs.google.com/spreadsheets/d/abc) и https://t.me/olha_tochenyuk" chatID="chat-1" />
      </PeopleProvider>,
    );
    return people;
  };

  it('opens a toolkit on a plain click instead of leaving the app', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderLink();
    await userEvent.click(screen.getByRole('link', { name: 'прайс' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByText('docs.google.com')).toBeInTheDocument();
    expect(within(menu).getByText('https://docs.google.com/spreadsheets/d/abc')).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();

    await userEvent.click(within(menu).getByText('Открыть в новой вкладке'));
    expect(open).toHaveBeenCalledWith('https://docs.google.com/spreadsheets/d/abc', '_blank', 'noopener,noreferrer');
  });

  it('copies the address, the text and Markdown', async () => {
    renderLink();
    await userEvent.click(screen.getByRole('link', { name: 'прайс' }));
    await userEvent.click(screen.getByText('Скопировать ссылку'));
    await userEvent.click(screen.getByText('Скопировать текст ссылки'));
    await userEvent.click(screen.getByText('Скопировать как Markdown'));
    expect(clipboard).toEqual([
      'https://docs.google.com/spreadsheets/d/abc',
      'прайс',
      '[прайс](https://docs.google.com/spreadsheets/d/abc)',
    ]);
    expect(screen.getByText('Markdown скопирован')).toBeInTheDocument();
  });

  it('selects the link so it can be copied or dragged', async () => {
    renderLink();
    await userEvent.click(screen.getByRole('link', { name: 'прайс' }));
    await userEvent.click(screen.getByText('Выделить ссылку'));
    expect(window.getSelection()?.toString()).toBe('прайс');
  });

  it('keeps the link on the client card', async () => {
    const people = renderLink();
    await userEvent.click(screen.getByRole('link', { name: 'прайс' }));
    await userEvent.click(screen.getByText('Сохранить в карточку клиента'));
    expect(people.saveLink).toHaveBeenCalledWith('chat-1', 'прайс', 'https://docs.google.com/spreadsheets/d/abc');
    expect(await screen.findByText('Сохранено в карточку')).toBeInTheDocument();
  });

  it('opens a t.me link right here', async () => {
    const people = renderLink();
    await userEvent.click(screen.getByRole('link', { name: 'https://t.me/olha_tochenyuk' }));
    await userEvent.click(screen.getByText('Открыть @olha_tochenyuk в MorganCRM'));
    expect(people.openPerson).toHaveBeenCalledWith({ username: 'olha_tochenyuk' });
  });

  it('leaves a ⌘-click to the browser', async () => {
    renderLink();
    const user = userEvent.setup();
    await user.keyboard('{Meta>}');
    await user.click(screen.getByRole('link', { name: 'прайс' }));
    await user.keyboard('{/Meta}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('lets a selection start on a link', () => {
    renderLink();
    expect(screen.getByRole('link', { name: 'прайс' })).toHaveAttribute('draggable', 'false');
  });

  it('only treats a username t.me link as a person', () => {
    expect(telegramUsernameOf('https://t.me/olha_tochenyuk')).toBe('olha_tochenyuk');
    expect(telegramUsernameOf('https://t.me/+AbCdEf')).toBeUndefined();
    expect(telegramUsernameOf('https://t.me/c/123/45')).toBeUndefined();
    expect(telegramUsernameOf('https://example.com/olha')).toBeUndefined();
  });
});

const participants: ChatParticipant[] = [
  { id: '1', name: 'Andrii Fedoriak', username: 'AndriiFedoriak', isBot: false },
  { id: '3', name: 'Oleksandr(ES)', isBot: false },
  { id: '7', name: 'Євген', username: 'eugen_ta', isBot: false },
];

describe('@ in the composer', () => {
  function renderGroup(chatID: string, people = peopleActions()) {
    vi.spyOn(api, 'participants').mockResolvedValue(participants);
    const onSend = vi.fn().mockResolvedValue(undefined);
    const page: MessagePage = { chatID, messages: [makeMessage({ id: '1', chatID })], hasOlder: false, hasNewer: false };
    render(
      <PeopleProvider value={people}>
        <MessageTimeline
          chat={makeChat({ id: chatID, title: 'Группа', kind: 'supergroup' })}
          catalog={makeCatalog()}
          chatActions={makeChatActions()}
          page={page}
          onEnsureOpen={vi.fn()}
          onPage={vi.fn()}
          onSend={onSend}
          onSendMedia={vi.fn()}
          onSendAlbum={vi.fn()}
          onRetry={vi.fn()}
          onReaction={vi.fn()}
          viewportMemory={new Map()}
        />
      </PeopleProvider>,
    );
    return { onSend };
  }

  it('suggests group members — never yourself — and inserts @username', async () => {
    renderGroup('group-a');
    const field = screen.getByLabelText('Сообщение');
    await userEvent.type(field, 'Привет @');
    const list = await screen.findByRole('listbox', { name: 'Кого упомянуть' });
    expect(within(list).queryByText('Євген')).not.toBeInTheDocument();
    await userEvent.type(field, 'and');
    await userEvent.keyboard('{Enter}');
    expect(field).toHaveValue('Привет @AndriiFedoriak ');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('sends a name-mention for someone without a username', async () => {
    const { onSend } = renderGroup('group-b');
    const field = screen.getByLabelText('Сообщение');
    await userEvent.type(field, '@ole');
    await userEvent.click(await screen.findByRole('option', { name: /Oleksandr/ }));
    await userEvent.type(field, 'проверьте');
    await userEvent.click(screen.getByRole('button', { name: 'Отправить сообщение' }));
    expect(onSend).toHaveBeenCalledWith('Oleksandr(ES) проверьте', undefined, undefined, [
      { offset: 0, length: 13, userID: '3' },
    ]);
  });

  it('closes the suggestions with Escape and lets Enter send again', async () => {
    const { onSend } = renderGroup('group-c');
    const field = screen.getByLabelText('Сообщение');
    await userEvent.type(field, 'ок @');
    await screen.findByRole('listbox');
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Enter}');
    expect(onSend).toHaveBeenCalledWith('ок @', undefined, undefined, []);
  });
});

describe('participants', () => {
  it('opens a private chat from the list and can mention from it', async () => {
    vi.spyOn(api, 'participants').mockResolvedValue(participants);
    const people = peopleActions();
    const mentioned: unknown[] = [];
    const listener = (event: Event) => mentioned.push((event as CustomEvent).detail);
    window.addEventListener('morgancrm:mention', listener);

    const renderHeader = () => render(
      <PeopleProvider value={people}>
        <ConversationHeader
          chat={makeChat({ id: 'group-d', title: 'AI (ГК Карпати) MyChatBot', kind: 'supergroup' })}
          catalog={makeCatalog()}
          details={{ chatID: 'group-d', memberCount: 24, isVerified: false, canSendMessages: true, availableReactions: [] }}
          actions={makeChatActions()}
        />
      </PeopleProvider>,
    );
    renderHeader();
    await userEvent.click(screen.getByRole('button', { name: /24 участника/ }));
    await screen.findByRole('button', { name: 'Упомянуть Andrii Fedoriak' });
    const row = screen.getAllByRole('button', { name: /Andrii Fedoriak/ }).find((button) => button.classList.contains('participant-open'));
    await userEvent.click(row!);
    expect(people.openPerson).toHaveBeenCalledWith({ userID: '1', name: 'Andrii Fedoriak' });

    await userEvent.click(screen.getByRole('button', { name: /24 участника/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Упомянуть Oleksandr(ES)' }));
    expect(mentioned).toEqual([{ chatID: 'group-d', participant: participants[1] }]);
    window.removeEventListener('morgancrm:mention', listener);
  });

  it('marks you in the list and does not offer a chat with yourself', async () => {
    vi.spyOn(api, 'participants').mockResolvedValue(participants);
    render(
      <PeopleProvider value={peopleActions()}>
        <ConversationHeader
          chat={makeChat({ id: 'group-e', title: 'Группа', kind: 'supergroup' })}
          catalog={makeCatalog()}
          details={{ chatID: 'group-e', memberCount: 3, isVerified: false, canSendMessages: true, availableReactions: [] }}
          actions={makeChatActions()}
        />
      </PeopleProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: /3 участника/ }));
    expect(await screen.findByRole('button', { name: /Євген · вы/ })).toBeDisabled();
  });
});

describe('sender names', () => {
  it('open a private chat with the sender in a group', async () => {
    const people = peopleActions();
    const page: MessagePage = {
      chatID: 'group-f', hasOlder: false, hasNewer: false,
      messages: [makeMessage({ id: '1', chatID: 'group-f', senderID: '3', senderUserID: '3', senderName: 'Oleksandr(ES)' })],
    };
    render(
      <PeopleProvider value={people}>
        <MessageTimeline
          chat={makeChat({ id: 'group-f', title: 'Группа', kind: 'supergroup' })}
          catalog={makeCatalog()} chatActions={makeChatActions()} page={page}
          onEnsureOpen={vi.fn()} onPage={vi.fn()} onSend={vi.fn()} onSendMedia={vi.fn()} onSendAlbum={vi.fn()} onRetry={vi.fn()} onReaction={vi.fn()}
          viewportMemory={new Map()}
        />
      </PeopleProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Oleksandr(ES)' }));
    expect(people.openPerson).toHaveBeenCalledWith({ userID: '3', name: 'Oleksandr(ES)' });
  });

  it('mark a message that names you', () => {
    const page: MessagePage = {
      chatID: 'group-g', hasOlder: false, hasNewer: false,
      messages: [makeMessage({ id: '1', chatID: 'group-g', text: '@eugen_ta глянь', mentionsMe: true })],
    };
    render(
      <PeopleProvider value={peopleActions()}>
        <MessageTimeline
          chat={makeChat({ id: 'group-g', title: 'Группа', kind: 'supergroup' })}
          catalog={makeCatalog()} chatActions={makeChatActions()} page={page}
          onEnsureOpen={vi.fn()} onPage={vi.fn()} onSend={vi.fn()} onSendMedia={vi.fn()} onSendAlbum={vi.fn()} onRetry={vi.fn()} onReaction={vi.fn()}
          viewportMemory={new Map()}
        />
      </PeopleProvider>,
    );
    expect(document.querySelector('[data-message-id="1"]')).toHaveClass('mentions-me');
  });
});

describe('Focus: mentions', () => {
  const items: MentionFeedItem[] = [
    {
      id: 'c1:10', chatID: 'c1', chatTitle: 'AI (ГК Карпати) MyChatBot', messageID: '10', senderUserID: '3',
      senderName: 'Oleksandr(ES)', text: '@eugen_ta глянь прайс', mentions: [{ offset: 0, length: 9, username: 'eugen_ta' }],
      date: 1_800_000_000, isUnread: true, kind: 'mention',
    },
    {
      id: 'c2:20', chatID: 'c2', chatTitle: 'AI (Колорит) MyChatBot', messageID: '20', senderName: 'Dmytro',
      text: 'Да, сделаем', mentions: [], date: 1_799_999_000, isUnread: false, kind: 'reply',
    },
  ];

  it('lists who tagged you, where, and why', () => {
    render(<FocusMentions items={items} me={me} onOpen={vi.fn()} onReadAll={vi.fn()} />);
    expect(screen.getByText('Oleksandr(ES)')).toBeInTheDocument();
    expect(screen.getByText('в AI (ГК Карпати) MyChatBot')).toBeInTheDocument();
    expect(screen.getByText('@eugen_ta')).toHaveClass('mention-me');
    expect(screen.getByText('ответ вам')).toBeInTheDocument();
  });

  it('filters to new mentions and marks them read', async () => {
    const onReadAll = vi.fn();
    render(<FocusMentions items={items} me={me} onOpen={vi.fn()} onReadAll={onReadAll} />);
    await userEvent.click(screen.getByRole('button', { name: /Новые/ }));
    expect(screen.queryByText('Dmytro')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Прочитано/ }));
    expect(onReadAll).toHaveBeenCalledWith(['c1']);
  });

  it('opens the exact message', async () => {
    const onOpen = vi.fn();
    render(<FocusMentions items={items} me={me} onOpen={onOpen} onReadAll={vi.fn()} />);
    await userEvent.click(screen.getByText('Oleksandr(ES)'));
    expect(onOpen).toHaveBeenCalledWith(items[0]);
  });
});

describe('Focus: mentions while loading', () => {
  it('says it is still gathering instead of claiming nobody tagged you', () => {
    render(<FocusMentions items={undefined} me={me} onOpen={vi.fn()} onReadAll={vi.fn()} />);
    expect(screen.getByText('Собираю упоминания из рабочих групп…')).toBeInTheDocument();
    expect(screen.queryByText(/никто вас не отметил/)).not.toBeInTheDocument();
  });
});
