import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CatalogPicker, matches } from '@/components/CatalogPicker';

const items = [
  { id: 'a', title: 'Интеграторы', color: 'green', path: 'Интеграторы' },
  { id: 'b', title: 'Клиенты', color: 'blue', path: 'Продажи / Клиенты' },
];

function setup(extra: Partial<React.ComponentProps<typeof CatalogPicker>> = {}) {
  const props = { onToggle: vi.fn(), onCreate: vi.fn().mockResolvedValue(undefined), onClose: vi.fn() };
  render(<CatalogPicker heading="Папки" items={items} selected={['a']} mode="multi" kind="folder" createNoun="папку" {...props} {...extra} />);
  return props;
}

describe('CatalogPicker', () => {
  it('narrows by path and ignores a leading #', () => {
    expect(matches(items[1]!, 'продажи')).toBe(true);
    expect(matches(items[0]!, '#инт')).toBe(true);
    expect(matches(items[0]!, 'zzz')).toBe(false);
  });

  it('ticks with Enter after arrowing, and stays open in multi mode', () => {
    const { onToggle, onClose } = setup();
    const box = screen.getByLabelText('Папки: поиск');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onToggle).toHaveBeenCalledWith('b');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers to create a name that does not exist and creates it on Enter', () => {
    const { onCreate } = setup();
    const box = screen.getByLabelText('Папки: поиск');
    fireEvent.change(box, { target: { value: 'Партнёры' } });
    expect(screen.getByText('Создать папку «Партнёры»')).toBeInTheDocument();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onCreate).toHaveBeenCalledWith('Партнёры');
  });

  it('single mode closes after a choice and does not offer creating an exact match', () => {
    const { onToggle, onClose } = setup({ mode: 'single' });
    fireEvent.change(screen.getByLabelText('Папки: поиск'), { target: { value: 'клиенты' } });
    expect(screen.queryByText(/Создать/)).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /Продажи \/ Клиенты/ }));
    expect(onToggle).toHaveBeenCalledWith('b');
    expect(onClose).toHaveBeenCalled();
  });
});
