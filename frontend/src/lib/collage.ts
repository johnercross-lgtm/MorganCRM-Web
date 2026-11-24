/**
 * Collage layout, kept free of the DOM so it can be tested and shared by the
 * on-screen preview and the exported file.
 *
 * A layout is a tree of splits: each split cuts its rectangle in two along one
 * axis at `ratio`, so dragging a divider always trades space between the two
 * sides and never overlaps or leaves holes — the neighbours follow by design.
 */

export const MAX_PHOTOS = 10;
export const MIN_RATIO = 0.12;

export type Rect = { x: number; y: number; w: number; h: number };

export type LayoutNode =
  | { kind: 'leaf'; slot: number }
  | { kind: 'split'; dir: 'h' | 'v'; ratio: number; a: LayoutNode; b: LayoutNode };

/** `h`: a on the left, b on the right. `v`: a on top, b below. */
export type Handle = { path: string; dir: 'h' | 'v'; bounds: Rect; line: Rect };

export type TemplateId = 'balanced' | 'rows' | 'columns' | 'grid' | 'hero-left' | 'hero-top';

export const TEMPLATES: Array<{ id: TemplateId; title: string }> = [
  { id: 'balanced', title: 'Авто' },
  { id: 'grid', title: 'Сетка' },
  { id: 'rows', title: 'Строки' },
  { id: 'columns', title: 'Колонки' },
  { id: 'hero-left', title: 'Главное слева' },
  { id: 'hero-top', title: 'Главное сверху' },
];

export const CANVAS_RATIOS = [
  { id: '1:1', title: '1:1', w: 1, h: 1 },
  { id: '4:5', title: '4:5', w: 4, h: 5 },
  { id: '3:4', title: '3:4', w: 3, h: 4 },
  { id: '9:16', title: '9:16', w: 9, h: 16 },
  { id: '16:9', title: '16:9', w: 16, h: 9 },
  { id: '3:2', title: '3:2', w: 3, h: 2 },
] as const;

const leaf = (slot: number): LayoutNode => ({ kind: 'leaf', slot });
const split = (dir: 'h' | 'v', ratio: number, a: LayoutNode, b: LayoutNode): LayoutNode => ({ kind: 'split', dir, ratio, a, b });
const flip = (dir: 'h' | 'v') => (dir === 'h' ? 'v' : 'h');

export function countLeaves(node: LayoutNode): number {
  return node.kind === 'leaf' ? 1 : countLeaves(node.a) + countLeaves(node.b);
}

/** Equal pieces along one axis. */
function chain(nodes: LayoutNode[], dir: 'h' | 'v'): LayoutNode {
  if (nodes.length === 1) return nodes[0];
  return split(dir, 1 / nodes.length, nodes[0], chain(nodes.slice(1), dir));
}

function balanced(slots: number[], dir: 'h' | 'v'): LayoutNode {
  if (slots.length === 1) return leaf(slots[0]);
  const middle = Math.ceil(slots.length / 2);
  return split(dir, middle / slots.length, balanced(slots.slice(0, middle), flip(dir)), balanced(slots.slice(middle), flip(dir)));
}

/** `count` slots into rows that differ by at most one cell. */
function gridTree(slots: number[], columns: number): LayoutNode {
  const rowCount = Math.ceil(slots.length / columns);
  const rows: LayoutNode[] = [];
  let cursor = 0;
  for (let row = 0; row < rowCount; row += 1) {
    const size = Math.floor(slots.length / rowCount) + (row < slots.length % rowCount ? 1 : 0);
    rows.push(chain(slots.slice(cursor, cursor + size).map(leaf), 'h'));
    cursor += size;
  }
  return chain(rows, 'v');
}

export function buildTemplate(id: TemplateId, count: number, aspect: number): LayoutNode {
  const slots = Array.from({ length: Math.max(1, count) }, (_, index) => index);
  if (slots.length === 1) return leaf(0);
  switch (id) {
    case 'rows': return chain(slots.map(leaf), 'v');
    case 'columns': return chain(slots.map(leaf), 'h');
    case 'grid': return gridTree(slots, Math.min(slots.length, Math.max(1, Math.round(Math.sqrt(slots.length * aspect)))));
    case 'hero-left': return split('h', 0.6, leaf(0), balanced(slots.slice(1), 'v'));
    case 'hero-top': return split('v', 0.6, leaf(0), balanced(slots.slice(1), 'h'));
    default: return balanced(slots, aspect >= 1 ? 'h' : 'v');
  }
}

/** Every cell the same size again, whatever was dragged. */
export function equalize(node: LayoutNode): LayoutNode {
  if (node.kind === 'leaf') return node;
  const a = equalize(node.a);
  const b = equalize(node.b);
  // Rows of a grid stay equal in height; other splits share by cell count.
  return { ...node, a, b, ratio: countLeaves(a) / (countLeaves(a) + countLeaves(b)) };
}

export type LayoutResult = { cells: Rect[]; handles: Handle[] };

/** Slot-indexed rectangles inside `area`, `gap` pixels between neighbours. */
export function layoutRects(node: LayoutNode, area: Rect, gap: number): LayoutResult {
  const cells: Rect[] = [];
  const handles: Handle[] = [];
  const walk = (current: LayoutNode, rect: Rect, path: string) => {
    if (current.kind === 'leaf') { cells[current.slot] = rect; return; }
    if (current.dir === 'h') {
      const first = Math.max(0, (rect.w - gap) * current.ratio);
      const a: Rect = { x: rect.x, y: rect.y, w: first, h: rect.h };
      const b: Rect = { x: rect.x + first + gap, y: rect.y, w: Math.max(0, rect.w - gap - first), h: rect.h };
      handles.push({ path, dir: 'h', bounds: rect, line: { x: rect.x + first, y: rect.y, w: gap, h: rect.h } });
      walk(current.a, a, `${path}a`);
      walk(current.b, b, `${path}b`);
    } else {
      const first = Math.max(0, (rect.h - gap) * current.ratio);
      const a: Rect = { x: rect.x, y: rect.y, w: rect.w, h: first };
      const b: Rect = { x: rect.x, y: rect.y + first + gap, w: rect.w, h: Math.max(0, rect.h - gap - first) };
      handles.push({ path, dir: 'v', bounds: rect, line: { x: rect.x, y: rect.y + first, w: rect.w, h: gap } });
      walk(current.a, a, `${path}a`);
      walk(current.b, b, `${path}b`);
    }
  };
  walk(node, area, '');
  return { cells, handles };
}

/** The split ratio that puts the divider under the pointer. */
export function ratioForPointer(handle: Handle, x: number, y: number, gap: number): number {
  const { bounds } = handle;
  const raw = handle.dir === 'h'
    ? (x - bounds.x - gap / 2) / Math.max(1, bounds.w - gap)
    : (y - bounds.y - gap / 2) / Math.max(1, bounds.h - gap);
  return Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, raw));
}

export function setRatio(node: LayoutNode, path: string, ratio: number): LayoutNode {
  if (node.kind === 'leaf') return node;
  if (path === '') return { ...node, ratio };
  return path[0] === 'a'
    ? { ...node, a: setRatio(node.a, path.slice(1), ratio) }
    : { ...node, b: setRatio(node.b, path.slice(1), ratio) };
}

export type Placement = { angle: number; scale: number; slackX: number; slackY: number };

/**
 * How a photo sits in a cell: the smallest scale at which the (rotated) photo
 * still covers the whole cell, times the zoom. The slack is how far it can
 * slide along its own axes before an edge shows — measured against the cell's
 * bounding box in the photo's frame, so any angle stays gap-free.
 */
export function cellPlacement(cellW: number, cellH: number, imageW: number, imageH: number, rotationDeg: number, zoom: number): Placement {
  const angle = (rotationDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  const boxW = cellW * c + cellH * s;
  const boxH = cellW * s + cellH * c;
  const scale = Math.max(boxW / imageW, boxH / imageH) * Math.max(1, zoom);
  return {
    angle,
    scale,
    slackX: Math.max(0, (imageW * scale - boxW) / 2),
    slackY: Math.max(0, (imageH * scale - boxH) / 2),
  };
}

/** A drag of the pointer (screen space) as a change of the cell's pan values. */
export function panFromDrag(dx: number, dy: number, placement: Placement): { dx: number; dy: number } {
  const cos = Math.cos(placement.angle);
  const sin = Math.sin(placement.angle);
  const imageX = dx * cos + dy * sin;
  const imageY = -dx * sin + dy * cos;
  return {
    dx: placement.slackX > 0 ? imageX / placement.slackX : 0,
    dy: placement.slackY > 0 ? imageY / placement.slackY : 0,
  };
}

export function canvasSize(ratioW: number, ratioH: number, longEdge: number, maxPixels = 16_000_000): { width: number; height: number } {
  const long = Math.max(ratioW, ratioH);
  let width = Math.round((ratioW / long) * longEdge);
  let height = Math.round((ratioH / long) * longEdge);
  const pixels = width * height;
  if (pixels > maxPixels) {
    const shrink = Math.sqrt(maxPixels / pixels);
    width = Math.floor(width * shrink);
    height = Math.floor(height * shrink);
  }
  return { width: Math.max(1, width), height: Math.max(1, height) };
}
