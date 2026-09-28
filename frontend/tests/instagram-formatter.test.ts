import { describe, expect, it } from 'vitest';
import {
  calculateRenderGeometry,
  getDefaultOutputQuality,
  getInstagramRatioWarning,
  getMimeExtension,
  getOutputName,
  getPresetDimensions,
  INSTAGRAM_PRESETS,
  isGeometryIdentity,
  resolveOutputMime,
} from '@/lib/instagram-formatter';

describe('Instagram formatter geometry', () => {
  it('defines current photo, carousel, and full-screen presets with explicit ratios', () => {
    expect(INSTAGRAM_PRESETS.find(({ id }) => id === 'feed-3-4')).toMatchObject({ width: 1920, height: 2560, ratio: '3:4' });
    expect(INSTAGRAM_PRESETS.find(({ id }) => id === 'feed-4-5')).toMatchObject({ width: 1920, height: 2400, ratio: '4:5' });
    expect(INSTAGRAM_PRESETS.find(({ id }) => id === 'story-reel')).toMatchObject({ width: 1080, height: 1920, ratio: '9:16' });
    expect(INSTAGRAM_PRESETS.find(({ id }) => id === 'reel-cover')).toMatchObject({ width: 420, height: 654, ratio: '1:1.56' });
  });

  it('offers the requested export sizes and defaults to High Quality where available', () => {
    const feed = INSTAGRAM_PRESETS.find(({ id }) => id === 'feed-3-4')!;
    const classic = INSTAGRAM_PRESETS.find(({ id }) => id === 'feed-4-5')!;
    const square = INSTAGRAM_PRESETS.find(({ id }) => id === 'feed-square')!;

    expect(getDefaultOutputQuality(feed)).toBe('high');
    expect(getPresetDimensions(feed, 6000, 4000)).toEqual({ width: 1920, height: 2560 });
    expect(getPresetDimensions(feed, 6000, 4000, 'standard')).toEqual({ width: 1080, height: 1440 });
    expect(getPresetDimensions(feed, 6000, 4000, 'maximum')).toEqual({ width: 3072, height: 4096 });
    expect(getPresetDimensions(classic, 6000, 4000)).toEqual({ width: 1920, height: 2400 });
    expect(getPresetDimensions(classic, 6000, 4000, 'standard')).toEqual({ width: 1080, height: 1350 });
    expect(getPresetDimensions(square, 6000, 4000)).toEqual({ width: 1920, height: 1920 });
    expect(getPresetDimensions(square, 6000, 4000, 'standard')).toEqual({ width: 1080, height: 1080 });
  });

  it('fits without cropping or distorting and leaves independently adjustable fields', () => {
    const geometry = calculateRenderGeometry({
      sourceWidth: 3000,
      sourceHeight: 2000,
      targetWidth: 1080,
      targetHeight: 1440,
      mode: 'fit',
      horizontalPadding: 10,
      verticalPadding: 5,
      cropX: 50,
      cropY: 50,
      preventUpscaling: true,
    });

    expect(geometry).toMatchObject({ canvasWidth: 1080, canvasHeight: 1440 });
    expect(geometry.drawWidth / geometry.drawHeight).toBeCloseTo(1.5);
    expect(geometry.drawX).toBeGreaterThan(0);
    expect(geometry.drawY).toBeGreaterThan(0);
    expect(geometry.drawWidth).toBeLessThan(3000);
  });

  it('uses anchored crop geometry and reduces output dimensions instead of enlarging small sources', () => {
    const left = calculateRenderGeometry({
      sourceWidth: 1600,
      sourceHeight: 1080,
      targetWidth: 1080,
      targetHeight: 1440,
      mode: 'crop',
      horizontalPadding: 0,
      verticalPadding: 0,
      cropX: 0,
      cropY: 50,
      preventUpscaling: true,
    });
    const right = calculateRenderGeometry({
      sourceWidth: 1600,
      sourceHeight: 1080,
      targetWidth: 1080,
      targetHeight: 1440,
      mode: 'crop',
      horizontalPadding: 0,
      verticalPadding: 0,
      cropX: 100,
      cropY: 50,
      preventUpscaling: true,
    });

    expect(left.canvasWidth).toBeLessThan(1080);
    expect(left.canvasWidth / left.canvasHeight).toBeCloseTo(3 / 4);
    expect(left.drawWidth).toBe(1600);
    expect(left.drawHeight).toBe(1080);
    expect(left.drawX).toBeCloseTo(0);
    expect(right.drawX).toBeLessThan(left.drawX);
  });

  it('adds non-destructive crop zoom while respecting the no-upscale limit', () => {
    const base = calculateRenderGeometry({
      sourceWidth: 3000,
      sourceHeight: 2000,
      targetWidth: 1920,
      targetHeight: 2560,
      mode: 'crop',
      horizontalPadding: 0,
      verticalPadding: 0,
      cropX: 50,
      cropY: 50,
      cropZoom: 100,
      preventUpscaling: false,
    });
    const zoomed = calculateRenderGeometry({
      sourceWidth: 3000,
      sourceHeight: 2000,
      targetWidth: 1920,
      targetHeight: 2560,
      mode: 'crop',
      horizontalPadding: 0,
      verticalPadding: 0,
      cropX: 50,
      cropY: 50,
      cropZoom: 150,
      preventUpscaling: true,
    });

    expect(base.canvasWidth).toBe(1920);
    expect(zoomed.canvasWidth).toBeLessThan(1920);
    expect(zoomed.canvasWidth / zoomed.canvasHeight).toBeCloseTo(3 / 4);
    expect(zoomed.drawWidth).toBeLessThanOrEqual(3000);
    expect(zoomed.drawHeight).toBeLessThanOrEqual(2000);
  });

  it('identifies a true source-sized no-op for byte-preserving export', () => {
    const geometry = calculateRenderGeometry({
      sourceWidth: 1080,
      sourceHeight: 1440,
      targetWidth: 1080,
      targetHeight: 1440,
      mode: 'fit',
      horizontalPadding: 0,
      verticalPadding: 0,
      cropX: 50,
      cropY: 50,
      preventUpscaling: true,
    });
    expect(isGeometryIdentity(geometry, 1080, 1440)).toBe(true);
    expect(isGeometryIdentity({ ...geometry, drawX: 0.01 }, 1080, 1440)).toBe(false);
  });

  it('warns when the untouched ratio is outside the feed range', () => {
    expect(getInstagramRatioWarning(300, 1000)).toContain('автоматически обрезано');
    expect(getInstagramRatioWarning(1920, 1000)).toContain('автоматически обрезано');
    expect(getInstagramRatioWarning(1080, 1440)).toBeUndefined();
  });
});

describe('Instagram formatter export names and formats', () => {
  it('preserves supported source formats and resolves browser output extensions', () => {
    expect(resolveOutputMime('source', 'image/jpeg')).toBe('image/jpeg');
    expect(resolveOutputMime('source', 'image/webp')).toBe('image/webp');
    expect(resolveOutputMime('source', 'image/unknown')).toBe('image/png');
    expect(resolveOutputMime('jpeg', 'image/png')).toBe('image/jpeg');
    expect(getMimeExtension('image/jpeg')).toBe('jpg');
    expect(getMimeExtension('image/webp')).toBe('webp');
  });

  it('adds a stable export suffix while preserving the source basename', () => {
    expect(getOutputName('portrait.final.jpeg', 'jpg')).toBe('portrait.final-instagram.jpg');
    expect(getOutputName('.png', 'png')).toBe('instagram-photo-instagram.png');
  });
});
