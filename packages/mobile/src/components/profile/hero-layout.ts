// Layout rules for the Profile hero that depend on the climber's text size.

/**
 * From this system font scale the hero's three numbers stack one per row instead of sharing a
 * line: in three columns their labels break mid-word ("Sessio / ns"). The same step the climb
 * list wraps names at (`climbRowNameLines`) and workout rows stack at (`workoutRowStacks`).
 */
const STATS_STACK_FONT_SCALE = 1.3;

export function heroStatsStack(fontScale: number): boolean {
  return fontScale >= STATS_STACK_FONT_SCALE;
}
