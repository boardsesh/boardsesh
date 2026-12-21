/**
 * Builds a live snapshot category the way slice 3 will: score events folded
 * by `@boardsesh/comp-scoring`, ids swapped for uuids. Fixture ids already
 * are uuids, so the swap is a rename. Throws on any event the fold rejects,
 * so a typo in a fixture script fails loudly instead of drawing a wrong TV.
 */
import { foldCategory, type CategoryStatus, type FoldScoreEvent, type RungState } from '@boardsesh/comp-scoring';
import type { CompLiveCategory, CompPublicCategory, CompPublicRung } from '../snapshot-types';

export interface FixtureRung {
  uuid: string;
  gradeLabel: string;
  climbName: string;
  frames: string;
  mirrored: boolean;
}

export interface FixtureEntrant {
  uuid: string;
  divisionUuid: string;
  screenName: string | null;
  status: 'registered' | 'checked_in' | 'no_show' | 'withdrawn';
}

export interface FixtureCategory {
  uuid: string;
  name: string;
  angle: number;
  lives: number;
  position: number;
  plannedStartAt: string;
  divisions: { uuid: string; name: string; startRungPosition: number }[];
  /** Ladder positions 1..n in order. */
  rungs: FixtureRung[];
  /** Running order is the array order, from 1. */
  entrants: FixtureEntrant[];
}

export interface FixtureRun {
  status: CategoryStatus;
  /** Rungs before this position are done. Null when no rung has been lit. */
  reachedPosition: number | null;
  /** Whether the rung at `reachedPosition` is still live (false once the host closed it). */
  reachedIsLive: boolean;
  /**
   * Goes per entrant uuid, one segment per ladder position split by `|`:
   * `T` top, `F` fall, `W` withdraw. `||FT|T` = waits two climbs, falls then
   * tops climb 3, tops climb 4.
   */
  goes: Record<string, string>;
  estimatedStartAt: string | null;
}

function rungState(position: number, run: FixtureRun): RungState {
  if (run.reachedPosition === null || position > run.reachedPosition) {
    return 'pending';
  }
  if (position < run.reachedPosition) {
    return 'done';
  }
  return run.reachedIsLive ? 'live' : 'done';
}

const EVENT_KINDS: Record<string, FoldScoreEvent['kind']> = { T: 'top', F: 'fall', W: 'withdraw' };

function scoreEvents(category: FixtureCategory, run: FixtureRun, firstSeq: number): FoldScoreEvent[] {
  const events: FoldScoreEvent[] = [];
  const segmentsByEntrant = new Map(
    category.entrants.map((entrant) => [entrant.uuid, (run.goes[entrant.uuid] ?? '').split('|')]),
  );
  category.rungs.forEach((rung, rungIndex) => {
    for (const entrant of category.entrants) {
      for (const letter of segmentsByEntrant.get(entrant.uuid)?.[rungIndex] ?? '') {
        const seq = firstSeq + events.length;
        events.push({
          id: `${category.uuid}-event-${seq}`,
          categoryId: category.uuid,
          seq,
          kind: EVENT_KINDS[letter] ?? letter,
          entrantId: entrant.uuid,
          rungId: rung.uuid,
          targetEventId: null,
        });
      }
    }
  });
  return events;
}

export function simulateFixtureCategory(
  category: FixtureCategory,
  run: FixtureRun,
): { publicCategory: CompPublicCategory; live: CompLiveCategory; lastSeq: number | null } {
  const rungs = category.rungs.map((rung, index) => ({ ...rung, position: index + 1 }));
  const state = foldCategory(
    { id: category.uuid, lives: category.lives, status: run.status },
    category.divisions.map((division) => ({ ...division, id: division.uuid, categoryId: category.uuid })),
    rungs.map((rung) => ({
      id: rung.uuid,
      categoryId: category.uuid,
      position: rung.position,
      spareOfRungId: null,
      state: rungState(rung.position, run),
    })),
    category.entrants.map((entrant, index) => ({
      id: entrant.uuid,
      categoryId: category.uuid,
      divisionId: entrant.divisionUuid,
      runningOrder: index + 1,
      status: entrant.status,
    })),
    scoreEvents(category, run, 1),
  );
  if (state.rejected.length > 0) {
    throw new Error(`Fixture ${category.name} has rejected events: ${JSON.stringify(state.rejected)}`);
  }

  const revealedRungs: CompPublicRung[] = rungs
    .map((rung) => ({ ...rung, state: rungState(rung.position, run), climbUuid: `${rung.uuid}-climb` }))
    .filter((rung) => rung.state === 'live' || rung.state === 'done')
    .map(({ uuid, position, climbUuid, mirrored, gradeLabel, state: revealedState, climbName, frames }) => ({
      uuid,
      position,
      climbUuid,
      mirrored,
      gradeLabel,
      state: revealedState,
      climbName,
      frames,
    }));

  const publicCategory: CompPublicCategory = {
    uuid: category.uuid,
    name: category.name,
    angle: category.angle,
    lives: category.lives,
    format: 'ladder_knockout',
    status: run.status,
    position: category.position,
    plannedStartAt: category.plannedStartAt,
    divisions: category.divisions.map((division, index) => ({ ...division, position: index + 1 })),
    revealedRungs,
    entrants: category.entrants.map((entrant, index) => ({ ...entrant, runningOrder: index + 1 })),
  };

  const live: CompLiveCategory = {
    categoryUuid: category.uuid,
    status: run.status,
    revision: 1,
    lastSeq: state.lastSeq,
    // The public stream never carries the host's console state.
    hostPrompt: null,
    lastUndoableEventId: null,
    liveRung: state.liveRung && {
      rungUuid: state.liveRung.rungId,
      position: state.liveRung.position,
      inCount: state.liveRung.inCount,
      throughCount: state.liveRung.throughCount,
      complete: state.liveRung.complete,
      hasNextRung: state.liveRung.hasNextRung,
    },
    upNow: state.upNow,
    upNext: state.upNext,
    entrants: state.entrants.map((entrant) => ({
      entrantUuid: entrant.entrantId,
      status: entrant.status,
      livesLeft: entrant.livesLeft,
      outRungUuid: entrant.outRungId,
      outReason: entrant.outReason,
      goesOnLiveRung: entrant.goesOnLiveRung,
      highestToppedPosition: entrant.highestToppedPosition,
    })),
    standings: state.standings.map((division) => ({
      divisionUuid: division.divisionId,
      rows: division.rows.map((row) => ({
        entrantUuid: row.entrantId,
        place: row.place,
        sharedPlace: row.sharedPlace,
        status: row.status,
        highestToppedPosition: row.highestToppedPosition,
        goesOnToppedRungs: row.goesOnToppedRungs,
      })),
    })),
    estimatedStartAt: run.estimatedStartAt,
  };

  return { publicCategory, live, lastSeq: state.lastSeq };
}
