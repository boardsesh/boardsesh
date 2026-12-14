/**
 * Y-axis scale for charts whose values are counts (sends, attempts, points).
 *
 * Chart libraries pick their own range when left alone, and gifted-charts
 * picks badly for a short logbook: a top bar of 1 gets ten ticks of 0.1, and
 * a top bar of 3 gets rounded up to 10, which leaves the bars in the bottom
 * third of the plot. A count axis only ever needs whole-number ticks, and it
 * should stop at the first tick at or above the biggest value.
 */

export type CountAxisScale = {
  /** Value at the top of the plot: the last tick, never below `maxCount`. */
  maxValue: number;
  /** Distance between ticks. Always a whole number. */
  stepValue: number;
  /** Number of bands between ticks; `ticks.length - 1`. */
  noOfSections: number;
  /** Tick values from 0 up to `maxValue`, bottom first. */
  ticks: number[];
};

/** Five bands keep each tick label at least ~28px apart on a 142px plot. */
export const DEFAULT_MAX_COUNT_AXIS_SECTIONS = 5;

// Step lengths a reader can count along: 1, 2, 5 and 10 times a power of ten,
// plus 25 for ranges like 0..125. A 2.5 step is skipped below 10 because it
// would put fractions on the axis.
const STEP_MANTISSAS = [1, 2, 2.5, 5] as const;

function* niceSteps(): Generator<number> {
  for (let magnitude = 1; ; magnitude *= 10) {
    for (const mantissa of STEP_MANTISSAS) {
      const step = mantissa * magnitude;
      if (Number.isInteger(step)) {
        yield step;
      }
    }
  }
}

/**
 * Pick the smallest whole-number step that covers `maxCount` in at most
 * `maxSections` bands. A non-positive or non-finite `maxCount` is treated as 1,
 * so an empty chart still draws a 0..1 axis instead of a fractional one.
 */
export function buildCountAxisScale(
  maxCount: number,
  maxSections: number = DEFAULT_MAX_COUNT_AXIS_SECTIONS,
): CountAxisScale {
  const topCount = Number.isFinite(maxCount) && maxCount > 0 ? Math.ceil(maxCount) : 1;
  const sectionLimit = Math.max(1, Math.floor(maxSections));
  let stepValue = 1;
  for (const step of niceSteps()) {
    if (Math.ceil(topCount / step) <= sectionLimit) {
      stepValue = step;
      break;
    }
  }
  const noOfSections = Math.ceil(topCount / stepValue);
  const ticks = Array.from({ length: noOfSections + 1 }, (_, index) => index * stepValue);
  return { maxValue: noOfSections * stepValue, stepValue, noOfSections, ticks };
}
