/** Podiums and schedule rows: the screens between and after categories. */
import { entrantLabel, gradeAtPosition, parseTime, type CategoryIndex } from './comp-lookup';
import type { CompNextCategory, CompPodium, CompPodiumPlace, CompScheduleRow } from './screen-model-types';
import type { CompPublicEntrant } from './snapshot-types';

const PODIUM_SIZE = 3;
const RUNNERS_UP_SHOWN = 3;

/** One podium per division: the top three, then the next three. */
export function buildCompPodiums(index: CategoryIndex): CompPodium[] {
  return index.divisions.map((division) => {
    const rows = index.live?.standings.find((standings) => standings.divisionUuid === division.uuid)?.rows ?? [];
    const places = rows.flatMap((row): CompPodiumPlace[] => {
      const entrant = index.entrantsByUuid.get(row.entrantUuid);
      if (!entrant || row.place === null) {
        return [];
      }
      return [
        {
          entrant: entrantLabel(entrant),
          place: row.place,
          sharedPlace: row.sharedPlace,
          gradeReached: gradeAtPosition(index.category, row.highestToppedPosition),
        },
      ];
    });
    return {
      divisionUuid: division.uuid,
      divisionName: division.name,
      top: places.slice(0, PODIUM_SIZE),
      rest: places.slice(PODIUM_SIZE, PODIUM_SIZE + RUNNERS_UP_SHOWN),
    };
  });
}

/** On the roster and expected to climb: no-shows and withdrawals left out. */
export function isOnRoster(entrant: CompPublicEntrant): boolean {
  return entrant.status === 'registered' || entrant.status === 'checked_in';
}

export function categoryStartAt(index: CategoryIndex): string | null {
  const estimated = index.live?.estimatedStartAt ?? null;
  if (parseTime(estimated) !== null) {
    return estimated;
  }
  return parseTime(index.category.plannedStartAt) === null ? null : index.category.plannedStartAt;
}

export function buildCompSchedule(indices: readonly CategoryIndex[]): CompScheduleRow[] {
  return indices.map((index) => {
    const roster = index.category.entrants.filter(isOnRoster);
    return {
      categoryUuid: index.category.uuid,
      name: index.category.name,
      angle: index.category.angle,
      status: index.category.status,
      startAt: categoryStartAt(index),
      entrantCount: roster.length,
      checkedInCount: roster.filter((entrant) => entrant.status === 'checked_in').length,
    };
  });
}

export function isCategoryDone(index: CategoryIndex): boolean {
  return index.category.status === 'finished' || index.category.status === 'published';
}

/** The first category in running order that has not run yet. */
export function nextCompCategory(indices: readonly CategoryIndex[]): CompNextCategory | null {
  const next = indices.find(
    (index) => !isCategoryDone(index) && index.category.status !== 'live' && index.category.status !== 'paused',
  );
  return next ? { name: next.category.name, angle: next.category.angle, startAt: categoryStartAt(next) } : null;
}
