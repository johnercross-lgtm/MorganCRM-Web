import { describe, expect, it } from 'vitest';
import { SWIPE, releaseVelocity, rubberBand, shouldComplete, springAtRest, springStep } from '@/lib/swipe-nav';

const W = 390;

describe('swipe decisions', () => {
  it('a long slow drag completes, a short slow one does not', () => {
    expect(shouldComplete(W * 0.3, 20, W)).toBe(true);
    expect(shouldComplete(W * 0.1, 20, W)).toBe(false);
  });

  it('a short fast flick completes on speed alone', () => {
    expect(shouldComplete(40, SWIPE.flickVelocity + 100, W)).toBe(true);
    expect(shouldComplete(8, SWIPE.flickVelocity + 100, W)).toBe(false); // too short to count
  });

  it('a drag released moving back the way it came is cancelled, however far', () => {
    expect(shouldComplete(W * 0.6, -(SWIPE.reverseVelocity + 50), W)).toBe(false);
  });

  it('works the same to the left', () => {
    expect(shouldComplete(-W * 0.3, 0, W)).toBe(true);
    expect(shouldComplete(-40, -(SWIPE.flickVelocity + 100), W)).toBe(true);
    expect(shouldComplete(-W * 0.6, SWIPE.reverseVelocity + 50, W)).toBe(false);
  });
});

describe('release velocity', () => {
  it('measures the last stretch only', () => {
    const samples = [
      { x: 0, t: 0 }, { x: 100, t: 20 }, // fast, but long before the release
      { x: 100, t: 300 }, { x: 110, t: 340 }, { x: 130, t: 380 },
    ];
    // last 90 ms: 100 -> 130 over 80 ms
    expect(releaseVelocity(samples, 390)).toBeCloseTo(((130 - 100) / (380 - 300)) * 1000, 0);
  });

  it('a finger that stopped has no velocity', () => {
    expect(releaseVelocity([{ x: 0, t: 0 }, { x: 80, t: 30 }], 600)).toBe(0);
  });
});

describe('rubber band', () => {
  it('follows at first, resists later, and never passes its limit', () => {
    expect(rubberBand(10, W)).toBeGreaterThan(0);
    expect(rubberBand(10, W)).toBeLessThan(10);
    expect(rubberBand(2000, W)).toBeLessThan(W * SWIPE.rubberRatio);
    expect(rubberBand(-300, W)).toBeLessThan(0);
  });
});

describe('spring', () => {
  const settle = (start: number, velocity: number, target: number) => {
    let [x, v] = [start, velocity];
    let t = 0;
    let overshoot = 0;
    const dt = 1 / 240;
    while (!springAtRest(x, v, target) && t < 3) {
      [x, v] = springStep(x, v, target, dt);
      overshoot = Math.max(overshoot, target >= start ? x - target : target - x);
      t += dt;
    }
    return { t, overshoot };
  };

  it('settles inside the target window of 220–350 ms', () => {
    const { t } = settle(120, 0, 390);
    expect(t).toBeGreaterThan(0.2);
    expect(t).toBeLessThan(0.35);
  });

  it('carries the release velocity: a faster flick arrives sooner', () => {
    expect(settle(120, 2500, 390).t).toBeLessThan(settle(120, 0, 390).t);
  });

  it('does not overshoot visibly', () => {
    expect(settle(200, 1500, 390).overshoot).toBeLessThan(6);
    expect(settle(300, -800, 0).overshoot).toBeLessThan(6);
  });
});
