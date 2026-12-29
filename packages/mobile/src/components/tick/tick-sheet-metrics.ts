import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
// The one geometry module the create-tick sheet (LogAscentSheet/QuickTickBar)
// and the edit-tick sheet (LogbookEditSheet) both import.
//
// The rule these constants exist to enforce: the ROW owns the horizontal
// gutter. A child rendered inside a tick row must not add horizontal padding of
// its own — that is what produced the ragged 72 / 88 / 98pt left edge down the
// old sheets, where every picker brought its own inset and no two controls
// lined up. Two vertical seams, no exceptions: labels start at TICK_GUTTER,
// every control starts at TICK_CONTROL_ORIGIN.
import { spacing } from '../../theme/tokens';
import {
  BOTTOM_ACTION_ERROR_SLOT_HEIGHT,
  BOTTOM_ACTION_HEIGHT,
  BOTTOM_ACTION_LABEL_HEIGHT,
  BOTTOM_ACTION_MAX_FONT_SCALE,
  bottomActionHeight,
} from '../bottom-action-metrics';

/** The single horizontal gutter for every tick row, header and destructive row. */
export const TICK_GUTTER = spacing[4]; // 16

/** Minimum width of a row's label column. Not a fixed width — a longer
 *  translation grows the column and pushes nothing out of alignment, because the
 *  control seam is derived from this floor, not from the rendered text. */
export const TICK_LABEL_MIN_WIDTH = 56;

/** Gap between a row's label column and its control slot. */
export const TICK_LABEL_GAP = spacing[3]; // 12

/** The control seam: where every picker starts, and where a row's separator is
 *  inset to. 16 + 56 + 12 = 84. */
export const TICK_CONTROL_ORIGIN = TICK_GUTTER + TICK_LABEL_MIN_WIDTH + TICK_LABEL_GAP; // 84

/** Material's label floor and gap. Labels drop to the 14/20 `subheadline` there,
 *  and this pair keeps the same seam while leaving "My grade" room to fit:
 *  16 + 60 + 8 = 84. */
export const TICK_MATERIAL_LABEL_MIN_WIDTH = 60;
export const TICK_MATERIAL_LABEL_GAP = spacing[2]; // 8

/** The row beat. Every plain field row is this tall. */
export const TICK_ROW_HEIGHT = 56;

/** Rows holding a horizontal chip rail: a chip (44pt, 48dp on
 *  Android) plus 2x spacing[1] of rail padding, with room to spare. */
export const TICK_RAIL_ROW_HEIGHT = 60;

/** The angle row: a native slider needs more vertical room than a chip before
 *  its thumb crowds the hairlines above and below. */
export const TICK_ANGLE_ROW_HEIGHT = 64;

/** The folded Angle and Date summary on the Android create sheet: the 48dp
 *  Material touch target, and shorter than the two rows it stands in for. */
export const TICK_DETAILS_ROW_HEIGHT = 48;

/** Sheet header (grade identity bar + title + meta + close disc). */
export const TICK_HEADER_HEIGHT = 56;

// The pinned action row is a BottomActionBar; its geometry lives with the bar
// (bottom-action-metrics.ts). The tick names stay for the rows that line up
// with it, such as the rest timer's transport buttons.

/** The pinned action row's button height: the standard 48pt control. */
export const TICK_ACTION_HEIGHT = BOTTOM_ACTION_HEIGHT;

/** How far the action labels grow with the OS text size. */
export const TICK_ACTION_MAX_FONT_SCALE = BOTTOM_ACTION_MAX_FONT_SCALE;

/** How much of TICK_ACTION_HEIGHT is label rather than the control's own padding. */
export const TICK_ACTION_LABEL_HEIGHT = BOTTOM_ACTION_LABEL_HEIGHT;

/** The action row's button height at a given OS text scale. */
export const tickActionHeight = bottomActionHeight;

/** Always-reserved height of the action bar's error slot. */
export const TICK_ERROR_SLOT_HEIGHT = BOTTOM_ACTION_ERROR_SLOT_HEIGHT;

/** Trailing inset on a bleeding rail row, so the last chip stops short of the
 *  screen edge and the rail reads as scrollable rather than clipped. */
export const TICK_RAIL_TRAIL_INSET = spacing[6]; // 24

/** Above this OS text scale a tick row stacks (label above control) instead of
 *  sharing a line. Below it the two-seam layout holds. */
export const TICK_STACK_FONT_SCALE = 1.3;

/** The tries rail always offers at least this many chips, so the common range
 *  is one tap even before the climber has entered a higher count. */
export const TICK_COUNT_RAIL_MIN_CHIPS = 15;

/** Standard medium/large on iOS and web. Both forms scroll beneath their
 * pinned action row; settling on large is still the keyboard expansion path.
 * Android keeps its measured content-fitting contract (`androidContentSized`). */
export const CREATE_TICK_SNAP_POINTS = MEDIUM_LARGE_SNAP_POINTS;
export const EDIT_TICK_SNAP_POINTS = MEDIUM_LARGE_SNAP_POINTS;
