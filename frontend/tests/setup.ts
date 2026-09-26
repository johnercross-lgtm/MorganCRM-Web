import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// `globals` is off, so React Testing Library's own auto-cleanup never
// registers. Without this every test would inherit the previous one's DOM.
afterEach(cleanup);

Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
  configurable: true,
  get() { return this.classList?.contains('timeline-scroll') ? 640 : this.classList?.contains('virtual-message') ? 96 : 0; },
});
Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
  configurable: true,
  get() { return this.classList?.contains('timeline-scroll') ? 1200 : 0; },
});
Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
  configurable: true,
  get() { return this.classList?.contains('timeline-scroll') ? 640 : 0; },
});
Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
  configurable: true,
  value() {
    const height = this.classList?.contains('timeline-scroll') ? 640 : this.classList?.contains('virtual-message') ? 96 : 0;
    const width = this.classList?.contains('timeline-scroll') ? 1200 : 0;
    return { x: 0, y: 0, top: 0, right: width, bottom: height, left: 0, width, height, toJSON() { return this; } };
  },
});
