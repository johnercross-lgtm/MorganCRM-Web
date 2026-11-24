'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  Download, FlipHorizontal2, ImagePlus, LoaderCircle, Move, Crop, Plus, RotateCcw, RotateCw, Scaling, X,
} from 'lucide-react';
import {
  CANVAS_RATIOS, MAX_PHOTOS, TEMPLATES, buildTemplate, canvasSize, cellPlacement, equalize, layoutRects, panFromDrag,
  ratioForPointer, setRatio, type LayoutNode, type TemplateId,
} from '@/lib/collage';
import {
  renderCollage, sceneLayout, type BackgroundState, type CellState, type CollageScene, type CollageStyle, type DrawableImage,
} from '@/lib/collage-render';

type Photo = { id: string; name: string; url: string; image: HTMLImageElement; preview: DrawableImage; width: number; height: number };
type Format = 'png' | 'jpeg' | 'webp';

const PREVIEW_EDGE = 1500;
const SIZES = [1080, 1620, 2160, 3240, 4096];
const FORMATS: Array<{ id: Format; title: string; mime: string; ext: string; note: string }> = [
  { id: 'png', title: 'PNG', mime: 'image/png', ext: 'png', note: 'Без потерь, есть прозрачность' },
  { id: 'jpeg', title: 'JPEG', mime: 'image/jpeg', ext: 'jpg', note: 'Меньше файл, без прозрачности' },
  { id: 'webp', title: 'WebP', mime: 'image/webp', ext: 'webp', note: 'Компактно, есть прозрачность' },
];
const DEFAULT_STYLE: CollageStyle = {
  gap: 1.5, padding: 1.5, cellRadius: 0, canvasRadius: 0,
  background: { mode: 'color', color: '#ffffff', color2: '#e8d9ff', angle: 45, blur: 60, dim: 15 },
};

let counter = 0;
const nextID = () => `p${Date.now().toString(36)}${(counter += 1)}`;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

async function loadPhoto(file: File): Promise<Photo> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    // The editor drags and redraws constantly; a smaller copy keeps it smooth
    // while the file is rendered from the full-size image.
    const shrink = Math.min(1, PREVIEW_EDGE / Math.max(width, height));
    let preview: DrawableImage = { source: image, width, height };
    if (shrink < 1) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * shrink);
      canvas.height = Math.round(height * shrink);
      const context = canvas.getContext('2d')!;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      preview = { source: canvas, width: canvas.width, height: canvas.height };
    }
    return { id: nextID(), name: file.name, url, image, preview, width, height };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

export function InstagramCollage() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [cells, setCells] = useState<CellState[]>([]);
  const [templateID, setTemplateID] = useState<TemplateId>('balanced');
  const [tree, setTree] = useState<LayoutNode>(() => buildTemplate('balanced', 1, 1));
  const [style, setStyle] = useState<CollageStyle>(DEFAULT_STYLE);
  const [ratioID, setRatioID] = useState<string>('4:5');
  const [selected, setSelected] = useState<number | undefined>();
  const [mode, setMode] = useState<'move' | 'crop'>('move');
  const [format, setFormat] = useState<Format>('png');
  const [longEdge, setLongEdge] = useState(2160);
  const [quality, setQuality] = useState(92);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [move, setMove] = useState<{ slot: number; dx: number; dy: number; over?: number }>();

  const inputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const photosRef = useRef(photos);
  photosRef.current = photos;

  const ratio = CANVAS_RATIOS.find((entry) => entry.id === ratioID) ?? CANVAS_RATIOS[1];
  const aspect = ratio.w / ratio.h;
  const scene: CollageScene = useMemo(() => ({ tree, cells, style }), [tree, cells, style]);
  const previewImages = useMemo(() => new Map(photos.map((photo) => [photo.id, photo.preview])), [photos]);

  useEffect(() => () => photosRef.current.forEach((photo) => URL.revokeObjectURL(photo.url)), []);

  // The preview box: the largest one of the chosen ratio that fits the stage.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const measure = () => {
      const available = { width: Math.max(80, stage.clientWidth - 24), height: Math.max(80, stage.clientHeight - 24) };
      const width = Math.min(available.width, available.height * aspect);
      setBox({ width: Math.floor(width), height: Math.floor(width / aspect) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [aspect, photos.length]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || box.width === 0) return undefined;
    const handle = window.requestAnimationFrame(() => {
      const scale = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(box.width * scale);
      canvas.height = Math.round(box.height * scale);
      const context = canvas.getContext('2d');
      if (context) renderCollage(context, scene, previewImages, canvas.width, canvas.height);
    });
    return () => window.cancelAnimationFrame(handle);
  }, [box, scene, previewImages]);

  const layout = useMemo(() => sceneLayout(scene, box.width, box.height), [scene, box]);

  const rebuild = useCallback((id: TemplateId, count: number, nextAspect: number) => {
    setTree(buildTemplate(id, count, nextAspect));
  }, []);

  const addFiles = useCallback(async (files: FileList | File[]) => {
    setError('');
    setMessage('');
    const list = Array.from(files).filter((file) => file.type.startsWith('image/'));
    if (list.length === 0) { setError('Выберите изображения (JPEG, PNG, WebP).'); return; }
    const room = MAX_PHOTOS - photosRef.current.length;
    if (room <= 0) { setError(`В коллаже не больше ${MAX_PHOTOS} фото.`); return; }
    if (list.length > room) setError(`В коллаже не больше ${MAX_PHOTOS} фото: добавлено ${room}.`);
    const loaded: Photo[] = [];
    for (const file of list.slice(0, room)) {
      try { loaded.push(await loadPhoto(file)); }
      catch { setError(`Не удалось открыть «${file.name}».`); }
    }
    if (loaded.length === 0) return;
    const total = photosRef.current.length + loaded.length;
    setPhotos((current) => [...current, ...loaded]);
    setCells((current) => [
      ...current,
      ...loaded.map((photo) => ({ photoId: photo.id, rotation: 0, flip: false, zoom: 1, panX: 0, panY: 0 })),
    ]);
    rebuild(templateID, total, aspect);
  }, [aspect, rebuild, templateID]);

  const removeSlot = (slot: number) => {
    const cell = cells[slot];
    const photo = photos.find((entry) => entry.id === cell?.photoId);
    if (!cell) return;
    if (photo) URL.revokeObjectURL(photo.url);
    setPhotos((current) => current.filter((entry) => entry.id !== cell.photoId));
    setCells((current) => current.filter((_, index) => index !== slot));
    setSelected(undefined);
    rebuild(templateID, cells.length - 1, aspect);
  };

  const updateCell = (slot: number, patch: Partial<CellState>) =>
    setCells((current) => current.map((cell, index) => (index === slot ? { ...cell, ...patch } : cell)));

  const swapCells = (a: number, b: number) =>
    setCells((current) => {
      const next = [...current];
      [next[a], next[b]] = [next[b], next[a]];
      return next;
    });

  const patchStyle = (patch: Partial<CollageStyle>) => setStyle((current) => ({ ...current, ...patch }));
  const patchBackground = (patch: Partial<BackgroundState>) =>
    setStyle((current) => ({ ...current, background: { ...current.background, ...patch } }));

  // --- pointer work on the preview -----------------------------------------

  const localPoint = (event: { clientX: number; clientY: number }) => {
    const rect = overlayRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const startDivider = (event: ReactPointerEvent<HTMLElement>, path: string) => {
    event.preventDefault();
    event.stopPropagation();
    const handle = layout.handles.find((entry) => entry.path === path);
    if (!handle) return;
    const move = (moveEvent: PointerEvent) => {
      const point = localPoint(moveEvent);
      setTree((current) => setRatio(current, path, ratioForPointer(handle, point.x, point.y, layout.gap)));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const slotAt = (x: number, y: number) =>
    layout.cells.findIndex((rect) => rect && x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h);

  const startCell = (event: ReactPointerEvent<HTMLElement>, slot: number) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.preventDefault();
    setSelected(slot);
    const origin = { x: event.clientX, y: event.clientY };
    const rect = layout.cells[slot];
    const photo = photos.find((entry) => entry.id === cells[slot].photoId);
    let last = origin;
    let pan = { x: cells[slot].panX, y: cells[slot].panY };
    const moveHandler = (moveEvent: PointerEvent) => {
      if (mode === 'crop' && photo && rect) {
        const placement = cellPlacement(rect.w, rect.h, photo.width, photo.height, cells[slot].rotation, cells[slot].zoom);
        const delta = panFromDrag(moveEvent.clientX - last.x, moveEvent.clientY - last.y, placement);
        // The photo follows the finger, so the pan moves with the drag.
        pan = { x: clamp(pan.x + delta.dx, -1, 1), y: clamp(pan.y + delta.dy, -1, 1) };
        last = { x: moveEvent.clientX, y: moveEvent.clientY };
        updateCell(slot, { panX: pan.x, panY: pan.y });
        return;
      }
      const dx = moveEvent.clientX - origin.x;
      const dy = moveEvent.clientY - origin.y;
      const point = localPoint(moveEvent);
      const over = slotAt(point.x, point.y);
      setMove({ slot, dx, dy, over: over >= 0 && over !== slot ? over : undefined });
    };
    const stop = (endEvent: PointerEvent) => {
      window.removeEventListener('pointermove', moveHandler);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      if (mode === 'move' && endEvent.type === 'pointerup') {
        const point = localPoint(endEvent);
        const over = slotAt(point.x, point.y);
        if (over >= 0 && over !== slot) { swapCells(slot, over); setSelected(over); }
      }
      setMove(undefined);
    };
    window.addEventListener('pointermove', moveHandler);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  // The wheel zooms the photo under the pointer in crop mode. React's wheel
  // listener is passive, so this one is attached by hand to stop the page scroll.
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return undefined;
    const onWheel = (event: WheelEvent) => {
      if (mode !== 'crop') return;
      const rect = overlay.getBoundingClientRect();
      const slot = slotAt(event.clientX - rect.left, event.clientY - rect.top);
      if (slot < 0 || !cells[slot]) return;
      event.preventDefault();
      setSelected(slot);
      updateCell(slot, { zoom: clamp(cells[slot].zoom * (event.deltaY < 0 ? 1.08 : 1 / 1.08), 1, 5) });
    };
    overlay.addEventListener('wheel', onWheel, { passive: false });
    return () => overlay.removeEventListener('wheel', onWheel);
  });

  // --- export ----------------------------------------------------------------

  const exportFile = async () => {
    if (cells.length === 0) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const target = FORMATS.find((entry) => entry.id === format)!;
      const { width, height } = canvasSize(ratio.w, ratio.h, longEdge);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Браузер не дал создать холст такого размера.');
      const full = new Map<string, DrawableImage>(photos.map((photo) => [photo.id, { source: photo.image, width: photo.width, height: photo.height }]));
      renderCollage(context, scene, full, width, height, format === 'jpeg');
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, target.mime, quality / 100));
      if (!blob || (blob.type && blob.type !== target.mime)) throw new Error(`Этот браузер не умеет сохранять ${target.title}.`);
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = `collage-${stamp}.${target.ext}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setMessage(`Сохранено: ${width} × ${height} · ${(blob.size / (1024 * 1024)).toFixed(1)} МБ`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Не удалось сохранить коллаж.');
    } finally {
      setBusy(false);
    }
  };

  const current = selected !== undefined ? cells[selected] : undefined;
  const background = style.background;
  const previewCount = Math.max(2, cells.length);
  // A fingertip needs a fatter divider to land on than a mouse pointer does.
  const hit = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 30 : 14;

  return (
    <main className="instagram-workspace collage-workspace">
      <header className="instagram-header">
        <div className="instagram-title-lockup">
          <div className="instagram-title-icon"><Scaling size={19} /></div>
          <div>
            <p className="instagram-eyebrow">MORGAN CRM · МЕДИА</p>
            <h1>Коллаж</h1>
            <p>До {MAX_PHOTOS} фото: тяните границы и фото мышью, вращайте, кадрируйте, сохраняйте в PNG, JPEG или WebP.</p>
          </div>
        </div>
        <div className="instagram-header-note"><span className="instagram-note-dot" />Обработка остаётся в этом браузере</div>
      </header>

      <input
        ref={inputRef}
        className="instagram-file-input"
        type="file"
        accept="image/*"
        multiple
        onChange={(event) => { if (event.currentTarget.files) void addFiles(event.currentTarget.files); event.currentTarget.value = ''; }}
      />

      <div className="collage-grid">
        <section className="collage-panel" aria-label="Настройки коллажа">
          <div className="instagram-control-card">
            <div className="instagram-card-heading">
              <span className="instagram-step">01</span>
              <div><h2>Фотографии</h2><p>{cells.length ? `${cells.length} из ${MAX_PHOTOS}` : `Добавьте до ${MAX_PHOTOS} фото`}</p></div>
              {cells.length > 0 && cells.length < MAX_PHOTOS && (
                <button type="button" className="instagram-icon-action" title="Добавить фото" aria-label="Добавить фото" onClick={() => inputRef.current?.click()}><Plus size={16} /></button>
              )}
            </div>
            {cells.length === 0 ? (
              <div
                className={`instagram-dropzone ${dragging ? 'is-dragging' : ''}`}
                onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
                onDragOver={(event) => event.preventDefault()}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => { event.preventDefault(); setDragging(false); void addFiles(event.dataTransfer.files); }}
              >
                <span className="instagram-upload-mark"><ImagePlus size={20} /></span>
                <strong>Перетащите сюда фото</strong>
                <button type="button" className="instagram-secondary-button" onClick={() => inputRef.current?.click()}><ImagePlus size={15} /> Выбрать файлы</button>
              </div>
            ) : (
              <div className="collage-thumbs">
                {cells.map((cell, slot) => {
                  const photo = photos.find((entry) => entry.id === cell.photoId);
                  return (
                    <div key={cell.photoId} className={`collage-thumb ${selected === slot ? 'is-selected' : ''}`}>
                      <button type="button" onClick={() => setSelected(slot)} aria-label={`Выбрать фото ${slot + 1}`}>
                        {photo && <img src={photo.url} alt="" />}
                        <span>{slot + 1}</span>
                      </button>
                      <button type="button" className="collage-thumb-x" onClick={() => removeSlot(slot)} aria-label={`Удалить фото ${slot + 1}`}><X size={11} /></button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="instagram-control-card">
            <div className="instagram-card-heading">
              <span className="instagram-step">02</span>
              <div><h2>Макет и формат</h2><p>Границы между фото можно тянуть прямо на холсте</p></div>
            </div>
            <div className="collage-templates">
              {TEMPLATES.map((template) => {
                const rects = layoutRects(buildTemplate(template.id, previewCount, aspect), { x: 1, y: 1, w: 58 * Math.min(1, aspect), h: 58 / Math.max(1, aspect) }, 2).cells;
                return (
                  <button
                    key={template.id}
                    type="button"
                    className={templateID === template.id ? 'is-active' : ''}
                    aria-pressed={templateID === template.id}
                    onClick={() => { setTemplateID(template.id); rebuild(template.id, cells.length, aspect); }}
                    title={template.title}
                  >
                    <svg viewBox="0 0 60 60" aria-hidden="true">
                      {rects.map((rect, index) => <rect key={index} x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx="1.5" />)}
                    </svg>
                    <span>{template.title}</span>
                  </button>
                );
              })}
            </div>
            <button type="button" className="instagram-secondary-button collage-wide" disabled={cells.length < 2} onClick={() => setTree((current) => equalize(current))}>Выровнять размеры</button>
            <div className="collage-chips" role="group" aria-label="Пропорции холста">
              {CANVAS_RATIOS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={ratioID === entry.id ? 'is-active' : ''}
                  onClick={() => { setRatioID(entry.id); rebuild(templateID, cells.length, entry.w / entry.h); }}
                >{entry.title}</button>
              ))}
            </div>
          </div>

          <div className="instagram-control-card">
            <div className="instagram-card-heading">
              <span className="instagram-step">03</span>
              <div><h2>Оформление</h2><p>Отступы, скругления и фон</p></div>
            </div>
            <Slider label="Расстояние между фото" value={style.gap} min={0} max={10} step={0.1} unit="%" onChange={(gap) => patchStyle({ gap })} />
            <Slider label="Поля по краям" value={style.padding} min={0} max={15} step={0.1} unit="%" onChange={(padding) => patchStyle({ padding })} />
            <Slider label="Скругление фото" value={style.cellRadius} min={0} max={25} step={0.5} unit="%" onChange={(cellRadius) => patchStyle({ cellRadius })} />
            <Slider label="Скругление холста" value={style.canvasRadius} min={0} max={25} step={0.5} unit="%" onChange={(canvasRadius) => patchStyle({ canvasRadius })} />
            <div className="collage-chips" role="group" aria-label="Фон">
              {([['color', 'Цвет'], ['gradient', 'Градиент'], ['blur', 'Размытие'], ['transparent', 'Прозрачный']] as const).map(([id, title]) => (
                <button key={id} type="button" className={background.mode === id ? 'is-active' : ''} onClick={() => patchBackground({ mode: id })}>{title}</button>
              ))}
            </div>
            {(background.mode === 'color' || background.mode === 'gradient' || background.mode === 'blur') && (
              <div className="collage-colors">
                <label>{background.mode === 'gradient' ? 'Цвет 1' : 'Цвет'}<input type="color" value={background.color} onChange={(event) => patchBackground({ color: event.target.value })} /></label>
                {background.mode === 'gradient' && <label>Цвет 2<input type="color" value={background.color2} onChange={(event) => patchBackground({ color2: event.target.value })} /></label>}
                <span className="collage-swatches">
                  {['#ffffff', '#000000', '#f3ece2', '#1f2a44', '#f4c6d0', '#cfe3d4'].map((swatch) => (
                    <button key={swatch} type="button" style={{ background: swatch }} aria-label={`Цвет ${swatch}`} onClick={() => patchBackground({ color: swatch })} />
                  ))}
                </span>
              </div>
            )}
            {background.mode === 'gradient' && <Slider label="Направление" value={background.angle} min={0} max={360} step={5} unit="°" onChange={(angle) => patchBackground({ angle })} />}
            {background.mode === 'blur' && (
              <>
                <Slider label="Сила размытия" value={background.blur} min={0} max={100} step={1} unit="" onChange={(blur) => patchBackground({ blur })} />
                <Slider label="Затемнение" value={background.dim} min={0} max={80} step={1} unit="%" onChange={(dim) => patchBackground({ dim })} />
                {cells.length > 1 && (
                  <label className="collage-select">Фото для фона
                    <select value={background.blurPhotoId ?? cells[0].photoId} onChange={(event) => patchBackground({ blurPhotoId: event.target.value })}>
                      {cells.map((cell, slot) => <option key={cell.photoId} value={cell.photoId}>Фото {slot + 1}</option>)}
                    </select>
                  </label>
                )}
              </>
            )}
          </div>

          <div className="instagram-control-card">
            <div className="instagram-card-heading">
              <span className="instagram-step">04</span>
              <div><h2>Сохранить</h2><p>{FORMATS.find((entry) => entry.id === format)?.note}</p></div>
            </div>
            <div className="collage-chips" role="group" aria-label="Формат файла">
              {FORMATS.map((entry) => <button key={entry.id} type="button" className={format === entry.id ? 'is-active' : ''} onClick={() => setFormat(entry.id)}>{entry.title}</button>)}
            </div>
            <div className="collage-chips" role="group" aria-label="Размер по длинной стороне">
              {SIZES.map((size) => <button key={size} type="button" className={longEdge === size ? 'is-active' : ''} onClick={() => setLongEdge(size)}>{size}</button>)}
            </div>
            <p className="collage-hint">{(() => { const size = canvasSize(ratio.w, ratio.h, longEdge); return `${size.width} × ${size.height} px`; })()}</p>
            {format !== 'png' && <Slider label="Качество" value={quality} min={50} max={100} step={1} unit="%" onChange={setQuality} />}
            <button type="button" className="collage-export" disabled={busy || cells.length === 0} onClick={() => void exportFile()}>
              {busy ? <LoaderCircle size={16} className="collage-spin" /> : <Download size={16} />}{busy ? 'Собираю…' : 'Скачать коллаж'}
            </button>
            {message && <p className="collage-ok" role="status">{message}</p>}
            {error && <p className="collage-error" role="alert">{error}</p>}
          </div>
        </section>

        <section className="collage-stage-column">
          <div className="collage-toolbar">
            <div className="collage-chips" role="group" aria-label="Что делает мышь">
              <button type="button" className={mode === 'move' ? 'is-active' : ''} onClick={() => setMode('move')}><Move size={13} /> Менять местами</button>
              <button type="button" className={mode === 'crop' ? 'is-active' : ''} onClick={() => setMode('crop')}><Crop size={13} /> Кадрировать</button>
            </div>
            <span className="collage-hint">
              {mode === 'move' ? 'Перетащите фото на другое, чтобы поменять местами' : 'Тяните фото внутри ячейки, колесо мыши — масштаб'}
            </span>
          </div>

          <div ref={stageRef} className="collage-stage">
            {cells.length === 0 ? (
              <button type="button" className="collage-empty" onClick={() => inputRef.current?.click()}><ImagePlus size={28} /><strong>Добавить фото</strong><span>или перетащите их в левую панель</span></button>
            ) : (
              <div className="collage-canvas-box no-swipe" style={{ width: box.width, height: box.height }}>
                <canvas ref={canvasRef} className="collage-canvas" style={{ width: box.width, height: box.height }} />
                <div ref={overlayRef} className="collage-overlay">
                  {layout.cells.map((rect, slot) => {
                    if (!rect || !cells[slot]) return null;
                    const photo = photos.find((entry) => entry.id === cells[slot].photoId);
                    const moving = move?.slot === slot;
                    return (
                      <div
                        key={cells[slot].photoId}
                        className={`collage-cell ${selected === slot ? 'is-selected' : ''} ${move?.over === slot ? 'is-target' : ''} ${moving ? 'is-moving' : ''} ${mode === 'crop' ? 'is-crop' : ''}`}
                        style={{
                          left: rect.x, top: rect.y, width: rect.w, height: rect.h,
                          borderRadius: layout.radius,
                          transform: moving ? `translate(${move.dx}px, ${move.dy}px)` : undefined,
                          backgroundImage: moving && photo ? `url(${photo.url})` : undefined,
                        }}
                        onPointerDown={(event) => startCell(event, slot)}
                      />
                    );
                  })}
                  {layout.handles.map((handle) => (
                    <div
                      key={handle.path || 'root'}
                      className={`collage-handle ${handle.dir}`}
                      style={handle.dir === 'h'
                        ? { left: handle.line.x + handle.line.w / 2 - hit / 2, top: handle.line.y, width: hit, height: handle.line.h }
                        : { left: handle.line.x, top: handle.line.y + handle.line.h / 2 - hit / 2, width: handle.line.w, height: hit }}
                      onPointerDown={(event) => startDivider(event, handle.path)}
                    ><span /></div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {!current || selected === undefined ? (
            <div className="collage-cellbar is-idle"><strong>Выберите фото на холсте или в списке</strong><span className="collage-hint">Здесь появятся поворот, масштаб и сдвиг для выбранного фото</span></div>
          ) : (
            <div className="collage-cellbar">
              <strong>Фото {selected + 1}</strong>
              <div className="collage-cellbar-buttons">
                <button type="button" title="Повернуть на 90° влево" aria-label="Повернуть на 90 градусов влево" onClick={() => updateCell(selected, { rotation: normalizeAngle(current.rotation - 90) })}><RotateCcw size={15} /></button>
                <button type="button" title="Повернуть на 90° вправо" aria-label="Повернуть на 90 градусов вправо" onClick={() => updateCell(selected, { rotation: normalizeAngle(current.rotation + 90) })}><RotateCw size={15} /></button>
                <button type="button" title="Повернуть на 180°" onClick={() => updateCell(selected, { rotation: normalizeAngle(current.rotation + 180) })}>180°</button>
                <button type="button" title="Отразить по горизонтали" aria-label="Отразить по горизонтали" className={current.flip ? 'is-active' : ''} onClick={() => updateCell(selected, { flip: !current.flip })}><FlipHorizontal2 size={15} /></button>
                <button type="button" onClick={() => updateCell(selected, { rotation: 0, flip: false, zoom: 1, panX: 0, panY: 0 })}>Сбросить</button>
              </div>
              <Slider label="Угол" value={current.rotation} min={-180} max={180} step={1} unit="°" onChange={(rotation) => updateCell(selected, { rotation })} />
              <Slider label="Масштаб" value={current.zoom} min={1} max={5} step={0.01} unit="×" onChange={(zoom) => updateCell(selected, { zoom })} />
              <Slider label="Сдвиг по горизонтали" value={current.panX} min={-1} max={1} step={0.01} unit="" onChange={(panX) => updateCell(selected, { panX })} />
              <Slider label="Сдвиг по вертикали" value={current.panY} min={-1} max={1} step={0.01} unit="" onChange={(panY) => updateCell(selected, { panY })} />
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function normalizeAngle(value: number): number {
  let angle = ((value + 180) % 360 + 360) % 360 - 180;
  if (angle === -180) angle = 180;
  return angle;
}

function Slider({ label, value, min, max, step, unit, onChange }: {
  label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (value: number) => void;
}) {
  return (
    <label className="collage-slider no-swipe">
      <span><em>{label}</em><b>{Number.isInteger(step) ? Math.round(value) : value.toFixed(2).replace(/\.?0+$/, '')}{unit}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
}
