import { GRADE_CHIP_HEIGHT } from './GradeChip';

/** A chip rail's height at the default text size, on every platform. */
export const GRADE_RAIL_HEIGHT = 52;
/** What the chip's touch target leaves of the rail, so a taller target never makes the rail taller. */
export const GRADE_RAIL_VERTICAL_PADDING = (GRADE_RAIL_HEIGHT - GRADE_CHIP_HEIGHT) / 2;
