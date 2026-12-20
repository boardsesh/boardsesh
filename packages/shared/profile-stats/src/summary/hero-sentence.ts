import type { ProfileGradeRef, ProfilePerspective } from './facts';
import type { ResolvedProfileScope } from './scope';
import type { ProfileTotals } from './totals';

// The sentence at the top of the Profile ("14 sends in 6 sessions in December"),
// as an i18n key plus its parameters, never as text: each client formats the
// month in its own locale and the grade in the climber's grade format.

/**
 * - `month` / `year` / `allTime`: sends in the period the summary covers.
 * - `soFar`: the requested month or year had no send, so the summary fell back
 *   to all time ("Nothing sent in December yet. 540 sends so far"). Once that
 *   month or year is over the line drops "yet" (`heroPeriodIsOver`).
 * - `none`: no send ever on the chosen board, attempts or not.
 */
export type HeroSentenceKind = 'month' | 'year' | 'allTime' | 'soFar' | 'none';

/**
 * `hero.<perspective>.<kind>`. `self` is the climber's own profile (second
 * person), `other` someone else's (third person). A kind with sends but no
 * graded send gets the `Ungraded` variant, which has no hardest grade.
 */
export type HeroSentenceKey =
  | `hero.${ProfilePerspective}.${HeroSentenceKind}`
  | `hero.${ProfilePerspective}.${Exclude<HeroSentenceKind, 'none'>}Ungraded`;

export type HeroSentenceParams = {
  /** Distinct climbs sent in what the summary covers. */
  sends: number;
  /** Sessions in what the summary covers (`totals.sessions`), attempt-only ones included. */
  sessions: number;
  /** Local days with any tick in what the summary covers (`totals.climbingDays`). */
  climbingDays: number;
  /** `YYYY-MM`: the summary's month, or for `soFar` the month that had no send. */
  month: string | null;
  /** The summary's year, or for `soFar` the year that had no send. */
  year: number | null;
  hardest: ProfileGradeRef | null;
};

export type HeroSentence = {
  key: HeroSentenceKey;
  params: HeroSentenceParams;
};

type BuildHeroSentenceInput = {
  scope: ResolvedProfileScope;
  totals: Pick<ProfileTotals, 'sends' | 'sessions' | 'climbingDays' | 'hardest'>;
  perspective: ProfilePerspective;
};

function sentenceKind(scope: ResolvedProfileScope, sends: number): HeroSentenceKind {
  if (sends === 0) {
    return 'none';
  }
  if (scope.fellBackToAllTime) {
    return 'soFar';
  }
  return scope.period;
}

/**
 * Whether the month or year a sentence names is over, read against the
 * viewer's current month (`YYYY-MM`). A finished period can get no more sends,
 * so its empty line must not say "yet". The sentence stays a key plus params
 * (no new key on the wire): installed apps keep reading what the server sends,
 * and each client decides against its own clock. No month or year, or no
 * clock, reads as not over.
 */
export function heroPeriodIsOver(
  { month, year }: Pick<HeroSentenceParams, 'month' | 'year'>,
  currentMonth: string | null,
): boolean {
  if (!currentMonth) {
    return false;
  }
  if (month) {
    return month < currentMonth;
  }
  return year !== null && year < Number(currentMonth.slice(0, 4));
}

export function buildHeroSentence({ scope, totals, perspective }: BuildHeroSentenceInput): HeroSentence {
  const kind = sentenceKind(scope, totals.sends);
  const params: HeroSentenceParams = {
    sends: totals.sends,
    sessions: totals.sessions,
    climbingDays: totals.climbingDays,
    month: kind === 'soFar' ? scope.requestedMonth : scope.month,
    year: kind === 'soFar' ? scope.requestedYear : scope.year,
    hardest: totals.sends === 0 ? null : totals.hardest,
  };
  if (kind === 'none') {
    return { key: `hero.${perspective}.none`, params };
  }
  return { key: params.hardest ? `hero.${perspective}.${kind}` : `hero.${perspective}.${kind}Ungraded`, params };
}
