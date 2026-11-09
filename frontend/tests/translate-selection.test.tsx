import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { looksEnglish, TranslateSelection } from '@/components/TranslateSelection';
import { api } from '@/lib/api';

Range.prototype.getBoundingClientRect = () => ({ top: 100, bottom: 116, left: 100, right: 180, width: 80, height: 16, x: 100, y: 100, toJSON: () => ({}) });

describe('looksEnglish', () => {
  it('accepts English, rejects Cyrillic, numbers and tiny scraps', () => {
    expect(looksEnglish('Please send the invoice tomorrow')).toBe(true);
    expect(looksEnglish('Нужно прислать счёт')).toBe(false);
    expect(looksEnglish('Отправь invoice')).toBe(false);
    expect(looksEnglish('12345')).toBe(false);
    expect(looksEnglish('ok')).toBe(false);
  });
});

describe('TranslateSelection', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  function select(text: string) {
    const node = document.body.appendChild(document.createElement('p'));
    node.textContent = text;
    const range = document.createRange();
    range.selectNodeContents(node);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    return node;
  }

  it('fades in a translation a moment after English text is selected, and leaves with the selection', async () => {
    const translate = vi.spyOn(api, 'translate').mockResolvedValue({ text: 'Пожалуйста, пришлите счёт завтра', detected: 'en' });
    render(<TranslateSelection />);
    select('Please send the invoice tomorrow');
    expect(translate).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(translate).toHaveBeenCalledWith('Please send the invoice tomorrow');
    expect(screen.getByText('Пожалуйста, пришлите счёт завтра')).toBeInTheDocument();
    expect(screen.getByText('EN → RU')).toBeInTheDocument();
    act(() => { window.getSelection()!.removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); });
    expect(screen.queryByText('Пожалуйста, пришлите счёт завтра')).not.toBeInTheDocument();
  });

  it('stays quiet for Russian text and when the translation fails', async () => {
    const translate = vi.spyOn(api, 'translate').mockRejectedValue(new Error('offline'));
    render(<TranslateSelection />);
    select('Нужно прислать счёт');
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(translate).not.toHaveBeenCalled();
    select('Hello there my friend');
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(document.querySelector('.translate-card')).toBeNull();
  });
});
