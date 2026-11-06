import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ForwardDialog, rankForwardTargets, switchLayout } from '@/components/ForwardDialog';
import { api } from '@/lib/api';
import { makeChat, makeMessage } from './factories';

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

const source = makeChat({ id: 'src', title: 'Источник' });
const chats = [
  source,
  makeChat({ id: 'viktor', title: 'Viktor Svynar', lastMessageAt: 1_800_000_100 }),
  makeChat({ id: 'anna', title: 'Анна Коваль', lastMessageAt: 1_800_000_300 }),
  makeChat({ id: 'olga', title: 'Ольга', lastMessageAt: 1_800_000_200, telegramArchived: true }),
  makeChat({ id: 'team', title: 'Команда', pinned: true, lastMessageAt: 1_700_000_000 }),
];

describe('forward targets', () => {
  it('finds a name typed in the wrong keyboard layout', () => {
    expect(switchLayout('fyyf')).toBe('анна');
    expect(rankForwardTargets(chats, 'fyy', [], 'src').map((chat) => chat.id)).toEqual(['anna']);
    expect(rankForwardTargets(chats, 'мшл', [], 'src').map((chat) => chat.id)).toEqual(['viktor']);
  });

  it('offers recent targets first, then pinned, then by activity, archived last, never the source', () => {
    expect(rankForwardTargets(chats, '', ['viktor'], 'src').map((chat) => chat.id))
      .toEqual(['viktor', 'team', 'anna', 'olga']);
  });
});

describe('ForwardDialog', () => {
  beforeEach(() => {
    storage.clear();
    vi.spyOn(api, 'chats').mockResolvedValue(chats);
  });
  afterEach(() => vi.restoreAllMocks());

  it('forwards in two Enters: the first picks the match, the second sends', async () => {
    const forward = vi.spyOn(api, 'forwardMessages').mockResolvedValue({ status: 'ok' });
    const onForwarded = vi.fn();
    render(
      <ForwardDialog
        sourceChat={source}
        messages={[makeMessage({ id: '30' }), makeMessage({ id: '4' })]}
        chatChoices={chats}
        onClose={vi.fn()}
        onForwarded={onForwarded}
      />,
    );
    const search = screen.getByLabelText('Поиск получателя');
    expect(search).toHaveFocus();
    await userEvent.type(search, 'vik{Enter}');
    expect(forward).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Переслать в «Viktor Svynar»/ })).toBeEnabled();
    await userEvent.type(search, '{Enter}');
    await waitFor(() => expect(onForwarded).toHaveBeenCalledWith([expect.objectContaining({ id: 'viktor' })]));
    // Telegram wants the messages oldest first.
    expect(forward).toHaveBeenCalledWith('src', 'viktor', ['4', '30'], { comment: undefined, hideAuthor: undefined });
    expect(JSON.parse(window.localStorage.getItem('morgancrm.forward.recent') ?? '[]')).toEqual(['viktor']);
  });

  it('sends to several chats with a comment and without the author', async () => {
    const forward = vi.spyOn(api, 'forwardMessages').mockResolvedValue({ status: 'ok' });
    const onForwarded = vi.fn();
    render(
      <ForwardDialog sourceChat={source} messages={[makeMessage({ id: '7' })]} chatChoices={chats} onClose={vi.fn()} onForwarded={onForwarded} />,
    );
    await userEvent.click(screen.getByRole('option', { name: /Viktor Svynar/ }));
    await userEvent.click(screen.getByRole('option', { name: /Анна Коваль/ }));
    await userEvent.type(screen.getByLabelText('Комментарий к пересылке'), 'Глянь');
    await userEvent.click(screen.getByLabelText('Без автора'));
    await userEvent.click(screen.getByRole('button', { name: /Переслать в 2 чата/ }));
    await waitFor(() => expect(onForwarded).toHaveBeenCalled());
    expect(forward).toHaveBeenCalledTimes(2);
    expect(forward).toHaveBeenCalledWith('src', 'anna', ['7'], { comment: 'Глянь', hideAuthor: true });
  });

  it('keeps only the failed chats selected so a retry does not send twice', async () => {
    vi.spyOn(api, 'forwardMessages').mockImplementation(async (_from, to) => {
      if (to === 'anna') throw new Error('Нет прав');
      return { status: 'ok' };
    });
    const onForwarded = vi.fn();
    render(
      <ForwardDialog sourceChat={source} messages={[makeMessage({ id: '7' })]} chatChoices={chats} onClose={vi.fn()} onForwarded={onForwarded} />,
    );
    await userEvent.click(screen.getByRole('option', { name: /Viktor Svynar/ }));
    await userEvent.click(screen.getByRole('option', { name: /Анна Коваль/ }));
    await userEvent.click(screen.getByRole('button', { name: /Переслать в 2 чата/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не ушло в «Анна Коваль»: Нет прав');
    expect(onForwarded).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Переслать в «Анна Коваль»/ })).toBeEnabled();
  });

  it('closes on Esc without letting the quick chat underneath hear it', async () => {
    const onClose = vi.fn();
    const outside = vi.fn();
    window.addEventListener('keydown', outside);
    render(
      <ForwardDialog sourceChat={source} messages={[makeMessage({ id: '7' })]} chatChoices={chats} onClose={onClose} onForwarded={vi.fn()} />,
    );
    await userEvent.keyboard('{Escape}');
    window.removeEventListener('keydown', outside);
    expect(onClose).toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();
  });
});
