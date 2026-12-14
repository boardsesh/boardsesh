import type { HeroSentence, ProfileSummary } from '@boardsesh/profile-stats';

// Types the views need on top of `ProfileSummary` while the builders PR (#8684) adds
// `weekSeries`, `consistency` and the `sessions` / `climbingDays` hero params. They match
// the names the reviewer is adding; once that lands these aliases collapse into
// `ProfileSummary`.

/** One of the trailing 12 weeks, oldest first, the last entry being the current week. */
export type WeekVolume = {
  /** Local Monday of the week, `YYYY-MM-DD`. */
  weekStart: string;
  sends: number;
  ticks: number;
  sessions: number;
  climbingDays: number;
};

export type ProfileConsistency = { activeWeeks: number; totalWeeks: number };

export type VolumeHeroSentence = {
  key: HeroSentence['key'];
  params: HeroSentence['params'] & { sessions: number; climbingDays: number };
};

export type ProfileSummaryData = Omit<ProfileSummary, 'hero'> & {
  hero: VolumeHeroSentence;
  weekSeries: WeekVolume[];
  consistency: ProfileConsistency;
};
