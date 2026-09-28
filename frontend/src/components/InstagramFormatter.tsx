'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { zipSync } from 'fflate';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Crop,
  Download,
  ImagePlus,
  LoaderCircle,
  Plus,
  Scissors,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import {
  calculateRenderGeometry,
  getInstagramRatioWarning,
  getDefaultOutputQuality,
  getMimeExtension,
  getOutputName,
  getPresetDimensions,
  INSTAGRAM_PRESETS,
  isGeometryIdentity,
  resolveOutputMime,
  type ExportFormat,
  type FormatterMode,
  type InstagramPresetId,
  type OutputQuality,
  type RenderGeometry,
} from '@/lib/instagram-formatter';

type Photo = {
  id: string;
  file: File;
  url: string;
  width?: number;
  height?: number;
};

type Background = 'white' | 'black' | 'neutral' | 'custom' | 'blur';

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const PREVIEW_MAX_DIMENSION = 1100;
const BACKGROUND_COLORS: Record<Exclude<Background, 'custom' | 'blur'>, string> = {
  white: '#ffffff',
  black: '#000000',
  neutral: '#dedbd5',
};

export function InstagramFormatter() {
  const inputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const photosRef = useRef<Photo[]>([]);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [selectedID, setSelectedID] = useState<string>();
  const [presetID, setPresetID] = useState<InstagramPresetId>('feed-3-4');
  const [outputQuality, setOutputQuality] = useState<OutputQuality>('high');
  const [mode, setMode] = useState<FormatterMode>('fit');
  const [background, setBackground] = useState<Background>('white');
  const [customColor, setCustomColor] = useState('#dedbd5');
  const [horizontalPadding, setHorizontalPadding] = useState(0);
  const [verticalPadding, setVerticalPadding] = useState(0);
  const [cropX, setCropX] = useState(50);
  const [cropY, setCropY] = useState(50);
  const [cropZoom, setCropZoom] = useState(100);
  const [preventUpscaling, setPreventUpscaling] = useState(true);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('source');
  const [jpegQuality, setJpegQuality] = useState(0.95);
  const [dragging, setDragging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [decoded, setDecoded] = useState<{ id: string; width: number; height: number }>();
  const [previewFrame, setPreviewFrame] = useState<{ width: number; height: number }>();

  const selectedPhoto = photos.find((photo) => photo.id === selectedID);
  const selectedPreset = INSTAGRAM_PRESETS.find((preset) => preset.id === presetID) ?? INSTAGRAM_PRESETS[0];
  const availableQualities = selectedPreset.qualityOptions ?? [];
  const selectedOutputMime = selectedPhoto ? resolveOutputMime(exportFormat, selectedPhoto.file.type) : '';
  const backgroundColor = background === 'custom' ? customColor : background === 'blur' ? '#303030' : BACKGROUND_COLORS[background];

  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  useEffect(() => () => {
    for (const photo of photosRef.current) URL.revokeObjectURL(photo.url);
  }, []);

  const addFiles = useCallback((fileList: FileList | File[]) => {
    const selectedFiles = Array.from(fileList);
    const accepted = selectedFiles.filter((file) => ALLOWED_TYPES.has(file.type));
    const rejectedCount = selectedFiles.length - accepted.length;
    const additions = accepted.map((file) => ({
      id: typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file,
      url: URL.createObjectURL(file),
    }));

    setError(rejectedCount > 0 ? 'Поддерживаются JPEG, PNG и WebP. Неподходящие файлы пропущены.' : '');
    setSuccess('');
    if (additions.length > 0) {
      if (!selectedID) setSelectedID(additions[0].id);
      setPhotos((current) => [...current, ...additions]);
    }
  }, [selectedID]);

  const currentImageDimensions = selectedPhoto?.width && selectedPhoto.height
    ? { width: selectedPhoto.width, height: selectedPhoto.height }
    : decoded && decoded.id === selectedPhoto?.id ? { width: decoded.width, height: decoded.height } : undefined;
  const presetWarning = currentImageDimensions && presetID === 'original'
    ? getInstagramRatioWarning(currentImageDimensions.width, currentImageDimensions.height)
    : undefined;
  const upscalingWarning = useMemo(() => {
    if (!currentImageDimensions) return undefined;
    const dimensions = getPresetDimensions(selectedPreset, currentImageDimensions.width, currentImageDimensions.height, outputQuality);
    const geometry = calculateRenderGeometry({
      sourceWidth: currentImageDimensions.width,
      sourceHeight: currentImageDimensions.height,
      targetWidth: dimensions.width,
      targetHeight: dimensions.height,
      mode,
      horizontalPadding,
      verticalPadding,
      cropX,
      cropY,
      cropZoom,
      preventUpscaling: false,
    });
    const scale = Math.max(geometry.drawWidth / currentImageDimensions.width, geometry.drawHeight / currentImageDimensions.height);
    if (scale <= 1.005) return undefined;
    return preventUpscaling
      ? `Исходник меньше выбранного размера. Увеличение выключено; ${mode === 'crop' ? 'размер кадра будет уменьшен' : 'фото останется в исходном масштабе внутри полотна'}.`
      : `Экспорт увеличит фото примерно до ${Math.round(scale * 100)}% от его исходного масштаба.`;
  }, [cropX, cropY, cropZoom, currentImageDimensions, horizontalPadding, mode, outputQuality, preventUpscaling, selectedPreset, verticalPadding]);

  const drawPhoto = useCallback((image: HTMLImageElement, canvas: HTMLCanvasElement, preset: InstagramPresetId) => {
    const presetDefinition = INSTAGRAM_PRESETS.find((item) => item.id === preset) ?? INSTAGRAM_PRESETS[0];
    const dimensions = getPresetDimensions(presetDefinition, image.naturalWidth, image.naturalHeight, outputQuality);
    const geometry = calculateRenderGeometry({
      sourceWidth: image.naturalWidth,
      sourceHeight: image.naturalHeight,
      targetWidth: dimensions.width,
      targetHeight: dimensions.height,
      mode,
      horizontalPadding,
      verticalPadding,
      cropX,
      cropY,
      cropZoom,
      preventUpscaling,
    });

    const previewScale = Math.min(1, PREVIEW_MAX_DIMENSION / Math.max(geometry.canvasWidth, geometry.canvasHeight));
    canvas.width = Math.max(1, Math.round(geometry.canvasWidth * previewScale));
    canvas.height = Math.max(1, Math.round(geometry.canvasHeight * previewScale));
    const context = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!context) throw new Error('Браузер не смог подготовить предпросмотр.');
    drawCanvasFrame(context, image, geometry, background, backgroundColor, previewScale);
    return geometry;
  }, [background, backgroundColor, cropX, cropY, cropZoom, horizontalPadding, mode, outputQuality, preventUpscaling, verticalPadding]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!selectedPhoto || !canvas) {
      if (canvas) { canvas.width = 0; canvas.height = 0; }
      setDecoded(undefined);
      setPreviewFrame(undefined);
      return;
    }

    let cancelled = false;
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      if (cancelled) return;
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      setDecoded({ id: selectedPhoto.id, width, height });
      setPhotos((current) => current.map((photo) => photo.id === selectedPhoto.id ? { ...photo, width, height } : photo));
      try {
        const geometry = drawPhoto(image, canvas, presetID);
        setPreviewFrame({ width: geometry.canvasWidth, height: geometry.canvasHeight });
        setError('');
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Не удалось отобразить изображение.');
      }
    };
    image.onerror = () => {
      if (!cancelled) setError(`Не удалось открыть ${selectedPhoto.file.name}. Проверьте, что файл не повреждён.`);
    };
    image.src = selectedPhoto.url;
    return () => {
      cancelled = true;
      image.onload = null;
      image.onerror = null;
    };
  }, [drawPhoto, presetID, selectedPhoto?.id, selectedPhoto?.url]);

  const renderSelected = useCallback(async (photo: Photo): Promise<{ blob: Blob; geometry: RenderGeometry; mime: string }> => {
    const image = await loadImage(photo.url);
    const dimensions = getPresetDimensions(selectedPreset, image.naturalWidth, image.naturalHeight, outputQuality);
    const geometry = calculateRenderGeometry({
      sourceWidth: image.naturalWidth,
      sourceHeight: image.naturalHeight,
      targetWidth: dimensions.width,
      targetHeight: dimensions.height,
      mode,
      horizontalPadding,
      verticalPadding,
      cropX,
      cropY,
      cropZoom,
      preventUpscaling,
    });
    const mime = resolveOutputMime(exportFormat, photo.file.type);
    const canPassThrough = horizontalPadding === 0
      && verticalPadding === 0
      && mime === photo.file.type
      && isGeometryIdentity(geometry, image.naturalWidth, image.naturalHeight);
    if (canPassThrough) return { blob: photo.file, geometry, mime };

    const canvas = document.createElement('canvas');
    canvas.width = geometry.canvasWidth;
    canvas.height = geometry.canvasHeight;
    const context = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!context) throw new Error('Браузер не смог подготовить изображение для экспорта.');
    drawCanvasFrame(context, image, geometry, background, backgroundColor);
    const blob = await canvasToBlob(canvas, mime, jpegQuality);
    return { blob, geometry, mime: blob.type || 'image/png' };
  }, [background, backgroundColor, cropX, cropY, cropZoom, exportFormat, horizontalPadding, jpegQuality, mode, outputQuality, preventUpscaling, selectedPreset, verticalPadding]);

  const exportOne = useCallback(async (photo: Photo) => {
    setExporting(true);
    setError('');
    setSuccess('');
    setExportProgress('Подготавливаем файл…');
    try {
      const { blob, mime } = await renderSelected(photo);
      const extension = getMimeExtension(mime);
      downloadBlob(blob, getOutputName(photo.file.name, extension));
      setSuccess(`Готово: ${getOutputName(photo.file.name, extension)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось экспортировать фото.');
    } finally {
      setExporting(false);
      setExportProgress('');
    }
  }, [renderSelected]);

  const exportCarousel = useCallback(async () => {
    if (photos.length === 0) return;
    setExporting(true);
    setError('');
    setSuccess('');
    const files: Record<string, Uint8Array> = {};
    const nameCounts = new Map<string, number>();
    try {
      for (const [index, photo] of photos.entries()) {
        setExportProgress(`Готовим ${index + 1} из ${photos.length}…`);
        const { blob, mime } = await renderSelected(photo);
        const extension = getMimeExtension(mime);
        const proposedName = getOutputName(photo.file.name, extension);
        const duplicateCount = nameCounts.get(proposedName) ?? 0;
        nameCounts.set(proposedName, duplicateCount + 1);
        const name = duplicateCount === 0
          ? proposedName
          : `${proposedName.replace(/\.[^.]*$/, '')}-${String(duplicateCount + 1).padStart(2, '0')}.${extension}`;
        files[name] = new Uint8Array(await blob.arrayBuffer());
      }
      setExportProgress('Собираем ZIP без пережатия…');
      const archive = zipSync(files, { level: 0 });
      const blob = new Blob([archive], { type: 'application/zip' });
      const date = new Date().toISOString().slice(0, 10);
      downloadBlob(blob, `instagram-carousel-${date}.zip`);
      setSuccess(presetID === 'original'
        ? `Готово: ${photos.length} фото в ZIP, размеры источников сохранены.`
        : `Готово: ${photos.length} фото в ZIP, кадры подготовлены в одном aspect ratio.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось собрать архив карусели. Попробуйте выгрузить фото по одному.');
    } finally {
      setExporting(false);
      setExportProgress('');
    }
  }, [photos, presetID, renderSelected]);

  const removePhoto = (photo: Photo) => {
    URL.revokeObjectURL(photo.url);
    setPhotos((current) => {
      const next = current.filter((item) => item.id !== photo.id);
      if (selectedID === photo.id) {
        setSelectedID(next[0]?.id);
        setPreviewFrame(undefined);
      }
      return next;
    });
    setSuccess('');
  };

  const reorderPhoto = (photoID: string, offset: -1 | 1) => {
    setPhotos((current) => {
      const index = current.findIndex((photo) => photo.id === photoID);
      const target = index + offset;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  };

  const formatLabel = useMemo(() => {
    if (exportFormat === 'jpeg' || (exportFormat === 'source' && selectedPhoto?.file.type === 'image/jpeg')) return `JPEG · ${Math.round(jpegQuality * 100)}% при обработке`;
    if (exportFormat === 'webp' || (exportFormat === 'source' && selectedPhoto?.file.type === 'image/webp')) return `WebP · ${Math.round(jpegQuality * 100)}% при обработке`;
    if (exportFormat === 'png') return 'PNG · без потерь';
    return 'Исходный формат';
  }, [exportFormat, jpegQuality, selectedPhoto?.file.type]);

  return (
    <main className="instagram-workspace">
      <header className="instagram-header">
        <div className="instagram-title-lockup">
          <div className="instagram-title-icon"><ImagePlus size={19} /></div>
          <div>
            <p className="instagram-eyebrow">MORGAN CRM · МЕДИА</p>
            <h1>Instagram Formatter</h1>
            <p>Подготовьте кадр, поля и формат для публикации — без отправки фото на сервер.</p>
          </div>
        </div>
        <div className="instagram-header-note">
          <span className="instagram-note-dot" />
          Обработка остаётся в этом браузере
        </div>
      </header>

      <div className="instagram-editor-grid">
        <section className="instagram-controls" aria-label="Настройки изображения">
          <div className="instagram-control-card">
            <div className="instagram-card-heading">
              <span className="instagram-step">01</span>
              <div><h2>Фотографии</h2><p>{photos.length ? `${photos.length} фото · порядок карусели` : 'Добавьте кадры для поста или карусели'}</p></div>
              {photos.length > 0 && <button type="button" className="instagram-icon-action" aria-label="Добавить фото" title="Добавить фото" onClick={() => inputRef.current?.click()}><Plus size={16} /></button>}
            </div>

            <input
              ref={inputRef}
              className="instagram-file-input"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={(event) => {
                if (event.currentTarget.files) addFiles(event.currentTarget.files);
                event.currentTarget.value = '';
              }}
            />

            {photos.length === 0 ? (
              <div
                className={`instagram-dropzone ${dragging ? 'is-dragging' : ''}`}
                onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
                onDragOver={(event) => event.preventDefault()}
                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }}
                onDrop={handleDrop}
              >
                <span className="instagram-upload-mark"><Upload size={20} /></span>
                <strong>Перетащите сюда фото</strong>
                <span>JPEG, PNG или WebP · можно выбрать несколько</span>
                <button type="button" className="instagram-secondary-button" onClick={() => inputRef.current?.click()}><ImagePlus size={15} /> Выбрать файлы</button>
              </div>
            ) : (
              <div className="instagram-photo-list" aria-label="Фотографии карусели">
                {photos.map((photo, index) => (
                  <div key={photo.id} className={`instagram-photo-row ${photo.id === selectedID ? 'is-selected' : ''}`}>
                    <button type="button" className="instagram-photo-select" onClick={() => { setSelectedID(photo.id); setPreviewFrame(undefined); setError(''); setSuccess(''); }} aria-label={`Выбрать фото ${index + 1}: ${photo.file.name}`} aria-pressed={photo.id === selectedID}>
                      <span className="instagram-photo-order">{String(index + 1).padStart(2, '0')}</span>
                      <img src={photo.url} alt="" />
                      <span className="instagram-photo-details">
                        <strong>{photo.file.name}</strong>
                        <small>{photo.width && photo.height ? `${photo.width} × ${photo.height}` : 'Открываем…'} · {formatBytes(photo.file.size)}</small>
                      </span>
                      {photo.id === selectedID && <Check size={15} className="instagram-selected-check" />}
                    </button>
                    <div className="instagram-photo-actions">
                      <button type="button" aria-label={`Переместить ${photo.file.name} вверх`} disabled={index === 0} onClick={() => reorderPhoto(photo.id, -1)}><ArrowUp size={13} /></button>
                      <button type="button" aria-label={`Переместить ${photo.file.name} вниз`} disabled={index === photos.length - 1} onClick={() => reorderPhoto(photo.id, 1)}><ArrowDown size={13} /></button>
                      <button type="button" aria-label={`Удалить ${photo.file.name}`} onClick={() => removePhoto(photo)}><X size={13} /></button>
                    </div>
                  </div>
                ))}
                <button type="button" className="instagram-add-more" onClick={() => inputRef.current?.click()}><Plus size={14} /> Добавить ещё фото</button>
              </div>
            )}
          </div>

          <div className="instagram-control-card">
            <div className="instagram-card-heading">
              <span className="instagram-step">02</span>
              <div><h2>Пресет Instagram</h2><p>{presetID === 'original' ? 'Исходный размер сохраняет пропорции каждого фото' : 'Все фото в карусели получат одинаковый aspect ratio'}</p></div>
            </div>
            <div className="instagram-presets">
              {INSTAGRAM_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`instagram-preset ${presetID === preset.id ? 'is-active' : ''}`}
                  onClick={() => { setPresetID(preset.id); setOutputQuality(getDefaultOutputQuality(preset)); setSuccess(''); }}
                  aria-pressed={presetID === preset.id}
                >
                  <span className={`instagram-preset-glyph ratio-${preset.id}`}><span /></span>
                  <span className="instagram-preset-copy"><strong>{preset.title}</strong><small>{preset.width && preset.height ? `${preset.width} × ${preset.height} px` : 'Без ресайза'} · {preset.ratio ?? 'как в оригинале'}</small></span>
                </button>
              ))}
            </div>
            {availableQualities.length > 0 && (
              <div className="instagram-output-quality">
                <label className="instagram-select-label" htmlFor="instagram-output-quality">Качество и разрешение</label>
                <select id="instagram-output-quality" className="instagram-select" value={outputQuality} onChange={(event) => setOutputQuality(event.target.value as OutputQuality)}>
                  {availableQualities.map((option) => (
                    <option key={option.quality} value={option.quality}>{option.label} · {option.width} × {option.height} px</option>
                  ))}
                </select>
              </div>
            )}
            {presetWarning && <p className="instagram-inline-warning" role="status">{presetWarning}</p>}
            {upscalingWarning && <p className="instagram-inline-warning" role="status">{upscalingWarning}</p>}
            {photos.length > 1 && presetID === 'original' && <p className="instagram-inline-warning" role="status">У кадров останутся разные пропорции. Для предсказуемого вида карусели выберите общий пресет.</p>}
          </div>

          <div className="instagram-control-card">
            <div className="instagram-card-heading">
              <span className="instagram-step">03</span>
              <div><h2>Кадр и поля</h2><p>Фото вписывается без деформации</p></div>
            </div>
            <div className="instagram-mode-switch" role="group" aria-label="Режим кадрирования">
              <button type="button" className={mode === 'fit' ? 'is-active' : ''} onClick={() => setMode('fit')} aria-pressed={mode === 'fit'}><SlidersHorizontal size={15} /> Без обрезки · поля</button>
              <button type="button" className={mode === 'crop' ? 'is-active' : ''} onClick={() => setMode('crop')} aria-pressed={mode === 'crop'}><Crop size={15} /> Заполнить · обрезать</button>
            </div>

            {mode === 'fit' ? (
              <>
                <RangeControl label="Поля по бокам" value={horizontalPadding} min={0} max={24} onChange={setHorizontalPadding} />
                <RangeControl label="Поля сверху и снизу" value={verticalPadding} min={0} max={24} onChange={setVerticalPadding} />
                <fieldset className="instagram-background-options">
                  <legend>Фон и поля</legend>
                  <div className="instagram-color-choices">
                    {(['white', 'black', 'neutral', 'blur'] as const).map((color) => (
                      <button key={color} type="button" className={`instagram-color-choice ${background === color ? 'is-active' : ''}`} onClick={() => setBackground(color)} aria-pressed={background === color} aria-label={{ white: 'Белый фон', black: 'Чёрный фон', neutral: 'Нейтральный фон', blur: 'Размытый фон из фото' }[color]}>
                        <span className={`instagram-color-swatch color-${color}`} />{{ white: 'Белый', black: 'Чёрный', neutral: 'Нейтральный', blur: 'Размытие' }[color]}
                      </button>
                    ))}
                    <label className={`instagram-color-choice ${background === 'custom' ? 'is-active' : ''}`}>
                      <input className="instagram-color-input" type="color" value={customColor} onChange={(event) => { setCustomColor(event.target.value); setBackground('custom'); }} aria-label="Свой цвет полей" />
                      Свой
                    </label>
                  </div>
                </fieldset>
              </>
            ) : (
              <>
                <RangeControl label="Кадр по горизонтали" value={cropX} min={0} max={100} onChange={setCropX} valueText={cropX === 50 ? 'Центр' : `${cropX}%`} />
                <RangeControl label="Кадр по вертикали" value={cropY} min={0} max={100} onChange={setCropY} valueText={cropY === 50 ? 'Центр' : `${cropY}%`} />
                <RangeControl label="Масштаб кадра" value={cropZoom} min={100} max={250} onChange={setCropZoom} valueText={`${cropZoom}%`} />
                <p className="instagram-control-hint">Настройте позицию и масштаб. Обрезка применяется только к финальному экспорту.</p>
              </>
            )}
            <label className="instagram-check-row">
              <input type="checkbox" checked={preventUpscaling} onChange={(event) => setPreventUpscaling(event.target.checked)} />
              <span><strong>Не увеличивать маленькое фото</strong><small>В режиме обрезки файл сохранится в меньшем разрешении.</small></span>
            </label>
          </div>

          <div className="instagram-control-card instagram-export-card">
            <div className="instagram-card-heading">
              <span className="instagram-step">04</span>
              <div><h2>Экспорт</h2><p>Максимальное качество · {formatLabel}</p></div>
            </div>
            <label className="instagram-select-label" htmlFor="instagram-export-format">Формат файла</label>
            <select id="instagram-export-format" className="instagram-select" value={exportFormat} onChange={(event) => setExportFormat(event.target.value as ExportFormat)}>
              <option value="source">Исходный формат</option>
              <option value="jpeg">JPEG</option>
              <option value="png">PNG · без потерь</option>
              <option value="webp">WebP</option>
            </select>
            {(selectedOutputMime === 'image/jpeg' || selectedOutputMime === 'image/webp') && (
              <RangeControl label="Качество JPEG / WebP" value={Math.round(jpegQuality * 100)} min={85} max={100} onChange={(value) => setJpegQuality(value / 100)} valueText={`${Math.round(jpegQuality * 100)}%`} />
            )}
            <p className="instagram-export-hint">JPEG по умолчанию — 95%. Браузер использует сглаживание высокого качества и sRGB; цвет и резкость не корректируются. При неизменённом кадре исходник сохраняется без перекодирования.</p>
            {photos.length > 1 ? (
              <button type="button" className="instagram-primary-button" disabled={exporting} onClick={() => void exportCarousel()}>
                {exporting ? <LoaderCircle size={16} className="instagram-spin" /> : <Download size={16} />}
                {exporting ? exportProgress || 'Экспортируем…' : `Скачать карусель · ${photos.length} фото`}
              </button>
            ) : (
              <button type="button" className="instagram-primary-button" disabled={!selectedPhoto || exporting} onClick={() => selectedPhoto && void exportOne(selectedPhoto)}>
                {exporting ? <LoaderCircle size={16} className="instagram-spin" /> : <Download size={16} />}
                {exporting ? exportProgress || 'Экспортируем…' : 'Скачать фото'}
              </button>
            )}
            {error && <p className="instagram-message is-error" role="alert">{error}</p>}
            {success && <p className="instagram-message is-success" role="status"><Check size={14} /> {success}</p>}
          </div>
        </section>

        <section className="instagram-preview-panel" aria-label="Предпросмотр Instagram">
          <div className="instagram-preview-heading">
            <div><span>LIVE PREVIEW</span><h2>{selectedPhoto ? selectedPhoto.file.name : 'Предпросмотр формата'}</h2></div>
            {currentImageDimensions && <span className="instagram-dimension-chip">{currentImageDimensions.width} × {currentImageDimensions.height} → {previewFrame ? `${previewFrame.width} × ${previewFrame.height}` : selectedPreset.width && selectedPreset.height ? `${selectedPreset.width} × ${selectedPreset.height}` : 'исходный размер'}</span>}
          </div>

          <div
            className={`instagram-preview-stage ${dragging ? 'is-dragging' : ''}`}
            onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }}
            onDrop={handleDrop}
          >
            {selectedPhoto ? (
              <div className="instagram-canvas-wrap">
                <canvas ref={canvasRef} className="instagram-preview-canvas" aria-label="Предпросмотр подготовленного кадра" />
                {decoded?.id === selectedPhoto.id && <span className="instagram-preview-ratio">{selectedPreset.ratio ?? aspectRatio(decoded.width, decoded.height)}</span>}
              </div>
            ) : (
              <div className="instagram-preview-empty">
                <div className="instagram-empty-art"><span /><span /><span /></div>
                <strong>Ваш кадр появится здесь</strong>
                <p>Выберите фото, затем подберите соотношение и фон.</p>
                <button type="button" className="instagram-secondary-button" onClick={() => inputRef.current?.click()}><Upload size={15} /> Загрузить фото</button>
              </div>
            )}
          </div>

          <div className="instagram-preview-footer">
            <div className="instagram-preview-meta"><span>{selectedPreset.title}</span><span className="instagram-meta-separator">·</span><span>{previewFrame ? `${previewFrame.width} × ${previewFrame.height} px` : currentImageDimensions ? `${getPresetDimensions(selectedPreset, currentImageDimensions.width, currentImageDimensions.height, outputQuality).width} × ${getPresetDimensions(selectedPreset, currentImageDimensions.width, currentImageDimensions.height, outputQuality).height} px` : 'Исходный размер'}</span></div>
            <div className="instagram-quality-note"><Scissors size={14} /> Без фильтров, шарпинга и автообработки</div>
          </div>
        </section>
      </div>

      <footer className="instagram-footnote">
        <span><Check size={13} /> Размеры пресетов сверены 27 сентября 2026</span>
        <span>Instagram может уменьшить ширину загрузки до 1080 px и повторно сжать фото</span>
      </footer>
    </main>
  );
}

function RangeControl({ label, value, min, max, onChange, valueText }: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  valueText?: string;
}) {
  return (
    <label className="instagram-range-control">
      <span><span>{label}</span><b>{valueText ?? `${value}%`}</b></span>
      <input type="range" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Браузер не смог открыть один из файлов. Попробуйте сохранить его как JPEG, PNG или WebP.'));
    image.src = source;
  });
}

function drawCanvasFrame(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  geometry: RenderGeometry,
  background: Background,
  backgroundColor: string,
  scale = 1,
) {
  const width = geometry.canvasWidth * scale;
  const height = geometry.canvasHeight * scale;
  context.fillStyle = backgroundColor;
  context.fillRect(0, 0, width, height);

  if (background === 'blur' && typeof context.filter === 'string') {
    const bleed = Math.max(12, Math.min(width, height) * 0.04);
    const coverScale = Math.max((width + bleed * 2) / image.naturalWidth, (height + bleed * 2) / image.naturalHeight);
    const coverWidth = image.naturalWidth * coverScale;
    const coverHeight = image.naturalHeight * coverScale;
    context.save();
    context.filter = `blur(${Math.max(8, 32 * scale)}px)`;
    context.drawImage(image, (width - coverWidth) / 2, (height - coverHeight) / 2, coverWidth, coverHeight);
    context.restore();
  }

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, geometry.drawX * scale, geometry.drawY * scale, geometry.drawWidth * scale, geometry.drawHeight * scale);
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Браузер не смог закодировать изображение.'));
    }, mime, quality);
  });
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function aspectRatio(width: number, height: number): string {
  const divisor = gcd(width, height);
  return `${width / divisor}:${height / divisor}`;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}
