import { BOARD_IMAGE_DIMENSIONS } from '@boardsesh/board-config';
import { formatGradeByDifficultyId } from '@boardsesh/play-view';
import { describe, expect, it } from 'vitest';
import {
  KICKER_LETTER_SPACING,
  gradeCoverRange,
  heavyTextWidth,
  rangeLetterSpacing,
} from '../playlist-grade-cover-layout';
import {
  PAGE_HEADER_DEFAULT_ASPECT,
  PAGE_HEADER_KICKER,
  PAGE_HEADER_LADDER,
  PAGE_HEADER_MARGIN,
  PAGE_HEADER_PLATE_HEIGHT,
  PAGE_HEADER_RANGE_MIN_WIDTH,
  PAGE_HEADER_STAMP_HEIGHT,
  PAGE_HEADER_STAMP_MIN_WIDTH,
  layoutPlaylistPageHeader,
  type PageHeaderStamp,
} from '../playlist-page-header-layout';

/** iPhone 16 Pro: 402pt wide, a 62pt status bar. */
const PHONE = { width: 402, topInset: 62 };
const KICKER = 'KILTER 40°';
const RANGES = [
  gradeCoverRange('V0', 'V2'),
  gradeCoverRange('V3', 'V8'),
  gradeCoverRange('V10', 'V14'),
  gradeCoverRange('6C', '7A+'),
  gradeCoverRange('7A', '7C'),
  gradeCoverRange('6A+', '8A+'),
  gradeCoverRange('V4', 'V4'),
  gradeCoverRange('8A+', '8A+'),
].flatMap((range) => (range ? [range] : []));
const STAMPS: readonly PageHeaderStamp[] = ['none', 'count', 'face'];
/** Small Androids and the first iPhone SE, the 375pt iPhones (SE 2/3, mini), and the 430pt Pro Max / Plus. */
const WIDTHS = [320, 375, 430];
/** Every board shape in the catalogue's art, plus the loading default. */
const CATALOGUE_ASPECTS = new Set([
  PAGE_HEADER_DEFAULT_ASPECT,
  ...Object.values(BOARD_IMAGE_DIMENSIONS).flatMap((images) =>
    Object.values(images).map(({ width, height }) => width / height),
  ),
]);
/** Those, and two wide spray-wall photos. */
const ASPECTS = [...new Set([...CATALOGUE_ASPECTS, 4 / 3, 2])].sort((first, second) => first - second);
/** The kickers of the boards that art belongs to. */
const CATALOGUE_KICKERS = new Set(['KILTER 40°', 'TENSION 40°', 'MOONBOARD 40°']);
/** Those, and longer brands, longest last. */
const KICKERS = [...CATALOGUE_KICKERS, 'SPRAY WALL 40°', 'GRASSHOPPER 40°', 'QUANTUM BOARD 70°'];

const textWidth = (line: string, fontSize: number) => heavyTextWidth(line, fontSize, rangeLetterSpacing(fontSize));

function range(low: string, high: string) {
  const result = gradeCoverRange(low, high);
  if (!result) {
    throw new Error('no range');
  }
  return result;
}

describe('layoutPlaylistPageHeader', () => {
  it('keeps a smart list’s emoji clear of a wide board and centres it without one', () => {
    const preset = { ...PHONE, range: null, kicker: '', stamp: 'none' as const };
    const smart = layoutPlaylistPageHeader({ ...preset, aspect: 1.4 });
    const empty = layoutPlaylistPageHeader({ ...preset, aspect: null });
    expect(smart.lines).toEqual([]);
    expect(smart.lockupLeft + smart.lockupWidth).toBeLessThan(smart.plate!.left);
    expect(smart.fontSize).toBeLessThan(smart.lockupWidth);
    expect(empty.lockupLeft + empty.lockupWidth / 2).toBe(PHONE.width / 2);
    expect(empty.height).toBe(smart.height);
  });

  it('starts the title near 365pt on an iPhone 16 Pro', () => {
    const layout = layoutPlaylistPageHeader({
      ...PHONE,
      range: range('V3', 'V8'),
      kicker: KICKER,
      aspect: PAGE_HEADER_DEFAULT_ASPECT,
      stamp: 'face',
    });
    expect(layout.height).toBeGreaterThanOrEqual(355);
    expect(layout.height).toBeLessThanOrEqual(375);
  });

  it('checks the landscape boards', () => {
    // Tension Board 2 12x16 and the wide Kilter board are why the plate is sized from the width.
    expect(ASPECTS).toContain(1461 / 1144);
    expect(Math.max(...ASPECTS)).toBeGreaterThanOrEqual(1200 / 663);
  });

  it('reserves room for the widest grade any board prints, at the smallest size', () => {
    const smallest = PAGE_HEADER_LADDER[PAGE_HEADER_LADDER.length - 1];
    let widest = 0;
    for (const board of Object.keys(BOARD_IMAGE_DIMENSIONS)) {
      for (const format of ['v-grade', 'font'] as const) {
        for (let difficultyId = 0; difficultyId < 64; difficultyId += 1) {
          const label = formatGradeByDifficultyId(difficultyId, format, board);
          if (label) {
            widest = Math.max(widest, textWidth(label, smallest));
          }
        }
      }
    }
    expect(widest).toBeGreaterThan(0);
    expect(PAGE_HEADER_RANGE_MIN_WIDTH).toBeGreaterThanOrEqual(widest);
  });

  it('never lets the plate eat the text column, on any board, at 320, 375 and 430pt', () => {
    for (const width of WIDTHS) {
      for (const aspect of ASPECTS) {
        for (const gradeRange of RANGES) {
          for (const stamp of STAMPS) {
            for (const kicker of KICKERS) {
              const layout = layoutPlaylistPageHeader({
                width,
                topInset: 59,
                range: gradeRange,
                kicker,
                aspect,
                stamp,
              });
              const label = `${width}pt aspect ${aspect.toFixed(3)} ${gradeRange.line} ${stamp} ${kicker}`;
              const plate = layout.plate;
              // Every catalogue board keeps a plate; only a very wide photo under a long kicker on a 320pt screen may lose it.
              if (CATALOGUE_ASPECTS.has(aspect) && CATALOGUE_KICKERS.has(kicker)) {
                expect(plate, label).not.toBeNull();
              }
              // The column holds the widest grade, the kicker and the stamp.
              const column = layout.lockupWidth + 0.01;
              expect(column, label).toBeGreaterThanOrEqual(PAGE_HEADER_RANGE_MIN_WIDTH);
              expect(column, label).toBeGreaterThanOrEqual(
                heavyTextWidth(kicker, PAGE_HEADER_KICKER, KICKER_LETTER_SPACING),
              );
              expect(column, label).toBeGreaterThanOrEqual(PAGE_HEADER_STAMP_MIN_WIDTH[stamp]);
              // A V-grade is never cut: every line fits at the size picked, without the shrink-to-fit guard.
              for (const line of layout.lines) {
                expect(textWidth(line, layout.fontSize), label).toBeLessThanOrEqual(layout.lockupWidth + 0.01);
              }
              if (!plate) {
                expect(layout.lockupWidth, label).toBe(width - PAGE_HEADER_MARGIN * 2);
                continue;
              }
              // The column (kicker, range, stamp) ends before the plate starts.
              expect(layout.lockupLeft + layout.lockupWidth, label).toBeLessThan(plate.left);
              // Straight, right-aligned at the margin, its board's shape, never taller than the slot.
              expect(plate.left + plate.width, label).toBeCloseTo(width - PAGE_HEADER_MARGIN);
              expect(plate.width / plate.height, label).toBeCloseTo(aspect);
              expect(plate.height, label).toBeLessThanOrEqual(PAGE_HEADER_PLATE_HEIGHT);
              // Standing on the fade's foot, whatever its size.
              expect(plate.top + plate.height, label).toBeCloseTo(layout.fadeTo);
              // The stamp sits on the solid gradient, under the range.
              if (stamp !== 'none') {
                expect(layout.stampTop, label).toBeGreaterThan(layout.lockupTop);
                expect(layout.stampTop + PAGE_HEADER_STAMP_HEIGHT, label).toBeLessThanOrEqual(layout.fadeFrom);
              }
            }
          }
        }
      }
    }
  });

  it('keeps a portrait board at full height where the column has room', () => {
    for (const width of [375, 402, 430]) {
      const layout = layoutPlaylistPageHeader({
        width,
        topInset: 59,
        range: range('V3', 'V8'),
        kicker: KICKER,
        aspect: PAGE_HEADER_DEFAULT_ASPECT,
        stamp: 'face',
      });
      expect(layout.plate?.height, `${width}`).toBe(PAGE_HEADER_PLATE_HEIGHT);
    }
  });

  it('shrinks a landscape Tension Board 2 on a 375pt phone instead of squeezing the grades', () => {
    const layout = layoutPlaylistPageHeader({
      width: 375,
      topInset: 20,
      range: range('V3', 'V8'),
      kicker: 'TENSION 40°',
      aspect: 1461 / 1144,
      stamp: 'face',
    });
    const plate = layout.plate;
    if (!plate) {
      throw new Error('no plate');
    }
    // The review's case: a 236pt-tall plate here would leave the grades 27.6pt.
    expect(plate.height).toBeLessThan(PAGE_HEADER_PLATE_HEIGHT);
    expect(plate.height).toBeGreaterThan(140);
    expect(layout.lockupWidth + 0.01).toBeGreaterThanOrEqual(PAGE_HEADER_STAMP_MIN_WIDTH.face);
    for (const line of layout.lines) {
      expect(textWidth(line, layout.fontSize)).toBeLessThanOrEqual(layout.lockupWidth + 0.01);
    }
  });

  it('keeps the title in place whatever board lands, so nothing jumps', () => {
    const gradeRange = range('V3', 'V8');
    for (const width of WIDTHS) {
      const loading = layoutPlaylistPageHeader({
        width,
        topInset: 59,
        range: gradeRange,
        kicker: KICKER,
        aspect: PAGE_HEADER_DEFAULT_ASPECT,
        stamp: 'face',
      });
      for (const aspect of ASPECTS) {
        const landed = layoutPlaylistPageHeader({
          width,
          topInset: 59,
          range: gradeRange,
          kicker: KICKER,
          aspect,
          stamp: 'face',
        });
        const label = `${width} ${aspect}`;
        expect(landed.height, label).toBe(loading.height);
        expect(landed.fadeTo, label).toBe(loading.fadeTo);
        expect(landed.lockupTop, label).toBe(loading.lockupTop);
      }
    }
  });

  it('fades from the gradient into the page under the plate, and the title follows the fade', () => {
    const layout = layoutPlaylistPageHeader({
      ...PHONE,
      range: range('V3', 'V8'),
      kicker: KICKER,
      aspect: 0.78,
      stamp: 'none',
    });
    const plate = layout.plate;
    if (!plate) {
      throw new Error('no plate');
    }
    expect(layout.fadeFrom).toBeGreaterThan(plate.top);
    expect(layout.fadeTo).toBe(plate.top + plate.height);
    expect(layout.height).toBeGreaterThan(layout.fadeTo);
  });

  it('gives the range the whole width without a plate', () => {
    const layout = layoutPlaylistPageHeader({
      ...PHONE,
      range: range('V3', 'V8'),
      kicker: KICKER,
      aspect: null,
      stamp: 'none',
    });
    expect(layout.plate).toBeNull();
    expect(layout.lockupWidth).toBe(PHONE.width - PAGE_HEADER_MARGIN * 2);
  });

  it('draws no plate when the screen leaves it no real room', () => {
    const layout = layoutPlaylistPageHeader({
      width: 200,
      topInset: 20,
      range: range('V3', 'V8'),
      kicker: KICKER,
      aspect: 2,
      stamp: 'face',
    });
    expect(layout.plate).toBeNull();
    for (const line of layout.lines) {
      expect(textWidth(line, layout.fontSize)).toBeLessThanOrEqual(layout.lockupWidth);
    }
  });
});
