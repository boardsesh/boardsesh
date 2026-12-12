/**
 * The playlist page's header (Discover round 5, "H1"): no square cover. The
 * grade gradient runs full bleed behind the status bar and the toolbar; the
 * kicker and the big range sit top-left under the toolbar, the stamp under the
 * range, and the climb stands straight on the right. The gradient fades into the
 * page under the plate, and the title starts below the fade. Pure, so the
 * geometry unit-tests.
 */
import {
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
/** The plate's height. With the toolbar it puts the title near 365pt on a 402pt phone. */
export const PAGE_HEADER_PLATE_HEIGHT = 236;
/** The plate's board when its climb hasn't resolved yet: a 7x10 Homewall's shape. */
export const PAGE_HEADER_DEFAULT_ASPECT = 0.78;
/** Between the range and the plate. */
const RANGE_PLATE_GAP = 14;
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
  range: GradeCoverRange;
  /** The plate's board, width over height; null draws no plate. */
  aspect: number | null;
  hasStamp: boolean;
};

export type PageHeaderLayout = {
  fontSize: number;
  lines: readonly string[];
  /** The lockup's top-left (the kicker's first line). */
  lockupTop: number;
  lockupLeft: number;
  /** The room the range has, for its shrink-to-fit guard. */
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

/**
 * The range takes the largest size that fits beside the plate, on one line or
 * stacked (low over high), with the stamp under it, all on the solid part of
 * the gradient. The plate keeps its size and place whatever the range does, so
 * the title never moves when the climb lands.
 */
export function layoutPlaylistPageHeader({
  width,
  topInset,
  range,
  aspect,
  hasStamp,
}: PageHeaderLayoutInput): PageHeaderLayout {
  const top = topInset + PAGE_HEADER_TOOLBAR;
  const plateTop = top + 4;
  const plateHeight = PAGE_HEADER_PLATE_HEIGHT;
  const plateBottom = plateTop + plateHeight;
  const plateWidth = plateHeight * (aspect && aspect > 0 ? aspect : PAGE_HEADER_DEFAULT_ASPECT);
  const plateLeft = width - PAGE_HEADER_MARGIN - plateWidth;
  const room = aspect ? plateLeft - PAGE_HEADER_MARGIN - RANGE_PLATE_GAP : width - PAGE_HEADER_MARGIN * 2;
  const reach = plateTop + plateHeight * TYPE_REACH;
  const stampSpace = hasStamp ? STAMP_GAP + PAGE_HEADER_STAMP_HEIGHT : 0;

  const oneLine: Candidate[] = PAGE_HEADER_LADDER.map((fontSize) => ({ fontSize, lines: [range.line] }));
  const stacked: Candidate[] = range.stacked
    ? PAGE_HEADER_LADDER.map((fontSize) => ({ fontSize, lines: range.stacked ?? [] }))
    : [];
  const fits = (candidate: Candidate) =>
    lockupWidth(candidate) <= room && plateTop + lockupHeight(candidate) + stampSpace <= reach;
  // The largest that fits; one line wins a tie.
  const pick =
    [...oneLine, ...stacked].filter(fits).sort((first, second) => second.fontSize - first.fontSize)[0] ??
    stacked[stacked.length - 1] ??
    oneLine[oneLine.length - 1];

  return {
    fontSize: pick.fontSize,
    lines: pick.lines,
    lockupTop: plateTop,
    lockupLeft: PAGE_HEADER_MARGIN,
    lockupWidth: Math.max(0, room),
    plate: aspect ? { left: plateLeft, top: plateTop, width: plateWidth, height: plateHeight } : null,
    stampTop: plateTop + lockupHeight(pick) + STAMP_GAP,
    fadeFrom: plateTop + plateHeight * FADE_FROM,
    fadeTo: plateBottom,
    height: plateBottom + FOOT,
  };
}
