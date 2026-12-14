import { isYearRecapSoFar, type ProfileRecap, type ProfileSummary, type RecapKind } from '@boardsesh/profile-stats';

/** A month's recap: "Play your December recap". */
export type MonthRecapEntry = { kind: RecapKind; month: string };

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
  recap: Pick<ProfileRecap, 'kind' | 'month' | 'totals'> | null,
  perspective: 'self' | 'other',
  { stale = false }: { stale?: boolean } = {},
): MonthRecapEntry | null {
  if (stale || perspective !== 'self' || !recap || recap.totals.sends === 0) {
    return null;
  }
  return { kind: recap.kind, month: recap.month };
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
