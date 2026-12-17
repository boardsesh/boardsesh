/**
 * The playlist page's header (Discover round 5, "H1"): no square cover. The
 * grade gradient runs full bleed behind the status bar and the toolbar; the
 * kicker and the big range sit top-left under the toolbar, the stamp under the
 * range, and the climb stands straight on the right. The gradient fades into the
 * page under the plate, and the title starts below the fade. Pure, so the
 * geometry unit-tests.
 *
 * The plate is sized from the screen's width as well as its slot: a text
 * column wide enough for the widest grade, the kicker and the stamp comes
 * first, and a board too wide for what is left (Tension Board 2's 16x12, a
 * spray-wall photo) shrinks, keeping its shape and standing on the same foot.
 */
import {
  KICKER_LETTER_SPACING,
  heavyTextWidth,
  kickerLineHeight,
  rangeLetterSpacing,
  rangeLineHeight,
  type GradeCoverPlate,
  type GradeCoverRange,
} from './playlist-grade-cover-layout';

/** From the screen's sides to the range and the plate. */
export const PAGE_HEADER_MARGIN = 16;
/** The kicker ("KILTER 40°"). */
export const PAGE_HEADER_KICKER = 13;
/** Below the status bar: the native toolbar's buttons end about 48pt under the inset. */
export const PAGE_HEADER_TOOLBAR = 56;
/** The range's sizes, largest first. */
export const PAGE_HEADER_LADDER = [96, 84, 72, 66, 54, 44] as const;
/**
 * The plate's slot, and its largest height. With the toolbar it puts the title
 * near 365pt on a 402pt phone. A plate shrunk to fit the width stands on the
 * slot's foot, so the title stays here whatever board lands.
 */
export const PAGE_HEADER_PLATE_HEIGHT = 236;
/** Below this height a shrunk plate is too small to read a climb on: no plate. */
const MIN_PLATE_HEIGHT = 64;
/** The plate's board when its climb hasn't resolved yet: a 7x10 Homewall's shape. */
export const PAGE_HEADER_DEFAULT_ASPECT = 0.78;
/** Between the range and the plate. */
const RANGE_PLATE_GAP = 14;
/** The widest grade any board prints ("8A+" in Font; "V14" is a hair narrower). */
const WIDEST_GRADE = '8A+';
/**
 * The column always holds the widest grade at the ladder's smallest size, so a
 * stacked range (each line one grade) or a single grade fits without the
 * text's shrink-to-fit guard.
 */
export const PAGE_HEADER_RANGE_MIN_WIDTH = Math.ceil(
  heavyTextWidth(
    WIDEST_GRADE,
    PAGE_HEADER_LADDER[PAGE_HEADER_LADDER.length - 1],
    rangeLetterSpacing(PAGE_HEADER_LADDER[PAGE_HEADER_LADDER.length - 1]),
  ),
);
/** Which stamp the page draws: none, the save count alone (your list), or face, name and count. */
export type PageHeaderStamp = 'none' | 'count' | 'face';
/**
 * The column the stamp needs. Count only: the capsule at its largest text size
 * (padding 10 + icon 14 + 5 + "1.2k" 45 + 11). With a face: the 22pt face, the
 * dot and the count at their largest text size (about 124pt), plus room for a
 * short name at the default size; a longer name truncates, it never runs on.
 */
export const PAGE_HEADER_STAMP_MIN_WIDTH: Readonly<Record<PageHeaderStamp, number>> = {
  none: 0,
  count: 88,
  face: 132,
};
/** The stamp's capsule, and the gap above it. */
export const PAGE_HEADER_STAMP_HEIGHT = 28;
const STAMP_GAP = 12;
/** Below the plate, before the title. */
const FOOT = 6;
/**
 * How far down the plate the type and the stamp may reach, as a share of its
 * height; the fade into the page starts there, so they always sit on the solid
 * gradient (white type never meets the light-mode wash).
 */
const TYPE_REACH = 0.65;
const FADE_FROM = TYPE_REACH;

export type PageHeaderLayoutInput = {
  /** The screen's width. */
  width: number;
  /** The status bar's height (the safe area's top). */
  topInset: number;
  /** Smart lists use an emoji instead of a range. */
  range: GradeCoverRange | null;
  /** "KILTER 40°", as drawn: the column holds it on one line. */
  kicker: string;
  /** The plate's board, width over height; null draws no plate. */
  aspect: number | null;
  stamp: PageHeaderStamp;
};

export type PageHeaderLayout = {
  fontSize: number;
  lines: readonly string[];
  /** The lockup's top-left (the kicker's first line). */
  lockupTop: number;
  lockupLeft: number;
  /** The text column's width: the kicker, the range and the stamp keep inside it, clear of the plate. */
  lockupWidth: number;
  plate: GradeCoverPlate | null;
  stampTop: number;
  /** The fade from the gradient to the page background, top to bottom. */
  fadeFrom: number;
  fadeTo: number;
  /** The header's whole height: the title starts here. */
  height: number;
};

type Candidate = { fontSize: number; lines: readonly string[] };

const lockupHeight = ({ fontSize, lines }: Candidate) =>
  kickerLineHeight(PAGE_HEADER_KICKER) + rangeLineHeight(fontSize) * lines.length;
const lockupWidth = ({ fontSize, lines }: Candidate) =>
  Math.max(...lines.map((line) => heavyTextWidth(line, fontSize, rangeLetterSpacing(fontSize))));

/** The column the kicker, the widest grade and the stamp need, side by side with the plate. */
export function pageHeaderMinColumn(kicker: string, stamp: PageHeaderStamp): number {
  return Math.max(
    PAGE_HEADER_RANGE_MIN_WIDTH,
    Math.ceil(heavyTextWidth(kicker, PAGE_HEADER_KICKER, KICKER_LETTER_SPACING)),
    PAGE_HEADER_STAMP_MIN_WIDTH[stamp],
  );
}

/**
 * The plate first takes its slot's full height. When that would leave the text
 * column narrower than {@link pageHeaderMinColumn}, it shrinks to the width
 * left, keeping its board's shape, right-aligned and standing on the slot's
 * foot; too small to read, it goes. The range then takes the largest size that
 * fits the column, on one line or stacked (low over high), with the stamp under
 * it, all on the solid part of the gradient. The header's height never depends
 * on the board, so the title doesn't move when the climb lands.
 */
export function layoutPlaylistPageHeader({
  width,
  topInset,
  range,
  kicker,
  aspect,
  stamp,
}: PageHeaderLayoutInput): PageHeaderLayout {
  const top = topInset + PAGE_HEADER_TOOLBAR;
  const slotTop = top + 4;
  const slotHeight = PAGE_HEADER_PLATE_HEIGHT;
  const slotBottom = slotTop + slotHeight;
  const fullWidth = width - PAGE_HEADER_MARGIN * 2;
  const plateAspect = aspect && aspect > 0 ? aspect : null;
  const widthForPlate = fullWidth - RANGE_PLATE_GAP - pageHeaderMinColumn(kicker, stamp);
  const plateHeight = plateAspect ? Math.min(slotHeight, Math.max(0, widthForPlate) / plateAspect) : 0;
  const plate: GradeCoverPlate | null =
    plateAspect && plateHeight >= MIN_PLATE_HEIGHT
      ? {
          left: width - PAGE_HEADER_MARGIN - plateHeight * plateAspect,
          top: slotBottom - plateHeight,
          width: plateHeight * plateAspect,
          height: plateHeight,
        }
      : null;
  const room = plate ? plate.left - PAGE_HEADER_MARGIN - RANGE_PLATE_GAP : fullWidth;
  const reach = slotTop + slotHeight * TYPE_REACH;
  const stampSpace = stamp !== 'none' ? STAMP_GAP + PAGE_HEADER_STAMP_HEIGHT : 0;

  const pick = range
    ? fitRange(range, room, reach - slotTop - stampSpace)
    : { fontSize: Math.max(1, Math.min(PAGE_HEADER_LADDER[0], Math.floor(room * 0.76))), lines: [] };

  return {
    fontSize: pick.fontSize,
    lines: pick.lines,
    lockupTop: slotTop,
    lockupLeft: PAGE_HEADER_MARGIN,
    lockupWidth: Math.max(0, room),
    plate,
    stampTop: slotTop + lockupHeight(pick) + STAMP_GAP,
    fadeFrom: slotTop + slotHeight * FADE_FROM,
    fadeTo: slotBottom,
    height: slotBottom + FOOT,
  };
}

function fitRange(range: GradeCoverRange, room: number, availableHeight: number): Candidate {
  const oneLine: Candidate[] = PAGE_HEADER_LADDER.map((fontSize) => ({ fontSize, lines: [range.line] }));
  const stacked: Candidate[] = range.stacked
    ? PAGE_HEADER_LADDER.map((fontSize) => ({ fontSize, lines: range.stacked ?? [] }))
    : [];
  const fits = (candidate: Candidate) => lockupWidth(candidate) <= room && lockupHeight(candidate) <= availableHeight;
  // The largest that fits; one line wins a tie. The column always holds the
  // smallest size (stacked, or the one grade), so the fallback is a guard only.
  return (
    [...oneLine, ...stacked].filter(fits).sort((first, second) => second.fontSize - first.fontSize)[0] ??
    stacked[stacked.length - 1] ??
    oneLine[oneLine.length - 1]
  );
}
