import { describe, expect, it } from 'vitest';
import { gradeCoverRange, heavyTextWidth, rangeLetterSpacing } from '../playlist-grade-cover-layout';
import {
  PAGE_HEADER_DEFAULT_ASPECT,
  PAGE_HEADER_MARGIN,
  PAGE_HEADER_STAMP_HEIGHT,
  layoutPlaylistPageHeader,
} from '../playlist-page-header-layout';

/** iPhone 16 Pro: 402pt wide, a 62pt status bar. */
const PHONE = { width: 402, topInset: 62 };
const RANGES = [
  gradeCoverRange('V0', 'V2'),
  gradeCoverRange('V3', 'V8'),
  gradeCoverRange('V10', 'V14'),
  gradeCoverRange('6C', '7A+'),
  gradeCoverRange('7A', '7C'),
  gradeCoverRange('V4', 'V4'),
].flatMap((range) => (range ? [range] : []));

describe('layoutPlaylistPageHeader', () => {
  it('starts the title near 365pt on an iPhone 16 Pro', () => {
    const range = gradeCoverRange('V3', 'V8');
    if (!range) throw new Error('no range');
    const layout = layoutPlaylistPageHeader({ ...PHONE, range, aspect: PAGE_HEADER_DEFAULT_ASPECT, hasStamp: true });
    expect(layout.height).toBeGreaterThanOrEqual(355);
    expect(layout.height).toBeLessThanOrEqual(375);
  });

  it('never cuts a V-grade: every line fits beside the plate, inside the screen', () => {
    for (const width of [375, 402, 440]) {
      for (const aspect of [PAGE_HEADER_DEFAULT_ASPECT, 1, 0.66]) {
        for (const range of RANGES) {
          for (const hasStamp of [false, true]) {
            const layout = layoutPlaylistPageHeader({ width, topInset: 62, range, aspect, hasStamp });
            const label = `${width} ${aspect} ${range.line} ${hasStamp}`;
            for (const line of layout.lines) {
              const lineWidth = heavyTextWidth(line, layout.fontSize, rangeLetterSpacing(layout.fontSize));
              expect(lineWidth, label).toBeLessThanOrEqual(layout.lockupWidth + 0.01);
            }
            const plate = layout.plate;
            expect(plate, label).not.toBeNull();
            if (!plate) continue;
            // Straight, right-aligned at the margin, inside the screen.
            expect(plate.left + plate.width, label).toBeCloseTo(width - PAGE_HEADER_MARGIN);
            expect(layout.lockupLeft + layout.lockupWidth, label).toBeLessThan(plate.left);
          }
        }
      }
    }
  });

  it('keeps the stamp under the range, on the solid part of the gradient, beside the plate', () => {
    for (const range of RANGES) {
      const layout = layoutPlaylistPageHeader({ ...PHONE, range, aspect: PAGE_HEADER_DEFAULT_ASPECT, hasStamp: true });
      expect(layout.stampTop, range.line).toBeGreaterThan(layout.lockupTop);
      expect(layout.stampTop + PAGE_HEADER_STAMP_HEIGHT, range.line).toBeLessThanOrEqual(layout.fadeFrom);
      // The stamp's column (its max width) ends before the plate.
      if (layout.plate) expect(layout.lockupLeft + layout.lockupWidth, range.line).toBeLessThan(layout.plate.left);
    }
  });

  it('fades from the gradient into the page under the plate, and the title follows the fade', () => {
    const range = gradeCoverRange('V3', 'V8');
    if (!range) throw new Error('no range');
    const layout = layoutPlaylistPageHeader({ ...PHONE, range, aspect: 0.78, hasStamp: false });
    const plate = layout.plate;
    if (!plate) throw new Error('no plate');
    expect(layout.fadeFrom).toBeGreaterThan(plate.top);
    expect(layout.fadeTo).toBe(plate.top + plate.height);
    expect(layout.height).toBeGreaterThan(layout.fadeTo);
  });

  it('keeps the plate’s place whether or not the climb has landed', () => {
    const range = gradeCoverRange('V3', 'V8');
    if (!range) throw new Error('no range');
    const loading = layoutPlaylistPageHeader({ ...PHONE, range, aspect: PAGE_HEADER_DEFAULT_ASPECT, hasStamp: true });
    // A square board lands where the default 7x10 shape held the room.
    const landed = layoutPlaylistPageHeader({ ...PHONE, range, aspect: 1, hasStamp: true });
    expect(landed.height).toBe(loading.height);
    expect(landed.plate?.top).toBe(loading.plate?.top);
    expect(landed.plate?.height).toBe(loading.plate?.height);
    expect(landed.plate?.width).toBeGreaterThan(loading.plate?.width ?? 0);
  });

  it('gives the range the whole width without a plate', () => {
    const range = gradeCoverRange('V3', 'V8');
    if (!range) throw new Error('no range');
    const layout = layoutPlaylistPageHeader({ ...PHONE, range, aspect: null, hasStamp: false });
    expect(layout.plate).toBeNull();
    expect(layout.lockupWidth).toBe(PHONE.width - PAGE_HEADER_MARGIN * 2);
  });
});
