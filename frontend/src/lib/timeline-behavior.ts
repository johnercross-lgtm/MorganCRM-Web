export const BOTTOM_STICK_THRESHOLD = 120;

export function isNearBottom(scrollHeight: number, scrollTop: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight <= BOTTOM_STICK_THRESHOLD;
}

export function offsetAfterPrepend(previousScrollTop: number, previousScrollHeight: number, nextScrollHeight: number): number {
  return Math.max(0, previousScrollTop + nextScrollHeight - previousScrollHeight);
}

export function rememberViewport(viewports: Map<string, number>, chatID: string, scrollTop: number): void {
  viewports.set(chatID, Math.max(0, scrollTop));
}

export function viewportFor(viewports: Map<string, number>, chatID: string): number | undefined {
  return viewports.get(chatID);
}
