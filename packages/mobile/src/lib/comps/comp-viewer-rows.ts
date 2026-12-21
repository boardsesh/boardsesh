import type {
  CompCategory,
  CompEntrant,
  CompLiveCategory,
  CompLiveEntrant,
  CompRevealedRung,
} from '@boardsesh/graphql/operations';
import type { CompEntrantName, CompLives, CompViewerDivision, CompViewerRow } from './comp-viewer-types';

// Per-division rows for the climber's comp screens (epic #8916, slice 7). The
// lookups are built once per snapshot, so every row is O(1).

/** Lookups for one category, built once per model. */
export type CategoryIndex = {
  category: CompCategory;
  live: CompLiveCategory | null;
  entrants: ReadonlyMap<string, CompEntrant>;
  liveEntrants: ReadonlyMap<string, CompLiveEntrant>;
  rungsByPosition: ReadonlyMap<number, CompRevealedRung>;
};

export function indexCategory(category: CompCategory, live: CompLiveCategory | null): CategoryIndex {
  return {
    category,
    live,
    entrants: new Map(category.entrants.map((entrant) => [entrant.uuid, entrant])),
    liveEntrants: new Map((live?.entrants ?? []).map((entrant) => [entrant.entrantUuid, entrant])),
    rungsByPosition: new Map(category.revealedRungs.map((rung) => [rung.position, rung])),
  };
}

/** A name as the server sent it. An entrant the public shape no longer lists still gets a stand-in. */
export function entrantName(index: CategoryIndex, entrantUuid: string): CompEntrantName {
  const entrant = index.entrants.get(entrantUuid);
  return {
    entrantUuid,
    screenName: entrant?.screenName ?? null,
    runningOrder: entrant?.runningOrder ?? 0,
  };
}

export function entrantLives(index: CategoryIndex, entrantUuid: string): CompLives {
  const total = index.category.lives;
  const live = index.liveEntrants.get(entrantUuid);
  return { left: Math.max(0, Math.min(total, live?.livesLeft ?? total)), total };
}

/** The grade of a climb everyone has seen, or null. */
export function gradeAt(index: CategoryIndex, position: number | null | undefined): string | null {
  if (position == null) {
    return null;
  }
  return index.rungsByPosition.get(position)?.gradeLabel ?? null;
}

const PODIUM_LAST_PLACE = 3;

function rowFor(
  index: CategoryIndex,
  entrantUuid: string,
  standing: { place?: number | null; sharedPlace: boolean } | null,
  viewerEntrants: ReadonlySet<string>,
): CompViewerRow {
  const live = index.liveEntrants.get(entrantUuid);
  const climbReached = live?.highestToppedPosition ?? null;
  return {
    entrant: entrantName(index, entrantUuid),
    lives: entrantLives(index, entrantUuid),
    status: live?.status ?? 'waiting',
    place: standing?.place ?? null,
    sharedPlace: standing?.sharedPlace ?? false,
    climbReached,
    gradeReached: gradeAt(index, climbReached),
    onMat: index.live?.upNow === entrantUuid,
    isViewer: viewerEntrants.has(entrantUuid),
  };
}

/**
 * One column per division, best first as the server ranks them. Before the
 * live snapshot has the category, the roster stands in, by running order.
 */
export function buildDivisions(index: CategoryIndex, viewerEntrants: ReadonlySet<string>): CompViewerDivision[] {
  const { category, live } = index;
  const standingsByDivision = new Map((live?.standings ?? []).map((standings) => [standings.divisionUuid, standings]));
  const liveRungPosition = live?.liveRung?.position ?? null;
  const started = category.status !== 'draft' && category.status !== 'ready';
  return [...category.divisions]
    .sort((a, b) => a.position - b.position)
    .map((division) => {
      const standings = standingsByDivision.get(division.uuid);
      const rows = standings
        ? standings.rows.map((row) => rowFor(index, row.entrantUuid, row, viewerEntrants))
        : category.entrants
            .filter((entrant) => entrant.divisionUuid === division.uuid)
            .map((entrant) => rowFor(index, entrant.uuid, null, viewerEntrants));
      const waitsForFirstClimb =
        division.startRungPosition > 1 && (!started || (liveRungPosition ?? 0) < division.startRungPosition);
      return {
        divisionUuid: division.uuid,
        name: division.name,
        stillInCount: rows.filter((row) => row.status === 'in' || row.status === 'through').length,
        rows,
        podium: rows.filter((row) => row.place != null && row.place <= PODIUM_LAST_PLACE),
        joinsAtClimb: waitsForFirstClimb ? division.startRungPosition : null,
      };
    });
}

/**
 * How many climbers still on the live climb go before this one, in the
 * server's order (`rotation` in `@boardsesh/comp-scoring`): fewest goes on the
 * live climb first, then running order. The server's `upNow` and `upNext` say
 * it outright for the next three; past them the same order is worked out
 * here. Null when the climber is not in the rotation.
 */
export function turnsBefore(index: CategoryIndex, entrantUuid: string): number | null {
  const live = index.live;
  if (!live?.upNow) {
    return null;
  }
  if (live.upNow === entrantUuid) {
    return 0;
  }
  const nextIndex = live.upNext.indexOf(entrantUuid);
  if (nextIndex >= 0) {
    return nextIndex + 1;
  }
  const rotation = live.entrants
    .filter((entrant) => entrant.status === 'in')
    .map((entrant) => ({
      uuid: entrant.entrantUuid,
      goes: entrant.goesOnLiveRung,
      order: index.entrants.get(entrant.entrantUuid)?.runningOrder ?? 0,
    }))
    .sort((a, b) => a.goes - b.goes || a.order - b.order || a.uuid.localeCompare(b.uuid));
  const start = rotation.findIndex((entry) => entry.uuid === live.upNow);
  const mine = rotation.findIndex((entry) => entry.uuid === entrantUuid);
  if (start < 0 || mine < 0) {
    return null;
  }
  return (mine - start + rotation.length) % rotation.length;
}
