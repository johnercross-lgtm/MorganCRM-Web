export type InstagramPresetId = 'feed-3-4' | 'feed-4-5' | 'feed-square' | 'feed-landscape' | 'story-reel' | 'reel-cover' | 'original';
export type FormatterMode = 'fit' | 'crop';
export type ExportFormat = 'source' | 'jpeg' | 'png' | 'webp';
export type OutputQuality = 'standard' | 'high' | 'maximum';

export type InstagramQualityOption = {
  quality: OutputQuality;
  label: string;
  width: number;
  height: number;
};

export type InstagramPreset = {
  id: InstagramPresetId;
  title: string;
  description: string;
  width: number | null;
  height: number | null;
  ratio: string | null;
  qualityOptions?: InstagramQualityOption[];
};

export const INSTAGRAM_PRESETS: InstagramPreset[] = [
  {
    id: 'feed-3-4', title: 'Портрет 3:4', description: 'Основной формат ленты', width: 1920, height: 2560, ratio: '3:4',
    qualityOptions: [
      { quality: 'standard', label: 'Standard', width: 1080, height: 1440 },
      { quality: 'high', label: 'High Quality', width: 1920, height: 2560 },
      { quality: 'maximum', label: 'Maximum', width: 3072, height: 4096 },
    ],
  },
  {
    id: 'feed-4-5', title: 'Портрет 4:5', description: 'Классический вертикальный пост', width: 1920, height: 2400, ratio: '4:5',
    qualityOptions: [
      { quality: 'standard', label: 'Standard', width: 1080, height: 1350 },
      { quality: 'high', label: 'High Quality', width: 1920, height: 2400 },
    ],
  },
  {
    id: 'feed-square', title: 'Квадрат 1:1', description: 'Универсальный квадратный пост', width: 1920, height: 1920, ratio: '1:1',
    qualityOptions: [
      { quality: 'standard', label: 'Standard', width: 1080, height: 1080 },
      { quality: 'high', label: 'High Quality', width: 1920, height: 1920 },
    ],
  },
  { id: 'feed-landscape', title: 'Альбомный 1.91:1', description: 'Совместимый широкий формат', width: 1080, height: 566, ratio: '1.91:1', qualityOptions: [{ quality: 'standard', label: 'Standard', width: 1080, height: 566 }] },
  { id: 'story-reel', title: 'Stories / Reels', description: 'Полноэкранный вертикальный кадр', width: 1080, height: 1920, ratio: '9:16', qualityOptions: [{ quality: 'standard', label: 'Standard', width: 1080, height: 1920 }] },
  { id: 'reel-cover', title: 'Обложка Reels', description: 'Размер обложки из справки Instagram', width: 420, height: 654, ratio: '1:1.56' },
  { id: 'original', title: 'Исходный размер', description: 'Сохранить исходное разрешение', width: null, height: null, ratio: null },
];

export type RenderOptions = {
  sourceWidth: number;
  sourceHeight: number;
  targetWidth: number;
  targetHeight: number;
  mode: FormatterMode;
  horizontalPadding: number;
  verticalPadding: number;
  cropX: number;
  cropY: number;
  cropZoom?: number;
  preventUpscaling: boolean;
};

export type RenderGeometry = {
  canvasWidth: number;
  canvasHeight: number;
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Computes a centered fit or anchored cover layout without distorting the source. */
export function calculateRenderGeometry(options: RenderOptions): RenderGeometry {
  const {
    sourceWidth,
    sourceHeight,
    targetWidth,
    targetHeight,
    mode,
    horizontalPadding,
    verticalPadding,
    cropX,
    cropY,
    cropZoom = 100,
    preventUpscaling,
  } = options;

  if ([sourceWidth, sourceHeight, targetWidth, targetHeight].some((value) => !Number.isFinite(value) || value <= 0)) {
    throw new Error('Размеры изображения должны быть больше нуля.');
  }

  let canvasWidth = Math.round(targetWidth);
  let canvasHeight = Math.round(targetHeight);

  const zoom = clamp(cropZoom, 100, 300) / 100;
  if (mode === 'crop' && preventUpscaling) {
    const requiredScale = Math.max(canvasWidth / sourceWidth, canvasHeight / sourceHeight) * zoom;
    if (requiredScale > 1) {
      canvasWidth = Math.max(1, Math.round(canvasWidth / requiredScale));
      canvasHeight = Math.max(1, Math.round(canvasHeight / requiredScale));
    }
  }

  const padX = mode === 'fit' ? canvasWidth * clamp(horizontalPadding, 0, 24) / 100 : 0;
  const padY = mode === 'fit' ? canvasHeight * clamp(verticalPadding, 0, 24) / 100 : 0;
  const frameWidth = Math.max(1, canvasWidth - padX * 2);
  const frameHeight = Math.max(1, canvasHeight - padY * 2);
  let scale = mode === 'crop'
    ? Math.max(canvasWidth / sourceWidth, canvasHeight / sourceHeight) * zoom
    : Math.min(frameWidth / sourceWidth, frameHeight / sourceHeight);

  if (preventUpscaling) scale = Math.min(1, scale);

  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;

  if (mode === 'crop') {
    const overflowX = Math.max(0, drawWidth - canvasWidth);
    const overflowY = Math.max(0, drawHeight - canvasHeight);
    const xAnchor = clamp(cropX, 0, 100) / 100;
    const yAnchor = clamp(cropY, 0, 100) / 100;
    return {
      canvasWidth,
      canvasHeight,
      drawX: -overflowX * xAnchor,
      drawY: -overflowY * yAnchor,
      drawWidth,
      drawHeight,
    };
  }

  return {
    canvasWidth,
    canvasHeight,
    drawX: (canvasWidth - drawWidth) / 2,
    drawY: (canvasHeight - drawHeight) / 2,
    drawWidth,
    drawHeight,
  };
}

export function getDefaultOutputQuality(preset: InstagramPreset): OutputQuality {
  if (!preset.qualityOptions?.length) return 'standard';
  return preset.qualityOptions.find(({ quality }) => quality === 'high')?.quality
    ?? preset.qualityOptions[0].quality;
}

export function getPresetDimensions(
  preset: InstagramPreset,
  sourceWidth: number,
  sourceHeight: number,
  quality: OutputQuality = getDefaultOutputQuality(preset),
) {
  if (preset.id === 'original' || !preset.width || !preset.height) {
    return { width: Math.max(1, Math.round(sourceWidth)), height: Math.max(1, Math.round(sourceHeight)) };
  }
  const selectedQuality = preset.qualityOptions?.find((option) => option.quality === quality)
    ?? preset.qualityOptions?.find((option) => option.quality === getDefaultOutputQuality(preset));
  if (selectedQuality) return { width: selectedQuality.width, height: selectedQuality.height };
  return { width: preset.width, height: preset.height };
}

export function getInstagramRatioWarning(width: number, height: number): string | undefined {
  const ratio = width / height;
  if (ratio < 1 / 1.91 || ratio > 3 / 4) {
    return 'Исходное соотношение может быть автоматически обрезано Instagram. Выберите пресет или добавьте поля.';
  }
  return undefined;
}

export function resolveOutputMime(format: ExportFormat, sourceMime: string): string {
  if (format === 'source') return ['image/jpeg', 'image/png', 'image/webp'].includes(sourceMime) ? sourceMime : 'image/png';
  if (format === 'jpeg') return 'image/jpeg';
  if (format === 'webp') return 'image/webp';
  return 'image/png';
}

export function getMimeExtension(mime: string): string {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/webp') return 'webp';
  return 'png';
}

export function getOutputName(fileName: string, extension: string): string {
  const base = fileName.replace(/\.[^.]*$/, '').trim() || 'instagram-photo';
  return `${base}-instagram.${extension}`;
}

export function isGeometryIdentity(geometry: RenderGeometry, sourceWidth: number, sourceHeight: number): boolean {
  return geometry.canvasWidth === sourceWidth
    && geometry.canvasHeight === sourceHeight
    && geometry.drawX === 0
    && geometry.drawY === 0
    && geometry.drawWidth === sourceWidth
    && geometry.drawHeight === sourceHeight;
}
