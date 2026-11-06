import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { beginMessageDrag, MessageDragLayer } from '@/components/MessageDrag';
import { QuoteSelection, quotePosition } from '@/components/QuoteSelection';
import { api } from '@/lib/api';
import { makeMessage } from './factories';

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

// jsdom has neither layout for ranges nor PointerEvent; the code only reads
// coordinates and modifier keys, which MouseEvent carries.
Range.prototype.getBoundingClientRect = () => ({ top: 200, bottom: 216, left: 100, right: 160, width: 60, height: 16, x: 100, y: 200, toJSON: () => ({}) });

describe('quote position', () => {
  it('is the UTF-16 offset, tolerant of folded whitespace', () => {
    expect(quotePosition('Привет 👋 мир, как дела?', 'мир')).toBe('Привет 👋 '.length);
    expect(quotePosition('первая строка\nвторая   строка', 'строка вторая строка')).toBe(7);
    expect(quotePosition('текст', 'нет такого')).toBe(0);
  });
});

describe('QuoteSelection', () => {
  function Harness({ onQuote }: { onQuote: (id: string, text: string, position: number) => void }) {
    const ref = useRef<HTMLDivElement>(null);
    const message = makeMessage({ id: '9', text: 'Счёт пришлю завтра утром' });
    return (
      <>
        <div ref={ref} data-testid="scroll">
          <article data-message-id="9"><div className="message-text"><p data-testid="text">{message.text}</p></div></article>
        </div>
        <QuoteSelection container={ref} messages={[message]} onQuote={(m, quote) => onQuote(m.id, quote.text, quote.position)} />
      </>
    );
  }

  it('offers «Цитировать» for text selected in one message and quotes just that part', async () => {
    const onQuote = vi.fn();
    render(<Harness onQuote={onQuote} />);
    const node = screen.getByTestId('text').firstChild!;
    const range = document.createRange();
    range.setStart(node, 5);
    range.setEnd(node, 11);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.mouseUp(screen.getByTestId('scroll'));
    const button = await screen.findByRole('button', { name: /Цитировать/ });
    fireEvent.click(button);
    expect(onQuote).toHaveBeenCalledWith('9', 'пришлю', 5);
  });
});

describe('dragging messages to another chat', () => {
  beforeEach(() => { vi.useFakeTimers(); storage.clear(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  function setup() {
    const target = document.createElement('div');
    target.dataset.forwardTarget = 'anna';
    target.dataset.forwardTitle = 'Анна';
    document.body.appendChild(target);
    document.elementFromPoint = vi.fn(() => target);
    const forward = vi.spyOn(api, 'forwardMessages').mockResolvedValue({ status: 'ok' });
    render(<MessageDragLayer />);
    const payload = { fromChatID: 'src', fromTitle: 'Источник', messages: [makeMessage({ id: '12' }), makeMessage({ id: '3' })] };
    return { target, forward, payload };
  }

  it('shows where it would land, then forwards after the undo window, oldest first', async () => {
    const { target, forward, payload } = setup();
    act(() => beginMessageDrag(payload, { x: 10, y: 10 }));
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 50, clientY: 50 })); });
    expect(target).toHaveClass('forward-drop-hover');
    expect(screen.getByText('Переслать в «Анна»')).toBeInTheDocument();
    act(() => { window.dispatchEvent(new MouseEvent('pointerup', { clientX: 50, clientY: 50, altKey: true })); });
    expect(target).not.toHaveClass('forward-drop-hover');
    expect(screen.getByText('2 сообщения → «Анна» · без автора')).toBeInTheDocument();
    expect(forward).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
    expect(forward).toHaveBeenCalledWith('src', 'anna', ['3', '12'], { hideAuthor: true });
    expect(screen.getByText('Переслано в «Анна»')).toBeInTheDocument();
  });

  it('a wrong drop can be undone before anything is sent', async () => {
    const { forward, payload } = setup();
    act(() => beginMessageDrag(payload, { x: 10, y: 10 }));
    act(() => { window.dispatchEvent(new MouseEvent('pointerup', { clientX: 50, clientY: 50 })); });
    // The click that ends a drag is swallowed for one tick; let it pass.
    act(() => { vi.advanceTimersByTime(1); });
    fireEvent.click(screen.getByRole('button', { name: 'Отменить' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(forward).not.toHaveBeenCalled();
  });

  it('never lands back in the chat it came from, and Esc drops nothing', async () => {
    const { forward, target, payload } = setup();
    target.dataset.forwardTarget = 'src';
    act(() => beginMessageDrag(payload, { x: 10, y: 10 }));
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 50, clientY: 50 })); });
    expect(target).not.toHaveClass('forward-drop-hover');
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(forward).not.toHaveBeenCalled();
    expect(document.documentElement).not.toHaveClass('message-dragging');
  });
});
