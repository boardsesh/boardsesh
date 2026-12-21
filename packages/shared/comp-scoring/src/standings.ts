import type { EntrantState, StandingRow } from './state-types';

export type RankableEntrant = Pick<
  EntrantState,
  'entrantId' | 'runningOrder' | 'status' | 'highestToppedRungId' | 'highestToppedPosition' | 'goesOnToppedRungs'
>;

/**
 * Negative when `left` ranks above `right`: highest rung topped first, then
 * fewest goes on the rungs they topped. Zero is a shared place.
 */
export function compareStanding(left: RankableEntrant, right: RankableEntrant): number {
  const leftHighest = left.highestToppedPosition ?? Number.NEGATIVE_INFINITY;
  const rightHighest = right.highestToppedPosition ?? Number.NEGATIVE_INFINITY;
  if (leftHighest !== rightHighest) {
    return leftHighest > rightHighest ? -1 : 1;
  }
  return left.goesOnToppedRungs - right.goesOnToppedRungs;
}

function compareRunningOrder(left: RankableEntrant, right: RankableEntrant): number {
  if (left.runningOrder !== right.runningOrder) {
    return left.runningOrder - right.runningOrder;
  }
  if (left.entrantId === right.entrantId) {
    return 0;
  }
  return left.entrantId < right.entrantId ? -1 : 1;
}

function toRow(entrant: RankableEntrant, place: number | null): StandingRow {
  return {
    entrantId: entrant.entrantId,
    place,
    sharedPlace: false,
    status: entrant.status,
    highestToppedRungId: entrant.highestToppedRungId,
    highestToppedPosition: entrant.highestToppedPosition,
    goesOnToppedRungs: entrant.goesOnToppedRungs,
  };
}

/**
 * Ranks one division with competition places (1, 2, =3, =3, 5). Entrants
 * still climbing are ranked on what they have topped so far, so places move
 * until the category ends. No-shows are unranked and listed last.
 */
export function rankEntrants(entrants: readonly RankableEntrant[]): StandingRow[] {
  const ranked = entrants
    .filter((entrant) => entrant.status !== 'no_show')
    .sort((left, right) => compareStanding(left, right) || compareRunningOrder(left, right));
  const rows: StandingRow[] = [];
  ranked.forEach((entrant, index) => {
    const previous = ranked[index - 1];
    const tiesPrevious = previous !== undefined && compareStanding(previous, entrant) === 0;
    const place = tiesPrevious ? (rows[index - 1].place ?? index + 1) : index + 1;
    const row = toRow(entrant, place);
    if (tiesPrevious) {
      row.sharedPlace = true;
      rows[index - 1].sharedPlace = true;
    }
    rows.push(row);
  });
  const unranked = entrants
    .filter((entrant) => entrant.status === 'no_show')
    .sort(compareRunningOrder)
    .map((entrant) => toRow(entrant, null));
  return [...rows, ...unranked];
}
