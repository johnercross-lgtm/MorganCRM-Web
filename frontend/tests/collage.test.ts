import { describe, expect, it } from 'vitest';
import {
  TEMPLATES, buildTemplate, canvasSize, cellPlacement, countLeaves, equalize, layoutRects, panFromDrag, ratioForPointer, setRatio,
  type LayoutNode,
} from '@/lib/collage';

const AREA = { x: 10, y: 20, w: 1000, h: 800 };

describe('collage layout', () => {
  it('tiles the area for every template and every count up to ten', () => {
    for (const template of TEMPLATES) {
      for (let count = 1; count <= 10; count += 1) {
        const tree = buildTemplate(template.id, count, 1.25);
        expect(countLeaves(tree)).toBe(count);
        const { cells } = layoutRects(tree, AREA, 0);
        expect(cells).toHaveLength(count);
        const total = cells.reduce((sum, rect) => sum + rect.w * rect.h, 0);
        expect(total).toBeCloseTo(AREA.w * AREA.h, 3);
        for (const rect of cells) {
          expect(rect.x).toBeGreaterThanOrEqual(AREA.x - 1e-9);
          expect(rect.y).toBeGreaterThanOrEqual(AREA.y - 1e-9);
          expect(rect.x + rect.w).toBeLessThanOrEqual(AREA.x + AREA.w + 1e-9);
          expect(rect.y + rect.h).toBeLessThanOrEqual(AREA.y + AREA.h + 1e-9);
        }
      }
    }
  });

  it('never overlaps cells, with or without a gap', () => {
    for (const gap of [0, 12]) {
      const { cells } = layoutRects(buildTemplate('grid', 7, 1), AREA, gap);
      for (let i = 0; i < cells.length; i += 1) {
        for (let j = i + 1; j < cells.length; j += 1) {
          const a = cells[i]; const b = cells[j];
          const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
          const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          expect(overlapX > 1e-6 && overlapY > 1e-6).toBe(false);
        }
      }
    }
  });

  it('dragging one divider trades space between its two sides only', () => {
    const tree = buildTemplate('columns', 3, 1);
    const before = layoutRects(tree, AREA, 0);
    const handle = before.handles.find((entry) => entry.path === '')!;
    const ratio = ratioForPointer(handle, AREA.x + 600, AREA.y + 100, 0);
    const after = layoutRects(setRatio(tree, '', ratio), AREA, 0);
    expect(after.cells[0].w).toBeCloseTo(600, 3);
    // The two cells on the other side still split what is left equally.
    expect(after.cells[1].w + after.cells[2].w).toBeCloseTo(400, 3);
    expect(after.cells[1].w).toBeCloseTo(after.cells[2].w, 3);
  });

  it('keeps every cell a usable size however far a divider is pushed', () => {
    const tree = buildTemplate('rows', 2, 1);
    const handle = layoutRects(tree, AREA, 0).handles[0];
    const low = ratioForPointer(handle, 0, -5000, 0);
    const high = ratioForPointer(handle, 0, 9000, 0);
    expect(low).toBeGreaterThan(0.1);
    expect(high).toBeLessThan(0.9);
  });

  it('equalize gives equal cells back after dragging', () => {
    const tree = buildTemplate('columns', 4, 1);
    const dragged: LayoutNode = setRatio(tree, '', 0.7);
    const cells = layoutRects(equalize(dragged), AREA, 0).cells;
    cells.forEach((rect) => expect(rect.w).toBeCloseTo(250, 3));
  });

  it('subtracts the gap from the space that is shared', () => {
    const { cells } = layoutRects(buildTemplate('columns', 2, 1), AREA, 20);
    expect(cells[0].w + cells[1].w).toBeCloseTo(980, 3);
    expect(cells[1].x - (cells[0].x + cells[0].w)).toBeCloseTo(20, 3);
  });
});

describe('cell placement', () => {
  it('covers the whole cell at any angle', () => {
    const cell = { w: 300, h: 200 };
    const image = { w: 1600, h: 900 };
    for (const rotation of [0, 90, 180, 270, 17, -33, 45]) {
      for (const zoom of [1, 1.7]) {
        const placement = cellPlacement(cell.w, cell.h, image.w, image.h, rotation, zoom);
        for (const pan of [[-1, -1], [1, 1], [0, 0], [-1, 1]]) {
          const tx = pan[0] * placement.slackX;
          const ty = pan[1] * placement.slackY;
          for (const [cx, cy] of [[-150, -100], [150, -100], [150, 100], [-150, 100]]) {
            // Cell corner in the photo's frame, relative to the photo centre.
            const cos = Math.cos(-placement.angle); const sin = Math.sin(-placement.angle);
            const px = (cx * cos - cy * sin - tx) / placement.scale;
            const py = (cx * sin + cy * cos - ty) / placement.scale;
            expect(Math.abs(px)).toBeLessThanOrEqual(image.w / 2 + 1e-6);
            expect(Math.abs(py)).toBeLessThanOrEqual(image.h / 2 + 1e-6);
          }
        }
      }
    }
  });

  it('has no room to pan until zoomed in on a matching ratio', () => {
    const exact = cellPlacement(400, 300, 800, 600, 0, 1);
    expect(exact.slackX).toBeCloseTo(0, 6);
    expect(exact.slackY).toBeCloseTo(0, 6);
    const zoomed = cellPlacement(400, 300, 800, 600, 0, 2);
    expect(zoomed.slackX).toBeCloseTo(200, 6);
  });

  it('turns a drag into a pan along the photo, not the screen', () => {
    const placement = cellPlacement(300, 300, 900, 600, 90, 1.5);
    const pan = panFromDrag(30, 0, placement);
    // A quarter turn: a sideways drag moves the photo along its own height axis.
    expect(Math.abs(pan.dx)).toBeLessThan(1e-9);
    expect(Math.abs(pan.dy)).toBeGreaterThan(0);
  });
});

describe('canvas size', () => {
  it('sets the long edge and keeps the ratio', () => {
    expect(canvasSize(4, 5, 2000)).toEqual({ width: 1600, height: 2000 });
    expect(canvasSize(16, 9, 1920)).toEqual({ width: 1920, height: 1080 });
  });
  it('shrinks a canvas that would exceed what a phone can allocate', () => {
    const size = canvasSize(1, 1, 6000, 16_000_000);
    expect(size.width * size.height).toBeLessThanOrEqual(16_000_000);
  });
});
