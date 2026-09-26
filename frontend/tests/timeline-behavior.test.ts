import { describe, expect, it } from 'vitest';
import { isNearBottom, offsetAfterPrepend, rememberViewport, viewportFor } from '@/lib/timeline-behavior';

describe('virtual conversation viewport', () => {
  it('follows the bottom only while the reader is already near it', () => {
    expect(isNearBottom(2400, 2210, 700)).toBe(true);
    expect(isNearBottom(2400, 1500, 700)).toBe(false);
  });

  it('preserves the visible pixel offset when older messages are prepended', () => {
    expect(offsetAfterPrepend(230, 900, 1_500)).toBe(830);
    expect(offsetAfterPrepend(30, 700, 650)).toBe(0);
  });

  it('remembers each conversation viewport independently across A → B → A switches', () => {
    const viewports = new Map<string, number>();
    rememberViewport(viewports, 'chat-A', 347.5);
    rememberViewport(viewports, 'chat-B', 1_024);
    expect(viewportFor(viewports, 'chat-A')).toBe(347.5);
    expect(viewportFor(viewports, 'chat-B')).toBe(1_024);
  });
});
