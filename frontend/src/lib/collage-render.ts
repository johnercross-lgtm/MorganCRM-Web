import { cellPlacement, layoutRects, type LayoutNode, type LayoutResult, type Rect } from './collage';

export type CellState = {
  photoId: string;
  /** Degrees, any value: quarter turns from the buttons plus a fine angle. */
  rotation: number;
  flip: boolean;
  zoom: number;
  /** -1…1 of the room the photo has to slide (see `cellPlacement`). */
  panX: number;
  panY: number;
};

export type BackgroundState = {
  mode: 'color' | 'gradient' | 'blur' | 'transparent';
  color: string;
  color2: string;
  /** Gradient direction in degrees, 0 = left to right. */
  angle: number;
  /** 0…100. */
  blur: number;
  /** 0…80: how much black goes over a blurred photo. */
  dim: number;
  blurPhotoId?: string;
};

export type CollageStyle = {
  /** Percent of the shorter canvas side. */
  gap: number;
  padding: number;
  cellRadius: number;
  canvasRadius: number;
  background: BackgroundState;
};

export type CollageScene = {
  tree: LayoutNode;
  cells: CellState[];
  style: CollageStyle;
};

export type DrawableImage = { source: CanvasImageSource; width: number; height: number };

export function sceneLayout(scene: CollageScene, width: number, height: number): LayoutResult & { gap: number; radius: number } {
  const side = Math.min(width, height);
  const pad = (scene.style.padding / 100) * side;
  const gap = (scene.style.gap / 100) * side;
  const area: Rect = { x: pad, y: pad, w: Math.max(1, width - pad * 2), h: Math.max(1, height - pad * 2) };
  return { ...layoutRects(scene.tree, area, gap), gap, radius: (scene.style.cellRadius / 100) * side };
}

export function roundedRect(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  context.beginPath();
  if (r === 0) { context.rect(x, y, w, h); return; }
  context.moveTo(x + r, y);
  context.arcTo(x + w, y, x + w, y + h, r);
  context.arcTo(x + w, y + h, x, y + h, r);
  context.arcTo(x, y + h, x, y, r);
  context.arcTo(x, y, x + w, y, r);
  context.closePath();
}

/**
 * Blur without `ctx.filter`, which Safari does not have: shrink hard, then
 * stretch back with smoothing. Done in two steps so it reads as a blur and
 * not as big pixels.
 */
function drawBlurred(context: CanvasRenderingContext2D, image: DrawableImage, width: number, height: number, amount: number, dim: number) {
  const factor = 1 + (Math.max(0, Math.min(100, amount)) / 100) * 48;
  const smallW = Math.max(6, Math.round(width / factor));
  const smallH = Math.max(6, Math.round(height / factor));
  const cover = Math.max(smallW / image.width, smallH / image.height) * 1.12;
  const make = (w: number, h: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const inner = canvas.getContext('2d')!;
    inner.imageSmoothingQuality = 'high';
    return { canvas, inner };
  };
  const first = make(smallW, smallH);
  first.inner.drawImage(image.source, (smallW - image.width * cover) / 2, (smallH - image.height * cover) / 2, image.width * cover, image.height * cover);
  const second = make(Math.max(4, Math.round(smallW / 2)), Math.max(4, Math.round(smallH / 2)));
  second.inner.drawImage(first.canvas, 0, 0, second.canvas.width, second.canvas.height);
  const back = make(smallW, smallH);
  back.inner.drawImage(second.canvas, 0, 0, smallW, smallH);
  context.imageSmoothingQuality = 'high';
  context.drawImage(back.canvas, 0, 0, width, height);
  if (dim > 0) {
    context.fillStyle = `rgba(0,0,0,${Math.min(0.8, dim / 100)})`;
    context.fillRect(0, 0, width, height);
  }
}

function drawBackground(context: CanvasRenderingContext2D, scene: CollageScene, images: Map<string, DrawableImage>, width: number, height: number, opaque: boolean) {
  const { background } = scene.style;
  if (background.mode === 'transparent') {
    if (opaque) { context.fillStyle = '#ffffff'; context.fillRect(0, 0, width, height); }
    return;
  }
  if (background.mode === 'gradient') {
    const angle = (background.angle * Math.PI) / 180;
    const half = (Math.abs(Math.cos(angle)) * width + Math.abs(Math.sin(angle)) * height) / 2;
    const dx = Math.cos(angle) * half;
    const dy = Math.sin(angle) * half;
    const gradient = context.createLinearGradient(width / 2 - dx, height / 2 - dy, width / 2 + dx, height / 2 + dy);
    gradient.addColorStop(0, background.color);
    gradient.addColorStop(1, background.color2);
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    return;
  }
  if (background.mode === 'blur') {
    const sourceID = background.blurPhotoId ?? scene.cells[0]?.photoId;
    const image = sourceID ? images.get(sourceID) : undefined;
    context.fillStyle = background.color;
    context.fillRect(0, 0, width, height);
    if (image) drawBlurred(context, image, width, height, background.blur, background.dim);
    return;
  }
  context.fillStyle = background.color;
  context.fillRect(0, 0, width, height);
}

/** The photo of one cell, placed exactly as the editor shows it. */
function drawCell(context: CanvasRenderingContext2D, state: CellState, image: DrawableImage, rect: Rect, radius: number) {
  context.save();
  roundedRect(context, rect.x, rect.y, rect.w, rect.h, radius);
  context.clip();
  const placement = cellPlacement(rect.w, rect.h, image.width, image.height, state.rotation, state.zoom);
  context.translate(rect.x + rect.w / 2, rect.y + rect.h / 2);
  context.rotate(placement.angle);
  context.translate(state.panX * placement.slackX, state.panY * placement.slackY);
  context.scale(state.flip ? -placement.scale : placement.scale, placement.scale);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image.source, -image.width / 2, -image.height / 2, image.width, image.height);
  context.restore();
}

/**
 * One drawing routine for the preview and the file, so what is on screen is
 * what is saved. `opaque` is for formats with no transparency (JPEG).
 */
export function renderCollage(
  context: CanvasRenderingContext2D,
  scene: CollageScene,
  images: Map<string, DrawableImage>,
  width: number,
  height: number,
  opaque = false,
) {
  context.save();
  context.clearRect(0, 0, width, height);
  if (opaque) { context.fillStyle = '#ffffff'; context.fillRect(0, 0, width, height); }
  const outer = (scene.style.canvasRadius / 100) * Math.min(width, height);
  if (outer > 0) { roundedRect(context, 0, 0, width, height, outer); context.clip(); }
  drawBackground(context, scene, images, width, height, opaque && outer === 0);
  const layout = sceneLayout(scene, width, height);
  scene.cells.forEach((state, slot) => {
    const image = images.get(state.photoId);
    const rect = layout.cells[slot];
    if (image && rect && rect.w > 0 && rect.h > 0) drawCell(context, state, image, rect, layout.radius);
  });
  context.restore();
}
