import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageTimeline } from '@/components/MessageTimeline';
import {
  appendToNote, DeleteMessagesDialog, selectionRange, selectionText, TaskFromMessagesDialog,
} from '@/components/MessageSelection';
import { api } from '@/lib/api';
import type { Message, MessagePage } from '@/lib/types';
import { makeCatalog, makeChat, makeChatActions, makeMessage } from './factories';

const messages: Message[] = [
  makeMessage({ id: '1', text: 'Привет', senderName: 'Анна', date: 1_800_000_000 }),
  makeMessage({ id: '2', text: 'Есть вопрос', senderName: 'Анна', date: 1_800_000_010 }),
  makeMessage({ id: '3', text: '', serviceText: 'Анна вошла в группу', date: 1_800_000_020 }),
  makeMessage({ id: '4', text: 'Слушаю', isOutgoing: true, date: 1_800_000_030 }),
  makeMessage({ id: '5', text: 'Договорились', senderName: 'Анна', date: 1_800_000_040 }),
];

function pageOf(items: Message[]): MessagePage {
  return { chatID: 'chat-1', messages: items, hasOlder: false, hasNewer: false, oldestID: items[0]?.id, newestID: items.at(-1)?.id };
}

function renderTimeline(overrides: Partial<React.ComponentProps<typeof MessageTimeline>> = {}) {
  const chatActions = makeChatActions();
  render(
    <MessageTimeline
      chat={makeChat({ id: 'chat-1', title: 'Анна', note: 'Старое' })}
      catalog={makeCatalog()}
      chatActions={chatActions}
      page={pageOf(messages)}
      onEnsureOpen={vi.fn()}
      onPage={vi.fn()}
      onSend={vi.fn().mockResolvedValue(undefined)}
      onRetry={vi.fn().mockResolvedValue(undefined)}
      onSendMedia={vi.fn().mockResolvedValue(undefined)}
      onSendAlbum={vi.fn().mockResolvedValue(undefined)}
      onReaction={vi.fn().mockResolvedValue(undefined)}
      viewportMemory={new Map()}
      {...overrides}
    />,
  );
  return { chatActions };
}

const row = (id: string) => document.querySelector<HTMLElement>(`.message-row[data-message-id="${id}"]`)!;
const check = (id: string) => row(id).querySelector<HTMLElement>('.message-select-check')!;
const selected = () => [...document.querySelectorAll('.message-row.selected')].map((node) => node.getAttribute('data-message-id'));

describe('selection helpers', () => {
  it('takes a range in either direction and skips service lines', () => {
    expect(selectionRange(messages, '5', '2')).toEqual(['2', '4', '5']);
  });

  it('copies one message as is and several under their authors', () => {
    expect(selectionText([messages[0]], 'Анна')).toBe('Привет');
    const text = selectionText([messages[0], messages[1], messages[3]], 'Анна');
    expect(text).toMatch(/^Анна · .+\nПривет\nЕсть вопрос\n\nВы · .+\nСлушаю$/);
  });

  it('appends to the client note under a dated heading', () => {
    expect(appendToNote('Старое', [messages[0]], 'Анна')).toMatch(/^Старое\n\n— Из переписки, .+ —\nПривет$/);
  });
});

describe('selecting in the timeline', () => {
  beforeEach(() => { vi.spyOn(api, 'setDraft').mockResolvedValue({ status: 'ok' }); });
  afterEach(() => vi.restoreAllMocks());

  it('starts from the check circle, then clicks, Shift and dragging select', () => {
    renderTimeline();
    fireEvent.mouseDown(check('1'));
    fireEvent.mouseUp(window);
    expect(selected()).toEqual(['1']);
    expect(screen.getByRole('toolbar', { name: 'Действия с выбранными сообщениями' })).toHaveTextContent('1 выбрано');

    // A plain press on another message now selects it.
    fireEvent.mouseDown(row('4'));
    fireEvent.mouseUp(window);
    expect(selected()).toEqual(['1', '4']);

    // Shift extends from the last one pressed.
    fireEvent.mouseDown(row('2'), { shiftKey: true });
    fireEvent.mouseUp(window);
    expect(selected()).toEqual(['1', '2', '4']);

    // Pressing a selected one and dragging clears the run.
    fireEvent.mouseDown(row('4'));
    fireEvent.mouseEnter(row('5'), { buttons: 1 });
    fireEvent.mouseUp(window);
    expect(selected()).toEqual(['1', '2']);
  });

  it('Esc clears, ⌘A selects everything loaded, Delete asks to delete', async () => {
    vi.spyOn(api, 'messageActions').mockResolvedValue({ ...messages[0], canBeDeletedForSelf: true, canBeDeletedForAll: false });
    renderTimeline();
    fireEvent.pointerDown(row('1'));
    fireEvent.mouseDown(check('1'));
    fireEvent.keyDown(window, { key: 'a', code: 'KeyA', metaKey: true });
    expect(selected()).toEqual(['1', '2', '4', '5']);
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(await screen.findByRole('alertdialog', { name: 'Удалить 4 сообщения?' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(selected()).toEqual([]);
  });

  it('copies the selection and writes it into the client note', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { chatActions } = renderTimeline();
    fireEvent.mouseDown(check('1'));
    fireEvent.mouseDown(row('2'));
    await userEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: 'Копировать' }));
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/Привет\nЕсть вопрос$/));
    await userEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: 'В заметку' }));
    await waitFor(() => expect(chatActions.patch).toHaveBeenCalledWith('chat-1', {
      note: expect.stringMatching(/^Старое\n\n— Из переписки, .+ —\nАнна · .+\nПривет\nЕсть вопрос$/),
    }));
    expect(selected()).toEqual([]);
  });

  it('offers Reply and Pin only for a single message', () => {
    renderTimeline();
    fireEvent.mouseDown(check('1'));
    const toolbar = () => within(screen.getByRole('toolbar'));
    expect(toolbar().getByRole('button', { name: 'Ответить' })).toBeInTheDocument();
    fireEvent.mouseDown(row('2'));
    expect(toolbar().queryByRole('button', { name: 'Ответить' })).not.toBeInTheDocument();
    expect(toolbar().queryByRole('button', { name: 'Закрепить' })).not.toBeInTheDocument();
  });
});

describe('DeleteMessagesDialog', () => {
  afterEach(() => vi.restoreAllMocks());

  it('deletes in one call per mode and offers "for everyone" only where it is a choice', async () => {
    const caps: Record<string, [boolean, boolean]> = { 1: [true, true], 2: [true, false], 4: [false, true], 5: [false, false] };
    vi.spyOn(api, 'messageActions').mockImplementation(async (_chat, id) => ({
      ...messages[0], id, canBeDeletedForSelf: caps[id][0], canBeDeletedForAll: caps[id][1],
    }));
    const remove = vi.spyOn(api, 'deleteMessages').mockResolvedValue({ status: 'ok' });
    const onDeleted = vi.fn();
    render(
      <DeleteMessagesDialog
        chatID="chat-1"
        chatTitle="Анна"
        isGroup={false}
        messages={[messages[0], messages[1], messages[3], messages[4]]}
        onClose={vi.fn()}
        onDeleted={onDeleted}
      />,
    );
    expect(await screen.findByText('1 сообщение Telegram удалит у всех — иначе в этом чате нельзя.')).toBeInTheDocument();
    expect(screen.getByText('1 сообщение удалить нельзя — останутся.')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Удалить и у «Анна»'));
    await userEvent.click(screen.getByRole('button', { name: 'Удалить 3' }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(3));
    expect(remove).toHaveBeenCalledWith('chat-1', ['4', '1'], true);
    expect(remove).toHaveBeenCalledWith('chat-1', ['2'], false);
  });
});

describe('TaskFromMessagesDialog', () => {
  afterEach(() => vi.restoreAllMocks());

  it('prefills the title from the first line and puts the messages into the note', async () => {
    const create = vi.spyOn(api, 'createTask').mockResolvedValue({ id: 't', title: 'Привет' } as never);
    const onCreated = vi.fn();
    render(<TaskFromMessagesDialog chatID="chat-1" chatTitle="Анна" messages={[messages[0], messages[1]]} onClose={vi.fn()} onCreated={onCreated} />);
    const title = screen.getByLabelText('Название задачи');
    expect(title).toHaveValue('Привет');
    await userEvent.click(screen.getByRole('radio', { name: 'Завтра' }));
    await userEvent.type(title, ' Анне{Enter}');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(create).toHaveBeenCalledWith('chat-1', expect.objectContaining({
      title: 'Привет Анне',
      note: expect.stringMatching(/Привет\nЕсть вопрос$/),
      dueDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
    }));
  });
});
