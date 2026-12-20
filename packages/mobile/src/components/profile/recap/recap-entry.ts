import { isYearRecapSoFar, type ProfileRecap, type ProfileSummary } from '@boardsesh/profile-stats';
import type { useProfileFormat } from '../use-profile-format';

/** A month's recap, short or full, always that month's own sends: "Play your November recap". */
export type MonthRecapEntry = { kind: 'month'; month: string };

/**
 * What the hero's recap link opens: a month's recap, a year's ("Play your 2026"), or, for a
 * year too thin to have one, the logbook import on the climber's board.
 */
export type RecapEntry =
  | MonthRecapEntry
  | { kind: 'year'; year: number; soFar: boolean }
  | { kind: 'yearImport'; year: number; boardType: string };

/**
 * What the hero's "Play your December recap" link opens, or null to hide it: your own profile
 * only (the recap and its share card are the owner's), only when there is a recap with a send,
 * and not while the previous scope's numbers stand in for one still loading (the link would name
 * a recap the player is not about to play).
 */
export function recapEntryOf(
  recap: Pick<ProfileRecap, 'month' | 'totals'> | null,
  perspective: 'self' | 'other',
  { stale = false }: { stale?: boolean } = {},
): MonthRecapEntry | null {
  if (stale || perspective !== 'self' || !recap || recap.totals.sends === 0) {
    return null;
  }
  return { kind: 'month', month: recap.month };
}

export type HeroRecapEntryInput = {
  summary: Pick<ProfileSummary, 'recap' | 'yearRecap'>;
  perspective: 'self' | 'other';
  stale: boolean;
  /** The viewer's local date, `YYYY-MM-DD`: a running year reads "so far" before December. */
  today: string | null;
  /** The board the logbook import would open on, or null when it has nothing to offer. */
  importBoard: string | null;
};

/**
 * The hero's link for the scope on screen. A year with a recap plays that year; a year under the
 * recap's send count offers the logbook import instead, when there is one to offer; anything
 * else plays the month the Profile focuses on, as before.
 */
export function heroRecapEntryOf({
  summary,
  perspective,
  stale,
  today,
  importBoard,
}: HeroRecapEntryInput): RecapEntry | null {
  const month = recapEntryOf(summary.recap, perspective, { stale });
  const { yearRecap } = summary;
  if (stale || perspective !== 'self' || !yearRecap || today === null) {
    return month;
  }
  if (yearRecap.status === 'ready') {
    return { kind: 'year', year: yearRecap.year, soFar: isYearRecapSoFar(yearRecap.year, today) };
  }
  return importBoard ? { kind: 'yearImport', year: yearRecap.year, boardType: importBoard } : month;
}

/**
 * The hero's recap link, in words. A month always names itself, short or full, finished or still
 * running. Each key is a literal so the catalog scan sees it.
 */
export function recapLinkLabel(
  entry: RecapEntry,
  t: ReturnType<typeof useProfileFormat>['t'],
  monthName: (month: string) => string,
): string {
  switch (entry.kind) {
    case 'month':
      return t('mobile.profileSummary.recap.playMonth', { month: monthName(entry.month) });
    case 'year':
      return entry.soFar
        ? t('mobile.profileSummary.yearRecap.playYearSoFar', { year: entry.year })
        : t('mobile.profileSummary.yearRecap.playYear', { year: entry.year });
    case 'yearImport':
      return t('mobile.profileSummary.yearRecap.importLink', { year: entry.year });
  }
}
