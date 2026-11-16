/**
 * Swipe navigation for the phone layout.
 *
 * The gesture owns the screen while a finger is down: the screen follows the
 * finger 1:1 through `transform`, painted once per animation frame, with no
 * React render in between. On release, a spring takes over *from the current
 * position and the current velocity* — nothing restarts, nothing jumps — and
 * a touch that lands while the spring is still running catches the screen where
 * it is and carries on dragging.
 *
 *   pop  – chat / client card: the screen slides away over the one beneath,
 *          which drifts in from the side (parallax) and brightens.
 *   tab  – a bottom-bar page: it travels with the finger; the next one springs
 *          in from the opposite side once the state has changed.
 *
 * Every tunable lives in SWIPE.
 */

export const SWIPE = {
  /** Finger travel before the gesture decides which axis it belongs to. */
  axisLockPx: 10,
  /** |dx| must beat |dy| by this factor to be a horizontal swipe. */
  axisRatio: 1.25,
  /** Share of the width that completes a transition on distance alone. */
  distanceRatio: 0.22,
  /** Release speed (px/s) that completes a transition from a short drag. */
  flickVelocity: 380,
  /** Shortest drag a flick may complete. */
  flickMinPx: 14,
  /** Release speed (px/s) against the drag that cancels it, however far. */
  reverseVelocity: 320,
  /** Only the last stretch of movement counts toward release speed. */
  velocityWindowMs: 90,
  /** How far the underlying screen starts to the side, as a share of the width. */
  parallax: 0.3,
  /** Brightness the underlying screen starts with (1 = none). */
  underBrightness: 0.92,
  /** Share of the width the screen may be pulled when nothing is behind it. */
  rubberRatio: 0.28,
  /** Tabs: how far the old page leaves, and the new one enters from, as a share of the width. */
  tabExitRatio: 0.35,
  tabEnterRatio: 0.28,
  /** Spring (unit mass). ~critically damped: settles in about 300 ms without overshoot. */
  spring: { stiffness: 900, damping: 60 },
  /** The spring is at rest inside these. */
  restDistancePx: 0.4,
  restVelocityPxPerS: 8,
} as const;

export type SwipeKind = 'pop' | 'tab';

/** What the workspace tells the gesture about the screen it is on right now. */
export type SwipeIntent = {
  kind: SwipeKind;
  /** The client card is open over the chat. */
  cardOpen: boolean;
  /** Is there somewhere to go in that direction? (+1 = right, −1 = left) */
  canGo: (direction: 1 | -1) => boolean;
  /** Does it. */
  go: (direction: 1 | -1) => void;
};

/* ───────────────────────── pure helpers (unit-tested) ───────────────────────── */

/** Past an edge the screen gives way less and less, never beyond rubberRatio·width. */
export function rubberBand(offset: number, width: number): number {
  const limit = width * SWIPE.rubberRatio;
  const distance = Math.abs(offset);
  return Math.sign(offset) * limit * (1 - 1 / (distance / (width * 0.5) + 1));
}

/**
 * Whether a released drag completes the transition. Distance and speed are
 * judged separately: a long slow drag completes, a short fast flick completes,
 * and a drag that ends moving back the way it came does not.
 */
export function shouldComplete(offset: number, velocity: number, width: number): boolean {
  const direction = Math.sign(offset);
  if (direction === 0) return false;
  const along = velocity * direction;
  if (along < -SWIPE.reverseVelocity) return false;
  if (Math.abs(offset) >= width * SWIPE.distanceRatio) return true;
  return along >= SWIPE.flickVelocity && Math.abs(offset) >= SWIPE.flickMinPx;
}

/** Release speed from the recent samples, in px/s. */
export function releaseVelocity(samples: { x: number; t: number }[], now: number): number {
  const recent = samples.filter((sample) => now - sample.t <= SWIPE.velocityWindowMs);
  const first = recent[0];
  const last = recent[recent.length - 1];
  if (!first || !last || last.t - first.t < 8) return 0;
  return ((last.x - first.x) / (last.t - first.t)) * 1000;
}

/** One semi-implicit Euler step of the spring. */
export function springStep(position: number, velocity: number, target: number, dt: number): [number, number] {
  const acceleration = -SWIPE.spring.stiffness * (position - target) - SWIPE.spring.damping * velocity;
  const nextVelocity = velocity + acceleration * dt;
  return [position + nextVelocity * dt, nextVelocity];
}

export function springAtRest(position: number, velocity: number, target: number): boolean {
  return Math.abs(position - target) < SWIPE.restDistancePx && Math.abs(velocity) < SWIPE.restVelocityPxPerS;
}

/* ───────────────────────────── DOM controller ───────────────────────────── */

type Layers = { node: HTMLElement; under: HTMLElement | null; kind: SwipeKind; width: number };

const BLOCKERS = '.cc-overlay, .media-preview-backdrop, .note-sheet-backdrop, .arrange-backdrop, .quick-chat-backdrop, .workspace-overlay, .floating-panel, .text-expander-backdrop';

export function isPhone(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches;
}

/** Something that scrolls sideways under the finger keeps the gesture; so does text being edited. */
function ownsHorizontalGesture(target: EventTarget | null): boolean {
  for (let node = target as HTMLElement | null; node && node !== document.body; node = node.parentElement) {
    if (node.matches?.('input, textarea, select, [contenteditable="true"], .no-swipe, audio, video')) return true;
    const style = window.getComputedStyle(node);
    if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && node.scrollWidth > node.clientWidth + 2) return true;
  }
  return false;
}

export function attachSwipeNavigation(shell: HTMLElement, getIntent: () => SwipeIntent | undefined): () => void {
  let layers: Layers | undefined;
  /** Where the dragged screen is, in px from its resting place. */
  let offset = 0;
  let pendingPaint: number | undefined;
  let frame = 0;
  let settling = false;
  /** Between a transition's state change and the next screen being ready. */
  let handoff = false;

  type Touch1 = {
    id: number; x: number; y: number; lockX: number;
    axis: 'h' | 'v' | undefined; grabbed: boolean;
    startOffset: number; samples: { x: number; t: number }[];
    intent: SwipeIntent | undefined;
  };
  let touch: Touch1 | undefined;
  let frameOffset = 0;

  const visibleScreen = (): HTMLElement | null =>
    [...shell.querySelectorAll<HTMLElement>(':scope > .main-pane, :scope > .workspace-sidebar')]
      .find((node) => getComputedStyle(node).display !== 'none') ?? null;

  const clear = (node: HTMLElement | null, ...props: string[]) => {
    if (node) for (const prop of props) node.style.removeProperty(prop);
  };

  const paint = (value: number, canGo: boolean) => {
    if (!layers) return;
    const { node, under, kind, width } = layers;
    offset = value;
    const shown = canGo ? value : rubberBand(value, width);
    if (kind === 'pop') {
      const travel = Math.max(0, shown);
      node.style.transform = `translate3d(${travel}px,0,0)`;
      if (under) {
        const progress = Math.min(1, travel / width);
        under.style.transform = `translate3d(${(-SWIPE.parallax + SWIPE.parallax * progress) * width}px,0,0)`;
        under.style.filter = `brightness(${SWIPE.underBrightness + (1 - SWIPE.underBrightness) * progress})`;
      }
    } else {
      node.style.transform = `translate3d(${shown}px,0,0)`;
      node.style.opacity = String(Math.max(0, 1 - Math.abs(shown) / (width * 0.55)));
    }
  };

  const prepare = (intent: SwipeIntent): Layers | undefined => {
    const width = shell.clientWidth || window.innerWidth;
    let node: HTMLElement | null;
    let under: HTMLElement | null = null;
    if (intent.kind === 'pop') {
      if (intent.cardOpen) {
        node = shell.querySelector<HTMLElement>('.mobile-card-sheet');
      } else {
        node = shell.querySelector<HTMLElement>(':scope > .main-pane');
        under = shell.querySelector<HTMLElement>(':scope > .workspace-sidebar');
      }
    } else {
      node = visibleScreen();
    }
    if (!node) return undefined;
    node.style.willChange = 'transform, opacity';
    node.style.transition = 'none';
    if (intent.kind === 'pop') {
      node.style.boxShadow = '-10px 0 30px rgba(0, 0, 0, .16)';
      node.style.zIndex = '5';
    }
    if (under) {
      // Hidden behind the chat by CSS; show it so the drag can reveal it.
      under.style.setProperty('display', 'grid', 'important');
      under.style.willChange = 'transform, filter';
      under.style.transition = 'none';
    }
    return { node, under, kind: intent.kind, width };
  };

  const release = () => {
    if (!layers) return;
    const { node, under } = layers;
    clear(node, 'transition', 'transform', 'opacity', 'will-change', 'box-shadow', 'z-index');
    clear(under, 'transition', 'transform', 'filter', 'will-change', 'display', 'z-index');
    layers = undefined;
    offset = 0;
    settling = false;
  };

  const cancelFrame = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    settling = false;
  };

  /** Runs the spring from where the screen is, at the speed it is moving. */
  const spring = (target: number, velocity: number, canGo: boolean, done: () => void) => {
    cancelFrame();
    settling = true;
    let position = offset;
    let speed = velocity;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.034, (now - last) / 1000);
      last = now;
      const steps = Math.max(1, Math.ceil(dt / 0.004));
      for (let i = 0; i < steps; i += 1) [position, speed] = springStep(position, speed, target, dt / steps);
      if (springAtRest(position, speed, target)) {
        paint(target, canGo);
        frame = 0;
        settling = false;
        done();
        return;
      }
      paint(position, canGo);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  };

  /** Two frames: lets React commit the state change before styles are cleared. */
  const afterRender = (run: () => void) => requestAnimationFrame(() => requestAnimationFrame(run));

  const finish = (intent: SwipeIntent, velocity: number) => {
    if (!layers) return;
    const width = layers.width;
    const direction: 1 | -1 = offset >= 0 ? 1 : -1;
    const allowed = intent.canGo(direction);
    const complete = allowed && shouldComplete(offset, velocity, width);

    if (!complete) {
      spring(0, velocity, allowed, release);
      return;
    }
    if (layers.kind === 'pop') {
      spring(width, velocity, true, () => {
        handoff = true;
        intent.go(direction);
        afterRender(() => { release(); handoff = false; });
      });
      return;
    }
    // Tabs: the old page leaves with the swipe; the new one springs in from the other side.
    spring(direction * width * SWIPE.tabExitRatio, velocity, true, () => {
      handoff = true;
      release();
      intent.go(direction);
      afterRender(() => {
        const next = visibleScreen();
        handoff = false;
        if (!next) return;
        layers = { node: next, under: null, kind: 'tab', width };
        next.style.willChange = 'transform, opacity';
        next.style.transition = 'none';
        paint(-direction * width * SWIPE.tabEnterRatio, true);
        spring(0, 0, true, release);
      });
    });
  };

  /* ── touch handling ── */

  const onStart = (event: TouchEvent) => {
    if (!isPhone() || event.touches.length !== 1 || handoff) { touch = undefined; return; }
    const point = event.touches[0]!;
    const grabbed = Boolean(layers && settling);
    if (grabbed) cancelFrame(); // caught mid-flight: keep dragging from where it is
    touch = {
      id: point.identifier, x: point.clientX, y: point.clientY, lockX: 0,
      axis: grabbed ? 'h' : undefined, grabbed,
      startOffset: grabbed ? offset : 0,
      samples: [{ x: point.clientX, t: performance.now() }],
      intent: grabbed ? getIntent() : undefined,
    };
    if (!grabbed && (ownsHorizontalGesture(event.target) || document.querySelector(BLOCKERS))) touch.axis = 'v';
  };

  const flush = () => {
    pendingPaint = undefined;
    const active = touch;
    if (!active || !active.intent || !layers) return;
    const value = frameOffset;
    paint(value, active.intent.canGo(value >= 0 ? 1 : -1));
  };

  const onMove = (event: TouchEvent) => {
    const active = touch;
    if (!active) return;
    const point = [...event.touches].find((item) => item.identifier === active.id);
    if (!point) return;
    const dx = point.clientX - active.x;
    const dy = point.clientY - active.y;

    if (!active.axis) {
      if (Math.hypot(dx, dy) < SWIPE.axisLockPx) return;
      if (Math.abs(dx) > Math.abs(dy) * SWIPE.axisRatio) {
        const intent = getIntent();
        if (!intent) { active.axis = 'v'; return; }
        const prepared = prepare(intent);
        if (!prepared) { active.axis = 'v'; return; }
        layers = prepared;
        active.intent = intent;
        active.axis = 'h';
        active.lockX = dx; // translation counts from here, so the screen does not jump
      } else {
        active.axis = 'v'; // a scroll; it stays one
        return;
      }
    }
    if (active.axis !== 'h' || !active.intent || !layers) return;

    // The page must not also scroll or trigger Safari's own gestures.
    if (event.cancelable) event.preventDefault();
    const now = performance.now();
    active.samples.push({ x: point.clientX, t: now });
    if (active.samples.length > 8) active.samples.shift();
    frameOffset = active.startOffset + (dx - active.lockX);
    if (pendingPaint === undefined) pendingPaint = requestAnimationFrame(flush);
  };

  const onEnd = (event: TouchEvent) => {
    const active = touch;
    touch = undefined;
    if (pendingPaint !== undefined) { cancelAnimationFrame(pendingPaint); pendingPaint = undefined; flush(); }
    if (!active || active.axis !== 'h' || !active.intent || !layers) return;
    if ([...event.touches].some((item) => item.identifier === active.id)) return;
    finish(active.intent, releaseVelocity(active.samples, performance.now()));
  };

  const onCancel = () => {
    const active = touch;
    touch = undefined;
    if (pendingPaint !== undefined) { cancelAnimationFrame(pendingPaint); pendingPaint = undefined; }
    if (active?.axis === 'h' && active.intent && layers) finish(active.intent, 0);
  };

  shell.addEventListener('touchstart', onStart, { passive: true });
  // Not passive: a horizontal swipe has to be able to claim the gesture.
  shell.addEventListener('touchmove', onMove, { passive: false });
  shell.addEventListener('touchend', onEnd, { passive: true });
  shell.addEventListener('touchcancel', onCancel, { passive: true });
  return () => {
    shell.removeEventListener('touchstart', onStart);
    shell.removeEventListener('touchmove', onMove);
    shell.removeEventListener('touchend', onEnd);
    shell.removeEventListener('touchcancel', onCancel);
    cancelFrame();
    if (pendingPaint !== undefined) cancelAnimationFrame(pendingPaint);
    release();
  };
}
