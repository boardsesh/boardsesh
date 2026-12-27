import { describe, expect, it } from 'vitest';
import {
  addSticker,
  canCrop,
  cropOf,
  defaultEdit,
  drawingOf,
  isCropped,
  isSamePost,
  mostZoomOf,
  newSticker,
  placeVideo,
  postFrame,
  withCropFor,
  withLayout,
  type VideoEdit,
  type VideoLayout,
} from '..';

const TOOLS = { canCrop: true, canZoom: true };
const NO_ZOOM = { canCrop: true, canZoom: false };
const OLD = { canCrop: false, canZoom: false };
const UPRIGHT = { width: 1080, height: 1920 };
const SIDEWAYS = { width: 1920, height: 1080 };
const SIDEWAYS_4K = { width: 3840, height: 2160 };
const SQUARE = { width: 1080, height: 1080 };
const PHOTO = { width: 1512, height: 2016 };
const EDIT = defaultEdit(19_000);
const MIDDLE: VideoLayout = { fit: 'fill', focusX: 0.5, focusY: 0.5 };
const CLOSER: VideoLayout = { fit: 'fill', focusX: 0.3, focusY: 0.6, zoom: 1.6 };
const cropped = (layout: VideoLayout): VideoEdit => ({ ...EDIT, layout });
const aspectOf = ({ width, height }: typeof UPRIGHT) => width / height;

describe('how far a clip can be cropped', () => {
  it.each([
    ['an upright one', UPRIGHT, 2],
    ['a sideways one, which has few pixels across', SIDEWAYS, 1.125],
    ['a sideways 4K one', SIDEWAYS_4K, 2],
    ['a small sideways one', { width: 1280, height: 720 }, 1],
    ['a square one', SQUARE, 1.125],
  ])('goes in on %s as far as the cutter does', (_what, clip, most) => {
    expect(mostZoomOf(clip, TOOLS)).toBeCloseTo(most);
    expect(mostZoomOf(clip, NO_ZOOM)).toBe(1);
  });

  it('has nothing to choose for an upright clip that can not be zoomed, nor on a build that can not crop', () => {
    expect([canCrop(UPRIGHT, TOOLS), canCrop(UPRIGHT, NO_ZOOM), canCrop(UPRIGHT, OLD)]).toEqual([true, false, false]);
    expect([canCrop(SIDEWAYS, TOOLS), canCrop(SIDEWAYS, NO_ZOOM), canCrop(SIDEWAYS, OLD)]).toEqual([true, true, false]);
  });
});

describe('the edit as it opens', () => {
  it.each([SIDEWAYS, SQUARE, PHOTO])('fills the frame with the middle of a clip of another shape: %o', (clip) => {
    expect(withCropFor(EDIT, clip, TOOLS)).toEqual(cropped(MIDDLE));
  });

  it('leaves an upright clip alone, and any clip on a build that can not crop', () => {
    expect(withCropFor(EDIT, UPRIGHT, TOOLS)).toBe(EDIT);
    expect(withCropFor(EDIT, SIDEWAYS, OLD)).toBe(EDIT);
  });

  it('keeps a crop that this phone can make, and a Fit for Instagram with it', () => {
    const saved = cropped(CLOSER);
    expect(withCropFor(saved, SIDEWAYS_4K, TOOLS)).toBe(saved);
    const fit = cropped({ ...CLOSER, fit: 'fit' });
    expect(withCropFor(fit, SIDEWAYS_4K, TOOLS)).toBe(fit);
  });

  it('zooms no further than this phone does, so the preview never shows what nobody gets', () => {
    expect(withCropFor(cropped(CLOSER), SIDEWAYS, TOOLS).layout?.zoom).toBeCloseTo(1.125);
    const { zoom: _zoom, ...unzoomed } = CLOSER;
    expect(withCropFor(cropped(CLOSER), SIDEWAYS_4K, NO_ZOOM).layout).toEqual(unzoomed);
  });
});

describe('what goes up', () => {
  it('is the whole file of an upright clip, unless it was zoomed', () => {
    expect(postFrame(EDIT, UPRIGHT)).toBeNull();
    expect(postFrame(cropped({ ...MIDDLE, focusX: 0.2 }), UPRIGHT)).toBeNull();
    expect(postFrame(cropped(CLOSER), UPRIGHT)).toEqual({ width: 1080, height: 1920, ...CLOSER });
  });

  it.each([SIDEWAYS, SQUARE, PHOTO])('always fills 9:16, also when Instagram gets all of the clip: %o', (clip) => {
    const fit = withLayout(withCropFor(EDIT, clip, TOOLS), aspectOf(clip), { ...MIDDLE, fit: 'fit' });
    const frame = postFrame(fit, clip);
    expect(frame).toEqual({ width: 1080, height: 1920, ...MIDDLE });
    expect(drawingOf(fit, aspectOf(clip), {}).frame.fit).toBe('fit');
    const placed = placeVideo(UPRIGHT, aspectOf(clip), cropOf(fit, aspectOf(clip)));
    expect([placed.left <= 0, placed.top <= 0]).toEqual([true, true]);
    expect(placed.left + placed.width).toBeGreaterThanOrEqual(UPRIGHT.width - 0.001);
    expect(placed.top + placed.height).toBeGreaterThanOrEqual(UPRIGHT.height - 0.001);
  });

  it('is what Instagram gets too, down to the numbers', () => {
    const { width, height, ...layout } = postFrame(cropped(CLOSER), SIDEWAYS_4K) ?? {};
    expect(drawingOf(cropped(CLOSER), aspectOf(SIDEWAYS_4K), {}).frame).toEqual({ width, height, ...layout });
    expect(isCropped(cropped(CLOSER), aspectOf(SIDEWAYS_4K))).toBe(true);
  });
});

describe('whether two edits post the same video', () => {
  const aspect = aspectOf(SIDEWAYS_4K);
  const same = (other: VideoEdit) => isSamePost(cropped(CLOSER), other, aspect);

  it('does not count what is only for Instagram', () => {
    expect(same(cropped({ ...CLOSER, fit: 'fit' }))).toBe(true);
    expect(same(addSticker(cropped(CLOSER), newSticker('1', { kind: 'flash' })))).toBe(true);
  });

  it.each([
    ['another part', cropped({ ...CLOSER, focusX: 0.4 })],
    ['another zoom', cropped({ ...CLOSER, zoom: 1.5 })],
    ['another trim', { ...cropped(CLOSER), trim: { startMs: 1_000, endMs: 19_000 } }],
    ['no sound', { ...cropped(CLOSER), muted: false }],
    ['another cover', { ...cropped(CLOSER), coverAtMs: 4_000 }],
  ])('counts %s', (_what, other) => expect(same(other)).toBe(false));
});
