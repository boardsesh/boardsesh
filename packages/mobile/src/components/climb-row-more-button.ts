import { spacing } from '../theme/tokens';
import { MIN_TOUCH_TARGET } from '../theme/touch-target';

// The climb row's trailing ⋮: one geometry for the row, its menu button, the
// settings preview and the large-text name budget.

export const MORE_BUTTON_GLYPH_SIZE = 20;
export const MORE_BUTTON_SIZE = MIN_TOUCH_TARGET;

/**
 * How far the target reaches into the row's trailing gutter, so the glyph's edge
 * sits on the 16pt margin like the thumbnail on the leading side. Only the empty
 * half of the target overlaps padding.
 */
export const MORE_BUTTON_GUTTER_PULL = Math.min(spacing[4], (MORE_BUTTON_SIZE - MORE_BUTTON_GLYPH_SIZE) / 2);

/** What the ⋮ takes from the row's other columns: its box past the gutter, and the column gap before it. */
export const MORE_BUTTON_ROW_SHARE = MORE_BUTTON_SIZE - MORE_BUTTON_GUTTER_PULL + spacing[3];
