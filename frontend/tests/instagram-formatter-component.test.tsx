import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstagramFormatter } from '@/components/InstagramFormatter';

type DrawCall = { canvas: HTMLCanvasElement; args: unknown[] };
type EncodeCall = { canvas: HTMLCanvasElement; mime: string | undefined; quality: number | undefined };

const drawCalls: DrawCall[] = [];
const encodeCalls: EncodeCall[] = [];
const contextRecords: Array<{ canvas: HTMLCanvasElement; context: Record<string, unknown> }> = [];
const originalGetContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');
const originalToBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob');
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

class TestImage {
  naturalWidth = 6000;
  naturalHeight = 4000;
  decoding = 'async';
  onload: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  set src(_value: string) {
    queueMicrotask(() => this.onload?.(new Event('load')));
  }
}

describe('Instagram Formatter component export', () => {
  beforeEach(() => {
    drawCalls.length = 0;
    encodeCalls.length = 0;
    contextRecords.length = 0;
    let objectURLCount = 0;

    vi.stubGlobal('Image', TestImage);
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => `blob:formatter-test-${++objectURLCount}`),
    });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: function getContext(this: HTMLCanvasElement) {
        const context: Record<string, unknown> = {
          fillStyle: '#ffffff',
          filter: 'none',
          imageSmoothingEnabled: false,
          imageSmoothingQuality: 'low',
          fillRect: vi.fn(),
          drawImage: (...args: unknown[]) => drawCalls.push({ canvas: this, args }),
          fillText: vi.fn(),
          measureText: (text: string) => ({ width: text.length * 10 }),
          save: vi.fn(),
          restore: vi.fn(),
        };
        contextRecords.push({ canvas: this, context });
        return context;
      },
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: function toBlob(this: HTMLCanvasElement, callback: BlobCallback, mime?: string, quality?: number) {
        encodeCalls.push({ canvas: this, mime, quality });
        callback(new Blob(['encoded test image'], { type: mime || 'image/png' }));
      },
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    restoreProperty(HTMLCanvasElement.prototype, 'getContext', originalGetContext);
    restoreProperty(HTMLCanvasElement.prototype, 'toBlob', originalToBlob);
    restoreProperty(URL, 'createObjectURL', originalCreateObjectURL);
    restoreProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
  });

  it('previews a 6000 × 4000 source at reduced canvas size and exports the selected maximum frame from a fresh decode', async () => {
    const { container } = render(<InstagramFormatter />);
    const fileInput = container.querySelector('input[type="file"]');
    expect(fileInput).not.toBeNull();
    const source = new File([new Uint8Array([1, 2, 3])], 'studio-test.png', { type: 'image/png' });
    fireEvent.change(fileInput!, { target: { files: [source] } });

    await waitFor(() => expect(container.querySelector('.instagram-dimension-chip')).toHaveTextContent('6000 × 4000'));
    const preview = screen.getByLabelText('Предпросмотр подготовленного кадра') as HTMLCanvasElement;
    await waitFor(() => expect(preview.height).toBeGreaterThan(0));
    expect(Math.max(preview.width, preview.height)).toBeLessThanOrEqual(1100);

    fireEvent.change(screen.getByLabelText('Качество и разрешение'), { target: { value: 'maximum' } });
    await waitFor(() => expect(container.querySelector('.instagram-dimension-chip')).toHaveTextContent('6000 × 4000 → 3072 × 4096'));
    fireEvent.change(screen.getByLabelText('Формат файла'), { target: { value: 'jpeg' } });
    fireEvent.click(screen.getByRole('button', { name: 'Скачать фото' }));

    await waitFor(() => expect(encodeCalls).toHaveLength(1));
    expect(encodeCalls[0]).toMatchObject({ mime: 'image/jpeg', quality: 0.95 });
    expect(encodeCalls[0].canvas).toMatchObject({ width: 3072, height: 4096 });

    const exportDraw = drawCalls.find(({ canvas }) => canvas === encodeCalls[0].canvas);
    expect(exportDraw).toBeDefined();
    expect(exportDraw?.args[0]).toBeInstanceOf(TestImage);
    expect(exportDraw?.args[0]).not.toBe(preview);
    expect(container.querySelector('.instagram-message.is-success')).toHaveTextContent('Готово: studio-test-instagram.jpg');
  });

  it('composites an overlay and text as a lossless PNG export', async () => {
    const { container } = render(<InstagramFormatter />);
    const fileInputs = container.querySelectorAll('input[type="file"]');
    const base = new File([new Uint8Array([1])], 'base.png', { type: 'image/png' });
    const layer = new File([new Uint8Array([2])], 'texture.webp', { type: 'image/webp' });
    fireEvent.change(fileInputs[0], { target: { files: [base] } });

    await waitFor(() => expect(screen.getByLabelText('Предпросмотр подготовленного кадра')).toHaveAttribute('width'));
    fireEvent.change(fileInputs[1], { target: { files: [layer] } });
    fireEvent.change(screen.getByLabelText('Способ наложения'), { target: { value: 'overlay' } });
    fireEvent.change(screen.getByLabelText('Текст на изображении'), { target: { value: 'Новый слой' } });

    const pngButton = await screen.findByRole('button', { name: 'Скачать PNG с оверлеем' });
    expect(screen.getByLabelText('Формат файла')).toBeDisabled();
    fireEvent.click(pngButton);

    await waitFor(() => expect(encodeCalls).toHaveLength(1));
    expect(encodeCalls[0]).toMatchObject({ mime: 'image/png' });

    const exportDraws = drawCalls.filter(({ canvas }) => canvas === encodeCalls[0].canvas);
    expect(exportDraws).toHaveLength(2);
    const exportContext = contextRecords.find(({ canvas }) => canvas === encodeCalls[0].canvas)?.context;
    expect(exportContext?.globalCompositeOperation).toBe('overlay');
    expect(exportContext?.fillText).toHaveBeenCalled();
  });
});

function restoreProperty(target: object, property: string, descriptor?: PropertyDescriptor) {
  if (descriptor) Object.defineProperty(target, property, descriptor);
  else Reflect.deleteProperty(target, property);
}
