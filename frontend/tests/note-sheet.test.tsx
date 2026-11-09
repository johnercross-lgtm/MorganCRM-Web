import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NoteSheet, noteAsMessage, noteHeading, sendPresets } from '@/components/NoteSheet';
import { makeChat } from './factories';

const storage = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  },
});

const note = { id: 'n1', kind: 'workspace' as const, title: 'План на неделю', text: 'Позвонить Анне\nОтправить счёт', updatedAt: Date.now() };

function setup(extra: Record<string, unknown> = {}) {
  const props = {
    chatChoices: [makeChat({ id: 'anna', title: 'Анна Петрова' }), makeChat({ id: 'bob', title: 'Боб' })],
    onClose: vi.fn(),
    onCreate: vi.fn().mockResolvedValue(undefined),
    onUpdate: vi.fn().mockResolvedValue(undefined),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onSend: vi.fn().mockResolvedValue(undefined),
  };
  render(<NoteSheet note={note} {...props} {...extra} />);
  return props;
}

describe('note helpers', () => {
  it('falls back to the first line for a heading and joins heading and text for sending', () => {
    expect(noteHeading({ title: '', text: '\n  Первая строка\nвторая' })).toBe('Первая строка');
    expect(noteAsMessage('Тема', ' текст ')).toBe('Тема\n\nтекст');
  });

  it('offers now, in an hour, tomorrow and Monday, and the evening only while it is ahead', () => {
    const morning = sendPresets(new Date(2026, 10, 9, 10, 0)).map((preset) => preset.id);
    expect(morning).toEqual(['now', 'hour', 'evening', 'tomorrow', 'monday']);
    const night = sendPresets(new Date(2026, 10, 9, 20, 0)).map((preset) => preset.id);
    expect(night).not.toContain('evening');
    const monday = sendPresets(new Date(2026, 10, 9, 10, 0)).find((preset) => preset.id === 'monday')!;
    expect(monday.at!.getDay()).toBe(1);
    expect(monday.at!.getDate()).toBe(16);
  });
});

describe('NoteSheet', () => {
  it('opens as a read-only sheet with a bold heading, not an editor', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'План на неделю' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Заголовок заметки')).toBeNull();
    expect(screen.getByRole('button', { name: /Изменить/ })).toBeInTheDocument();
  });

  it('edits in place and saves with ⌘Enter', async () => {
    const { onUpdate } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Изменить/ }));
    fireEvent.change(screen.getByLabelText('Заголовок заметки'), { target: { value: 'План' } });
    fireEvent.keyDown(screen.getByLabelText('Текст заметки'), { key: 'Enter', metaKey: true });
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith('n1', 'План', 'Позвонить Анне\nОтправить счёт'));
    expect(await screen.findByRole('heading', { name: 'План' })).toBeInTheDocument();
  });

  it('sends the note to a chat later, as heading plus text', async () => {
    const { onSend, onClose } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    fireEvent.click(screen.getByRole('button', { name: /Анна Петрова/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Завтра утром/ }));
    fireEvent.click(screen.getByRole('button', { name: /Запланировать/ }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    const [chatID, text, when] = onSend.mock.calls[0]!;
    expect(chatID).toBe('anna');
    expect(text).toBe('План на неделю\n\nПозвонить Анне\nОтправить счёт');
    expect(new Date(when).getHours()).toBe(9);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks before deleting and only then deletes', async () => {
    const { onDelete, onClose } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Ещё' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Удалить' }));
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Удалить/ }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith('n1'));
    expect(onClose).toHaveBeenCalled();
  });
});

import { within } from '@testing-library/react';
