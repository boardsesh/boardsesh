// Geometry for BottomActionBar, the bottom-pinned action style. The numbers are
// the ones the tick sheet's action row settled on (#5663), so every bottom bar
// in the app has the same button height and Dynamic Type cap.
import { glassSize } from '../theme/layout';

/** The standard 48pt control, not the 56pt hero: two big buttons at 56 outweigh what they finish. */
export const BOTTOM_ACTION_HEIGHT = glassSize.standard; // 48

/**
 * How far the labels grow with the OS text size. The buttons pass it as
 * `maxFontSizeMultiplier`, and `bottomActionHeight` stops growing at the same
 * point, so a label never outgrows its pinned height. 1.3 is the iOS `xxLarge`
 * step (21pt body).
 */
export const BOTTOM_ACTION_MAX_FONT_SCALE = 1.3;

/**
 * How much of BOTTOM_ACTION_HEIGHT is label rather than the native control's
 * own padding. Only the label grows with the OS text scale, so a scaled height
 * adds the growth of this one line and nothing else.
 */
export const BOTTOM_ACTION_LABEL_HEIGHT = 22;

/** The reserved error slot above the buttons: one `footnote` line. */
export const BOTTOM_ACTION_ERROR_SLOT_HEIGHT = 18;

/** On a tablet a screen-placed bar stops at the width of a readable column. */
export const BOTTOM_ACTION_SCREEN_MAX_WIDTH = 520;

/**
 * The buttons' height at a given OS text scale. Never below
 * BOTTOM_ACTION_HEIGHT, and never above its height at
 * BOTTOM_ACTION_MAX_FONT_SCALE, where the labels stop growing.
 *
 * The pin has to hold at every text scale: a button that only sometimes
 * carries a height would flip `Host`'s `matchContents` mid-life, and the axis
 * it stops measuring is the axis nothing else sizes. An iOS `body` line and a
 * Compose `bodyLarge` line differ by about 2pt per full step of scale; the
 * slack is padding, never a clipped label.
 */
export function bottomActionHeight(fontScale: number): number {
  const labelScale = Math.min(Math.max(1, fontScale), BOTTOM_ACTION_MAX_FONT_SCALE);
  return Math.round(BOTTOM_ACTION_HEIGHT + BOTTOM_ACTION_LABEL_HEIGHT * (labelScale - 1));
}
