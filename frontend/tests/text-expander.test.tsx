import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TextExpander } from '@/components/TextExpander';

function Composer({ onSend }: { onSend: (text: string) => void }) {
  const [text, setText] = useState('Привет');
  return (
    <div data-expand-scope>
      <textarea aria-label="Сообщение" data-expand-title="Сообщение · Клиент" value={text} onChange={(event) => setText(event.target.value)} />
      <button type="button" data-expand-submit="Отправить" onClick={() => onSend(text)}>→</button>
      <output data-testid="state">{text}</output>
    </div>
  );
}

/** An inline editor that saves and closes on blur, like the client card fields. */
function InlineNote({ onSave }: { onSave: (text: string) => void }) {
  const [editing, setEditing] = useState(true);
  const [text, setText] = useState('заметка');
  if (!editing) return <span>закрыто</span>;
  return <textarea aria-label="Заметка" value={text} onChange={(event) => setText(event.target.value)} onBlur={() => { onSave(text); setEditing(false); }} />;
}

const frame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

// jsdom lays nothing out; give fields a real-looking box so the trigger shows.
beforeEach(() => {
  vi.spyOn(HTMLTextAreaElement.prototype, 'getBoundingClientRect').mockReturnValue(
    { top: 400, left: 20, right: 520, bottom: 440, width: 500, height: 40, x: 20, y: 400, toJSON: () => ({}) } as DOMRect,
  );
});

describe('full-screen text editing', () => {
  it('opens from the focused field, edits it live and keeps the text on close', async () => {
    const user = userEvent.setup();
    render(<><Composer onSend={vi.fn()} /><TextExpander /></>);
    await user.click(screen.getByLabelText('Сообщение'));
    await user.click(screen.getByRole('button', { name: 'Развернуть поле на весь экран' }));
    const dialog = screen.getByRole('dialog', { name: /Сообщение · Клиент/ });
    const big = dialog.querySelector('textarea')!;
    await frame();
    expect(big).toHaveValue('Привет');

    await user.type(big, '{Enter}вторая строка');
    expect(screen.getByTestId('state')).toHaveTextContent('Привет вторая строка');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Сообщение')).toHaveValue('Привет\nвторая строка');
  });

  it('opens with ⌘⇧E and sends through the field’s own send button', async () => {
    const onSend = vi.fn();
    const user = userEvent.setup();
    render(<><Composer onSend={onSend} /><TextExpander /></>);
    await user.click(screen.getByLabelText('Сообщение'));
    await user.keyboard('{Meta>}{Shift>}e{/Shift}{/Meta}');
    const big = screen.getByRole('dialog').querySelector('textarea')!;
    await frame();
    await user.type(big, '!');
    await user.click(screen.getByRole('button', { name: /Отправить/ }));
    await frame();
    expect(onSend).toHaveBeenCalledWith('Привет!');
  });

  it('does not close an inline editor that saves on blur', async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    render(<><InlineNote onSave={onSave} /><TextExpander /></>);
    await user.click(screen.getByLabelText('Заметка'));
    await user.click(screen.getByRole('button', { name: 'Развернуть поле на весь экран' }));
    await frame();
    const big = screen.getByRole('dialog').querySelector('textarea')!;
    expect(big).toHaveFocus();
    expect(onSave).not.toHaveBeenCalled();

    await user.type(big, ' длинная');
    await user.click(screen.getByRole('button', { name: 'Готово' }));
    await frame();
    expect(screen.getByLabelText('Заметка')).toHaveValue('заметка длинная');
    expect(screen.getByLabelText('Заметка')).toHaveFocus();

    fireEvent.blur(screen.getByLabelText('Заметка'));
    expect(onSave).toHaveBeenCalledWith('заметка длинная');
  });

  it('keeps Escape from reaching window listeners such as the quick chat', async () => {
    const onWindowEscape = vi.fn();
    window.addEventListener('keydown', onWindowEscape);
    const user = userEvent.setup();
    render(<><Composer onSend={vi.fn()} /><TextExpander /></>);
    await user.click(screen.getByLabelText('Сообщение'));
    await user.click(screen.getByRole('button', { name: 'Развернуть поле на весь экран' }));
    await frame();
    await user.keyboard('{Escape}');
    expect(onWindowEscape).not.toHaveBeenCalled();
    window.removeEventListener('keydown', onWindowEscape);
  });

  it('skips fields that opt out', async () => {
    const user = userEvent.setup();
    render(<><div data-expand="off"><textarea aria-label="Код" /></div><TextExpander /></>);
    await user.click(screen.getByLabelText('Код'));
    expect(screen.queryByRole('button', { name: 'Развернуть поле на весь экран' })).not.toBeInTheDocument();
  });
});
