import type { ProfileRecap, RecapKind } from '@boardsesh/profile-stats';

export type RecapEntry = { kind: RecapKind; month: string };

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
): RecapEntry | null {
  if (stale || perspective !== 'self' || !recap || recap.totals.sends === 0) {
    return null;
  }
  return { kind: recap.kind, month: recap.month };
}
