import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageTimeline } from '@/components/MessageTimeline';
import { api } from '@/lib/api';
import type { Message, MessagePage } from '@/lib/types';
import { makeCatalog, makeChat, makeChatActions, makeMessage, makeStatus } from './factories';

const catalog = makeCatalog({ statuses: [makeStatus({ id: 'in-progress', title: 'В работе', role: 'inProgress' })] });

beforeEach(() => {
  vi.spyOn(api, 'setDraft').mockResolvedValue({ status: 'ok' });
});

type TimelineProps = React.ComponentProps<typeof MessageTimeline>;

function renderTimeline(page: MessagePage, overrides: Partial<TimelineProps> = {}) {
  const props: TimelineProps = {
    chat: makeChat({ id: 'chat-1', title: 'Проверочный диалог' }),
    catalog,
    chatActions: makeChatActions(),
    page,
    onEnsureOpen: vi.fn(),
    onPage: vi.fn(),
    onSend: vi.fn().mockResolvedValue(undefined),
    onRetry: vi.fn().mockResolvedValue(undefined),
    onSendMedia: vi.fn().mockResolvedValue(undefined),
    onSendAlbum: vi.fn().mockResolvedValue(undefined),
    onReaction: vi.fn().mockResolvedValue(undefined),
    viewportMemory: new Map<string, number>(),
    ...overrides,
  };
  const view = render(<MessageTimeline {...props} />);
  return {
    props,
    rerenderPage: (nextPage: MessagePage) => view.rerender(<MessageTimeline {...props} page={nextPage} />),
  };
}

function pageOf(messages: Message[]): MessagePage {
  return {
    chatID: 'chat-1', messages, hasOlder: false, hasNewer: false,
    oldestID: messages[0]?.id, newestID: messages.at(-1)?.id,
  };
}

describe('virtualized message timeline', () => {
  it('renders a small visible slice when the logical history is large', () => {
    const messages: Message[] = Array.from({ length: 1_200 }, (_, index) => makeMessage({
      id: String(index + 1),
      text: `Сообщение ${index + 1}`,
      date: 1_800_000_000 + index,
      isOutgoing: index % 2 === 0,
    }));
    renderTimeline({ chatID: 'chat-1', messages, hasOlder: false, hasNewer: false, oldestID: '1', newestID: '1200' });

    expect(screen.getByText('Проверочный диалог')).toBeInTheDocument();
    expect(document.querySelectorAll('.message-row').length).toBeLessThan(40);
    expect(document.querySelectorAll('.message-row').length).toBeGreaterThan(0);
  });

  it('keeps the loaded window untouched by the CRM chrome around it', () => {
    const messages = Array.from({ length: 300 }, (_, index) => makeMessage({ id: String(index + 1), date: 1_800_000_000 + index }));
    const { props } = renderTimeline(pageOf(messages));
    expect(props.onPage).not.toHaveBeenCalled();
    expect(document.querySelector('.virtual-spacer')).toBeInTheDocument();
  });
});

describe('album rendering', () => {
  it('renders three photos in one grid with one caption', () => {
    const photos = ['1', '2', '3'].map((id) =>
      makeMessage({
        id,
        text: id === '3' ? 'Общая подпись' : '',
        mediaAlbumID: 'album-77',
        media: { kind: 'photo', fileID: id, name: 'Фото' },
      })
    );

    renderTimeline(pageOf(photos));

    expect(document.querySelectorAll('.album-grid')).toHaveLength(1);
    expect(document.querySelectorAll('.album-tile')).toHaveLength(3);
    expect(screen.getAllByText('Общая подпись')).toHaveLength(1);
    expect(document.querySelectorAll('.message-bubble')).toHaveLength(1);
  });

  it('keeps unrelated photos outside the album', () => {
    const photos = ['1', '2'].map((id) =>
      makeMessage({
        id,
        text: '',
        mediaAlbumID: 'album-77',
        media: { kind: 'photo', fileID: id, name: 'Фото' },
      })
    );

    const separate = makeMessage({
      id: '3',
      text: '',
      media: { kind: 'photo', fileID: '3', name: 'Фото' },
    });

    renderTimeline(pageOf([...photos, separate]));

    expect(document.querySelectorAll('.album-grid')).toHaveLength(1);
    expect(document.querySelectorAll('.album-tile')).toHaveLength(2);
    expect(document.querySelectorAll('.message-bubble')).toHaveLength(2);
  });
});

describe('Telegram voice messages', () => {
  it('renders a custom waveform player without native audio controls', () => {
    renderTimeline(
      pageOf([
        makeMessage({
          id: 'voice-1',
          text: '',
          media: {
            kind: 'voice',
            fileID: 'voice-file-1',
            name: 'Голосовое сообщение',
            mimeType: 'audio/ogg',
            duration: 27,
            waveform: [
              4, 9, 17, 28, 20, 11, 6, 14,
              26, 31, 18, 8, 3, 12, 24, 16,
            ],
          },
        }),
      ]),
    );

    expect(
      screen.getByRole(
        'button',
        { name: 'Воспроизвести голосовое сообщение' },
      ),
    ).toBeInTheDocument();

    expect(
      screen.getByRole(
        'button',
        { name: 'Перемотать голосовое сообщение' },
      ),
    ).toBeInTheDocument();

    expect(
      document.querySelectorAll('.voice-wave-bar').length,
    ).toBeGreaterThan(40);

    const audio = document.querySelector(
      'audio.voice-audio-native',
    );

    expect(audio).toBeInTheDocument();
    expect(audio).not.toHaveAttribute('controls');

    expect(
      document.querySelector('.message-audio'),
    ).not.toBeInTheDocument();

    expect(
      screen.getByText('0:27'),
    ).toBeInTheDocument();
  });
});

describe('Telegram video note chrome', () => {
  it('uses custom tap-to-play UI without native controls', () => {
    renderTimeline(
      pageOf([
        makeMessage({
          id: 'video-note-ui-1',
          media: {
            kind: 'videoNote',
            fileID: 'video-note-ui-file',
            name: 'Видеосообщение',
            mimeType: 'video/mp4',
            width: 240,
            height: 240,
            duration: 9,
          },
        }),
      ]),
    );

    expect(
      document.querySelector('.video-note-player'),
    ).toBeInTheDocument();

    expect(
      document.querySelector('.video-note-ring-progress'),
    ).toBeInTheDocument();

    const video = document.querySelector(
      'video.video-note-video',
    );

    expect(video).toBeInTheDocument();
    expect(video).not.toHaveAttribute('controls');
  });

  it('shows only the context menu shortcut near a round video note', () => {
    renderTimeline(
      pageOf([
        makeMessage({
          id: 'video-note-ui-2',
          media: {
            kind: 'videoNote',
            fileID: 'video-note-ui-file-2',
            name: 'Видеосообщение',
            mimeType: 'video/mp4',
            width: 240,
            height: 240,
            duration: 9,
          },
        }),
      ]),
    );

    expect(
      screen.getByLabelText('Ещё'),
    ).toBeInTheDocument();

    expect(
      screen.queryByLabelText('Реакция'),
    ).not.toBeInTheDocument();

    expect(
      screen.queryByLabelText('Ответить'),
    ).not.toBeInTheDocument();
  });
});

describe('Telegram video notes', () => {
  it('renders an incoming Telegram video note as a circular media bubble', () => {
    renderTimeline(
      pageOf([
        makeMessage({
          id: 'video-note-1',
          media: {
            kind: 'videoNote',
            fileID: 'video-note-file',
            name: 'Видеосообщение',
            mimeType: 'video/mp4',
            width: 240,
            height: 240,
            duration: 8,
          },
        }),
      ]),
    );

    const video = document.querySelector(
      'video.video-note-video',
    );

    expect(video).toBeInTheDocument();

    expect(
      video?.closest('.message-bubble'),
    ).toHaveClass('video-note-bubble');
  });

  it('does not make an outgoing video round just because of its recorder file name', () => {
    renderTimeline(
      pageOf([
        makeMessage({
          id: 'video-note-2',
          isOutgoing: true,
          media: {
            kind: 'video',
            fileID: 'recorded-video-file',
            name: 'video-2026-10-01T20-55-00-000Z.mp4',
            mimeType: 'video/mp4',
            duration: 5,
          },
        }),
      ]),
    );

    expect(document.querySelector('video.video-note-video')).not.toBeInTheDocument();
    expect(document.querySelector('video.message-video')).toHaveAttribute('controls');
  });

  it('plays and pauses on tap and draws progress around the circle', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', { configurable: true, value: false });
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', { configurable: true, value: true });
      this.dispatchEvent(new Event('pause'));
    });

    renderTimeline(pageOf([makeMessage({
      id: 'video-note-play',
      media: { kind: 'videoNote', fileID: 'vn-play', name: 'Видеосообщение', mimeType: 'video/mp4', width: 384, height: 384, duration: 10 },
    })]));

    const button = screen.getByLabelText('Воспроизвести видеосообщение');
    fireEvent.click(button);
    expect(play).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(button).toHaveClass('playing'));

    // A browser recording reports Infinity until fully read; Telegram's own
    // duration keeps the ring moving.
    const video = document.querySelector('video.video-note-video') as HTMLVideoElement;
    Object.defineProperty(video, 'duration', { configurable: true, value: Number.POSITIVE_INFINITY });
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 5 });
    fireEvent(video, new Event('timeupdate'));
    await waitFor(() => expect(document.querySelector('.video-note-ring-progress')).toHaveAttribute('stroke-dashoffset', '50'));

    fireEvent.click(screen.getByLabelText('Пауза видеосообщения'));
    expect(pause).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(button).not.toHaveClass('playing'));

    play.mockRestore();
    pause.mockRestore();
  });

  it('reports why play() was rejected instead of swallowing it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValue(new DOMException('The element has no supported sources.', 'NotSupportedError'));

    renderTimeline(pageOf([makeMessage({
      id: 'video-note-broken',
      media: { kind: 'videoNote', fileID: 'vn-broken', name: 'Видеосообщение', mimeType: 'video/mp4', width: 384, height: 384, duration: 4 },
    })]));

    const button = screen.getByLabelText('Воспроизвести видеосообщение');
    fireEvent.click(button);

    await waitFor(() => expect(button).toHaveClass('failed'));
    expect(button).toHaveAttribute('title', 'Видео не удалось воспроизвести');
    expect(warn).toHaveBeenCalledWith('[video-note] playback failed', expect.objectContaining({
      stage: 'play()',
      reason: 'NotSupportedError: The element has no supported sources.',
    }));

    play.mockRestore();
    warn.mockRestore();
  });

  it('keeps an ordinary Telegram video rectangular', () => {
    renderTimeline(
      pageOf([
        makeMessage({
          id: 'regular-video',
          media: {
            kind: 'video',
            fileID: 'normal-video-file',
            name: 'presentation.mp4',
            mimeType: 'video/mp4',
            width: 1920,
            height: 1080,
            duration: 20,
          },
        }),
      ]),
    );

    expect(
      document.querySelector('video.message-video'),
    ).toBeInTheDocument();

    expect(
      document.querySelector('video.video-note-video'),
    ).not.toBeInTheDocument();
  });
});

describe('Telegram message metadata', () => {
  it('draws a service event as a light line instead of a bubble', () => {
    renderTimeline(pageOf([makeMessage({ id: '1', text: '', serviceText: 'Анна добавила: Пётр' })]));
    expect(screen.getByText('Анна добавила: Пётр')).toBeInTheDocument();
    expect(document.querySelectorAll('.message-bubble')).toHaveLength(0);
  });

  it('names the forward origin and marks an edited message', () => {
    renderTimeline(pageOf([
      makeMessage({ id: '1', forwardedFrom: 'Канал Новости', editedAt: 1_800_000_500 }),
    ]));
    expect(screen.getByText(/Переслано от Канал Новости/)).toBeInTheDocument();
    expect(screen.getByText('изменено')).toBeInTheDocument();
  });

  it('shows the sender only in a group chat, and only once per run', () => {
    const messages = [
      makeMessage({ id: '1', senderID: '5', senderName: 'Пётр', date: 1_800_000_000 }),
      makeMessage({ id: '2', senderID: '5', senderName: 'Пётр', date: 1_800_000_060 }),
      makeMessage({ id: '3', senderID: '6', senderName: 'Анна', date: 1_800_000_120 }),
    ];
    renderTimeline(pageOf(messages), { chat: makeChat({ id: 'chat-1', title: 'Группа', kind: 'supergroup' }) });
    expect(screen.getAllByText('Пётр')).toHaveLength(1);
    expect(screen.getByText('Анна')).toBeInTheDocument();
  });

  it('shows a pending outgoing bubble without waiting for Telegram', () => {
    renderTimeline(pageOf([makeMessage({ id: 'pending-1', isOutgoing: true, sendingState: 'sending', isOptimistic: true })]));
    expect(screen.getByLabelText('Отправляется')).toBeInTheDocument();
    // A message still on its way carries no actions to offer.
    expect(document.querySelector('.message-tools')).toBeNull();
  });

  it('reports a failed send instead of pretending it went out', () => {
    renderTimeline(pageOf([makeMessage({ id: '1', isOutgoing: true, sendingState: 'failed:Нет сети' })]));
    expect(screen.getByText(/не отправлено/)).toBeInTheDocument();
  });

  it('offers retry on the visible failed outgoing bubble', async () => {
    const { props } = renderTimeline(pageOf([makeMessage({ id: 'failed-1', isOutgoing: true, sendingState: 'failed:Нет сети' })]));
    await userEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(props.onRetry).toHaveBeenCalledWith('failed-1');
  });

  it('renders the newly appended outgoing row when timeline input grows', () => {
    const existing = makeMessage({ id: '1' });
    const { rerenderPage } = renderTimeline(pageOf([existing]));
    const sent = makeMessage({ id: '2', isOutgoing: true, sendingState: 'sent' });
    rerenderPage(pageOf([existing, sent]));

    expect(document.querySelector('[data-message-id="2"]')).toBeInTheDocument();
  });

  it('shows reactions with their counts and toggles the chosen one', async () => {
    const { props } = renderTimeline(pageOf([
      makeMessage({ id: '1', reactions: [{ key: '👍', count: 2, isChosen: true }] }),
    ]));
    await userEvent.click(screen.getByRole('button', { name: /👍/ }));
    expect(props.onReaction).toHaveBeenCalledWith('1', '👍', true);
  });
});

describe('message actions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api, 'setDraft').mockResolvedValue({ status: 'ok' });
  });

  it('offers edit and delete only once Telegram has answered', async () => {
    vi.spyOn(api, 'messageActions').mockResolvedValue(
      makeMessage({ id: '1', canBeEdited: true, canBeDeletedForSelf: true, canBeDeletedForAll: false }),
    );
    renderTimeline(pageOf([makeMessage({ id: '1', isOutgoing: true })]));
    await userEvent.click(screen.getByRole('button', { name: 'Ещё' }));
    await waitFor(() => expect(screen.getByText('Изменить')).toBeInTheDocument());
    expect(screen.getByText('Удалить')).toBeInTheDocument();
  });

  it('never offers an action Telegram refused', async () => {
    vi.spyOn(api, 'messageActions').mockResolvedValue(
      makeMessage({ id: '1', canBeEdited: false, canBeDeletedForSelf: false, canBeDeletedForAll: false }),
    );
    renderTimeline(pageOf([makeMessage({ id: '1', isOutgoing: true })]));
    await userEvent.click(screen.getByRole('button', { name: 'Ещё' }));
    await waitFor(() => expect(screen.getByText(/не разрешает/)).toBeInTheDocument());
    expect(screen.queryByText('Изменить')).not.toBeInTheDocument();
    expect(screen.queryByText('Удалить')).not.toBeInTheDocument();
  });

  it('asks Telegram which reactions this message allows instead of guessing', async () => {
    const available = vi.spyOn(api, 'availableReactions').mockResolvedValue([
      { value: '👍', emoji: '👍' },
      { value: '🔥', emoji: '🔥' },
    ]);
    const { props } = renderTimeline(pageOf([makeMessage({ id: '1' })]));
    await userEvent.click(screen.getByRole('button', { name: 'Реакция' }));
    await waitFor(() => expect(available).toHaveBeenCalledWith('chat-1', '1'));
    await userEvent.click(await screen.findByRole('button', { name: '🔥' }));
    expect(props.onReaction).toHaveBeenCalledWith('1', '🔥', false);
  });

  it('keeps Telegram reaction availability scoped to the selected message', async () => {
    const available = vi.spyOn(api, 'availableReactions').mockImplementation(async (_chatID, messageID) => (
      messageID === '1'
        ? [{ value: '👍', emoji: '👍' }]
        : [{ value: '❤', emoji: '❤️' }]
    ));
    const { props } = renderTimeline(pageOf([
      makeMessage({ id: '1' }),
      makeMessage({ id: '2' }),
    ]));

    const user = userEvent.setup();
    const reactionButtons = screen.getAllByRole('button', { name: 'Реакция' });

    await user.click(reactionButtons[0]);
    await user.click(await screen.findByRole('button', { name: '👍' }));
    await user.click(reactionButtons[1]);
    await user.click(await screen.findByRole('button', { name: '❤️' }));

    expect(available).toHaveBeenNthCalledWith(1, 'chat-1', '1');
    expect(available).toHaveBeenNthCalledWith(2, 'chat-1', '2');
    expect(props.onReaction).toHaveBeenNthCalledWith(1, '1', '👍', false);
    expect(props.onReaction).toHaveBeenNthCalledWith(2, '2', '❤', false);
  });

  it('shows Telegram reaction refusal and refreshes this message instead of throwing', async () => {
    const available = vi.spyOn(api, 'availableReactions').mockResolvedValue([{ value: '👍', emoji: '👍' }]);
    const onReaction = vi.fn().mockRejectedValue(new Error("The reaction isn't available for the message"));
    renderTimeline(pageOf([makeMessage({ id: '1' })]), { onReaction });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Реакция' }));
    await user.click(await screen.findByRole('button', { name: '👍' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/запрашиваем актуальный список реакций/i);
    });
    await waitFor(() => expect(available).toHaveBeenCalledTimes(2));
  });

  it('renders every reaction Telegram returned instead of truncating the picker', async () => {
    const reactions = Array.from({ length: 24 }, (_, index) => ({
      value: `reaction-${index}`,
      emoji: `R${index}`,
    }));
    vi.spyOn(api, 'availableReactions').mockResolvedValue(reactions);
    renderTimeline(pageOf([makeMessage({ id: '1' })]));

    await userEvent.click(screen.getByRole('button', { name: 'Реакция' }));

    expect(await screen.findByRole('button', { name: 'R23' })).toBeInTheDocument();
  });

  it('edits a message through Telegram and waits for its answer', async () => {
    vi.spyOn(api, 'messageActions').mockResolvedValue(
      makeMessage({ id: '1', canBeEdited: true, canBeDeletedForSelf: true, canBeDeletedForAll: true }),
    );
    const edit = vi.spyOn(api, 'editMessage').mockResolvedValue(makeMessage({ id: '1', text: 'Исправлено' }));
    renderTimeline(pageOf([makeMessage({ id: '1', text: 'Опечатка', isOutgoing: true })]));
    await userEvent.click(screen.getByRole('button', { name: 'Ещё' }));
    await userEvent.click(await screen.findByText('Изменить'));
    const field = screen.getByLabelText('Изменить сообщение');
    await userEvent.clear(field);
    await userEvent.type(field, 'Исправлено');
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(edit).toHaveBeenCalledWith('chat-1', '1', 'Исправлено');
  });

  it('replies to a message and shows the quote in the composer', async () => {
    renderTimeline(pageOf([makeMessage({ id: '1', text: 'Вопрос', senderName: 'Анна' })]));
    await userEvent.click(screen.getByRole('button', { name: 'Ответить' }));
    const composer = document.querySelector('.reply-composer');
    expect(composer).not.toBeNull();
    expect(within(composer as HTMLElement).getByText(/Анна: Вопрос/)).toBeInTheDocument();
  });

  it('loads the neighbourhood of a quote that is older than the window', async () => {
    const context = vi.spyOn(api, 'messageContext').mockResolvedValue(pageOf([
      makeMessage({ id: '900', text: 'Старое сообщение' }),
    ]));
    renderTimeline(pageOf([makeMessage({ id: '1000', text: 'Ответ', replyToMessageID: '900' })]));
    await userEvent.click(screen.getByTitle('Показать сообщение'));
    await waitFor(() => expect(context).toHaveBeenCalledWith('chat-1', '900'));
    expect(await screen.findByText('Сообщение из истории')).toBeInTheDocument();
  });
});

describe('Telegram cloud drafts', () => {
  it('restores the Telegram draft into the composer', () => {
    renderTimeline(
      pageOf([makeMessage({ id: '1' })]),
      {
        chat: makeChat({
          id: 'chat-1',
          title: 'Черновик',
          draftText: 'Не забыть уточнить стоимость',
        }),
      },
    );

    expect(
      screen.getByLabelText('Сообщение'),
    ).toHaveValue('Не забыть уточнить стоимость');
  });

  it('debounces edited composer text into Telegram draft storage', async () => {
    const draft = vi
      .spyOn(api, 'setDraft')
      .mockResolvedValue({ status: 'ok' });

    renderTimeline(
      pageOf([makeMessage({ id: '1' })]),
    );

    const field = screen.getByLabelText('Сообщение');

    await userEvent.type(field, 'Черновик');

    await waitFor(
      () => {
        expect(draft).toHaveBeenCalledWith(
          'chat-1',
          'Черновик',
          undefined,
        );
      },
      { timeout: 1_500 },
    );
  });
});

describe('composer', () => {
  it('hands the text over at once and clears the field', async () => {
    const { props } = renderTimeline(pageOf([makeMessage({ id: '1' })]));
    const field = screen.getByLabelText('Сообщение');
    await userEvent.type(field, 'Привет');
    await userEvent.click(screen.getByRole('button', { name: 'Отправить сообщение' }));
    // The fourth argument is the name-mentions to send; plain text carries none.
    expect(props.onSend).toHaveBeenCalledWith('Привет', undefined, undefined, []);
    await waitFor(() => expect(field).toHaveValue(''));
  });

  it('gives the text back when the send fails', async () => {
    const onSend = vi.fn().mockRejectedValue(new Error('Нет сети'));
    renderTimeline(pageOf([makeMessage({ id: '1' })]), { onSend });
    const field = screen.getByLabelText('Сообщение');
    await userEvent.type(field, 'Привет');
    await userEvent.click(screen.getByRole('button', { name: 'Отправить сообщение' }));
    await waitFor(() => expect(field).toHaveValue('Привет'));
    expect(screen.getByRole('alert')).toHaveTextContent('Нет сети');
  });

  it('queues a Finder clipboard file when it is pasted into the composer', () => {
    renderTimeline(pageOf([makeMessage({ id: '1' })]));

    const field = screen.getByLabelText('Сообщение');

    const file = new File(
      ['invoice'],
      'invoice.pdf',
      { type: 'application/pdf' },
    );

    fireEvent.paste(field, {
      clipboardData: {
        files: [file],
        items: [
          {
            kind: 'file',
            type: 'application/pdf',
            getAsFile: () => file,
          },
        ],
      },
    });

    expect(
      screen.getByText('invoice.pdf'),
    ).toBeInTheDocument();

    expect(
      screen.getAllByText('invoice.pdf'),
    ).toHaveLength(1);

    expect(field).toHaveValue('');
  });

  it('queues several attachments and sends them with one submit', async () => {
    const { props } = renderTimeline(pageOf([makeMessage({ id: '1' })]));

    const first = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' });
    const second = new File(['document'], 'brief.pdf', { type: 'application/pdf' });

    await userEvent.upload(screen.getByLabelText('Вложения'), [first, second]);

    expect(screen.getByText('photo.jpg')).toBeInTheDocument();
    expect(screen.getByText('brief.pdf')).toBeInTheDocument();

    const field = screen.getByLabelText('Сообщение');
    await userEvent.type(field, 'Общий комментарий');

    await userEvent.click(screen.getByRole('button', { name: 'Отправить сообщение' }));

    await waitFor(() => expect(props.onSendMedia).toHaveBeenCalledTimes(2));

    expect(props.onSendMedia).toHaveBeenNthCalledWith(
      1,
      first,
      'Общий комментарий',
      undefined,
      undefined, // ordinary attachments are never video notes
    );

    expect(props.onSendMedia).toHaveBeenNthCalledWith(
      2,
      second,
      '',
      undefined,
      undefined, // ordinary attachments are never video notes
    );

    expect(props.onSend).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.queryByText('photo.jpg')).not.toBeInTheDocument();
      expect(screen.queryByText('brief.pdf')).not.toBeInTheDocument();
      expect(field).toHaveValue('');
    });
  });

  it('sends a picked audio file as an audio file, not as a voice message', async () => {
    const { props } = renderTimeline(pageOf([makeMessage({ id: '1' })]));
    const song = new File(['a'], 'song.mp3', { type: 'audio/mpeg' });
    await userEvent.upload(screen.getByLabelText('Вложения'), [song]);
    await userEvent.click(screen.getByRole('button', { name: 'Отправить сообщение' }));
    await waitFor(() => {
      expect(props.onSendMedia).toHaveBeenCalledWith(song, '', undefined, undefined);
    });
  });

  it('sends photos as uncompressed files when asked', async () => {
    const { props } = renderTimeline(pageOf([makeMessage({ id: '1' })]));
    const photo = new File(['p'], 'one.jpg', { type: 'image/jpeg' });
    await userEvent.upload(screen.getByLabelText('Вложения'), [photo]);
    await userEvent.click(screen.getByLabelText(/Без сжатия/));
    await userEvent.click(screen.getByRole('button', { name: 'Отправить сообщение' }));
    await waitFor(() => {
      expect(props.onSendMedia).toHaveBeenCalledWith(photo, '', undefined, { asFile: true });
    });
  });

  it('sends multiple photos as one Telegram album', async () => {
    const { props } = renderTimeline(
      pageOf([makeMessage({ id: '1' })])
    );

    const first = new File(
      ['first'], 'first.jpg', { type: 'image/jpeg' }
    );
    const second = new File(
      ['second'], 'second.jpg', { type: 'image/jpeg' }
    );

    await userEvent.upload(
      screen.getByLabelText('Вложения'),
      [first, second]
    );

    await userEvent.type(
      screen.getByLabelText('Сообщение'),
      'Общая подпись'
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Отправить сообщение' })
    );

    await waitFor(() => {
      expect(props.onSendAlbum).toHaveBeenCalledTimes(1);
    });

    expect(props.onSendAlbum).toHaveBeenCalledWith(
      [first, second],
      'Общая подпись',
      undefined,
      false
    );

    expect(props.onSendMedia).not.toHaveBeenCalled();
    expect(props.onSend).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.queryByText('first.jpg')).not.toBeInTheDocument();
      expect(screen.queryByText('second.jpg')).not.toBeInTheDocument();
    });
  });

  it('says so instead of offering a composer where Telegram forbids writing', () => {
    renderTimeline(pageOf([makeMessage({ id: '1' })]), {
      details: { chatID: 'chat-1', isVerified: false, canSendMessages: false, availableReactions: [] },
    });
    expect(screen.getByText(/нельзя писать/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Сообщение')).not.toBeInTheDocument();
  });
});

describe('conversation header', () => {
  it('shows Telegram presence and the CRM state side by side', () => {
    renderTimeline(pageOf([makeMessage({ id: '1' })]), {
      chat: makeChat({ id: 'chat-1', title: 'Клиент', statusID: 'in-progress', priority: 'high', isFocusPinned: true }),
      details: { chatID: 'chat-1', presence: 'online', isVerified: false, canSendMessages: true, availableReactions: [] },
    });
    expect(screen.getByText('в сети')).toBeInTheDocument();
    expect(screen.getByText('В работе')).toBeInTheDocument();
    expect(screen.getByText('Высокий')).toBeInTheDocument();
    expect(screen.getByText('В Фокусе')).toBeInTheDocument();
  });

  it('prefers a typing notice over presence while somebody is typing', () => {
    renderTimeline(pageOf([makeMessage({ id: '1' })]), {
      details: { chatID: 'chat-1', presence: 'online', isVerified: false, canSendMessages: true, availableReactions: [] },
      typing: 'Анна',
    });
    expect(screen.getByText('Анна печатает…')).toBeInTheDocument();
  });
});
