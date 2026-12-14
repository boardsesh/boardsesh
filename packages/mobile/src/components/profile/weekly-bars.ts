import { barShare } from './bar-scale';
import type { ProfileConsistency, ProfileWeekEntry } from '@boardsesh/profile-stats';

export type WeekBar = {
  weekStart: string;
  sends: number;
  /** 0 to 1 of the busiest week. Zero for a week with no send: it draws as a stub. */
  share: number;
  isCurrent: boolean;
  /** `YYYY-MM` when this is the first bar of a month (the first bar always is), else null. */
  monthLabel: string | null;
};

/** One send is still a visible bar next to a busy week. */
export const WEEK_BAR_MIN_SHARE = 0.12;

export function buildWeekBars(weeks: readonly ProfileWeekEntry[]): { bars: WeekBar[]; max: number } {
  const max = weeks.reduce((best, week) => Math.max(best, week.sends), 0);
  const bars = weeks.map((week, index): WeekBar => {
    const month = week.weekStart.slice(0, 7);
    const previousMonth = index > 0 ? weeks[index - 1].weekStart.slice(0, 7) : null;
    return {
      weekStart: week.weekStart,
      sends: week.sends,
      share: barShare(week.sends, max, WEEK_BAR_MIN_SHARE),
      isCurrent: index === weeks.length - 1,
      monthLabel: month === previousMonth ? null : month,
    };
  });
  return { bars, max };
}

export type ConsistencyLine = 'none' | 'back' | 'one' | 'many';

/**
 * Which caption the weeks get. Zero or one active week never reads "1 of the last 12":
 * that frames a returning climber as a failure.
 */
export function consistencyLine(
  consistency: ProfileConsistency,
  weeks: readonly Pick<ProfileWeekEntry, 'climbingDays'>[],
): ConsistencyLine {
  if (consistency.activeWeeks <= 0) {
    return 'none';
  }
  if (consistency.activeWeeks === 1) {
    const current = weeks[weeks.length - 1];
    return current && current.climbingDays > 0 ? 'back' : 'one';
  }
  return 'many';
}
