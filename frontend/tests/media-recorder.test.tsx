import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaRecorderDialog } from '@/components/MediaRecorderDialog';
import { MessageTimeline } from '@/components/MessageTimeline';
import { makeCatalog, makeChat, makeChatActions } from './factories';

class FakeMediaRecorder {
  static supported = new Set<string>();
  static instances: FakeMediaRecorder[] = [];
  static isTypeSupported(type: string) { return FakeMediaRecorder.supported.has(type); }

  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  ondataavailable?: (event: { data: Blob }) => void;
  onstop?: () => void;
  onerror?: () => void;

  constructor(readonly stream: MediaStream, readonly options?: MediaRecorderOptions) {
    this.mimeType = options?.mimeType ?? 'video/webm';
    FakeMediaRecorder.instances.push(this);
  }

  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['frame'], { type: this.mimeType }) });
    this.onstop?.();
  }
}

const cameraStream = { getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;

describe('MediaRecorderDialog video notes', () => {
  beforeEach(() => {
    FakeMediaRecorder.supported = new Set();
    FakeMediaRecorder.instances = [];
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(cameraStream) },
    });
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:recording'), revokeObjectURL: vi.fn() });
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it('records the raw camera stream as MP4 and sends it as a video note candidate', async () => {
    FakeMediaRecorder.supported = new Set(['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/webm']);
    const createElement = vi.spyOn(document, 'createElement');
    const onSend = vi.fn().mockResolvedValue(undefined);

    render(<MediaRecorderDialog kind="video" onClose={vi.fn()} onSend={onSend} />);
    fireEvent.click(await screen.findByText('Начать запись'));

    const recorder = FakeMediaRecorder.instances[0];
    expect(recorder.options?.mimeType).toBe('video/mp4;codecs=avc1.42E01F,mp4a.40.2');
    // No canvas re-drawing, no circle baked into the frames.
    expect(recorder.stream).toBe(cameraStream);
    expect(createElement).not.toHaveBeenCalledWith('canvas');

    fireEvent.click(screen.getByText('Остановить'));
    fireEvent.click(await screen.findByText('Отправить'));

    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    const [file] = onSend.mock.calls[0] as [File];
    expect(file.type.toLowerCase()).toMatch(/^video\/mp4/);
    expect(file.name).toMatch(/^video-.*\.mp4$/);
    createElement.mockRestore();
  });

  it('refuses to record a video note in WebM, which macOS cannot convert', async () => {
    FakeMediaRecorder.supported = new Set(['video/webm;codecs=vp8,opus', 'video/webm']);

    render(<MediaRecorderDialog kind="video" onClose={vi.fn()} onSend={vi.fn()} />);
    fireEvent.click(await screen.findByText('Начать запись'));

    expect(FakeMediaRecorder.instances).toHaveLength(0);
    expect(screen.getByText(/не умеет записывать MP4/)).toBeInTheDocument();
  });

  it('keeps asVideoNote through MessageTimeline to onSendMedia', async () => {
    FakeMediaRecorder.supported = new Set(['video/mp4']);
    const onSendMedia = vi.fn().mockResolvedValue(undefined);

    render(
      <MessageTimeline
        chat={makeChat({ id: 'chat-1', title: 'Проверка' })}
        catalog={makeCatalog()}
        chatActions={makeChatActions()}
        page={{ chatID: 'chat-1', messages: [], hasOlder: false, hasNewer: false }}
        onEnsureOpen={vi.fn()}
        onPage={vi.fn()}
        onSend={vi.fn().mockResolvedValue(undefined)}
        onRetry={vi.fn().mockResolvedValue(undefined)}
        onSendMedia={onSendMedia}
        onSendAlbum={vi.fn().mockResolvedValue(undefined)}
        onReaction={vi.fn().mockResolvedValue(undefined)}
        viewportMemory={new Map<string, number>()}
      />,
    );

    fireEvent.click(screen.getByLabelText('Записать видео'));
    fireEvent.click(await screen.findByText('Начать запись'));
    fireEvent.click(screen.getByText('Остановить'));
    fireEvent.click(await screen.findByText('Отправить'));

    await waitFor(() => expect(onSendMedia).toHaveBeenCalledTimes(1));
    expect(onSendMedia.mock.calls[0][3]).toEqual(expect.objectContaining({ asVideoNote: true }));
  });
});
