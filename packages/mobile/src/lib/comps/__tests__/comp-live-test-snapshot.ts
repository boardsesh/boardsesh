import { foldCategory, type CategoryState, type FoldRung, type FoldScoreEvent } from '@boardsesh/comp-scoring';
import type { CompCategory, CompLiveCategory, CompLiveSnapshot } from '@boardsesh/graphql/operations/comp-live';
import type { CompTap } from '../comp-score-outbox';

// A small stand-in for the server in the slice 6 tests: it folds a real
// ladder with `@boardsesh/comp-scoring` and maps the result to the snapshot
// shape the staff stream sends, ids as uuids.

export const COMP_UUID = 'comp-1';
export const CATEGORY_UUID = 'category-1';
export const LIVES = 3;

export const DIVISIONS = [
  { uuid: 'open', name: 'Open', startRungPosition: 1, position: 1 },
  { uuid: 'youth', name: 'Youth', startRungPosition: 3, position: 2 },
];

export const ENTRANTS: CompCategory['entrants'] = [
  { uuid: 'sam', divisionUuid: 'open', screenName: 'Sam', runningOrder: 1, status: 'checked_in' },
  { uuid: 'mia', divisionUuid: 'open', screenName: 'Mia', runningOrder: 2, status: 'checked_in' },
  { uuid: 'lee', divisionUuid: 'youth', screenName: 'Lee', runningOrder: 3, status: 'checked_in' },
  { uuid: 'ana', divisionUuid: 'open', screenName: 'Ana', runningOrder: 4, status: 'checked_in' },
  { uuid: 'tom', divisionUuid: 'youth', screenName: 'Tom', runningOrder: 5, status: 'no_show' },
  { uuid: 'jo', divisionUuid: 'open', screenName: 'Jo', runningOrder: 6, status: 'checked_in' },
];

export const RUNG_COUNT = 5;

export function rungId(position: number): string {
  return `r${position}`;
}

/** Rungs r1..r5 (and a spare for r2): below `livePosition` done, at it live, above pending. */
export function ladder(livePosition: number | null, swappedAt: number[] = []): FoldRung[] {
  const rungs: FoldRung[] = [];
  for (let position = 1; position <= RUNG_COUNT; position += 1) {
    let state: FoldRung['state'] = 'pending';
    if (livePosition !== null && position < livePosition) {
      state = 'done';
    } else if (position === livePosition) {
      state = swappedAt.includes(position) ? 'done' : 'live';
    }
    rungs.push({ id: rungId(position), categoryId: CATEGORY_UUID, position, spareOfRungId: null, state });
  }
  rungs.push({
    id: 'r2-spare',
    categoryId: CATEGORY_UUID,
    position: 2,
    spareOfRungId: 'r2',
    state: swappedAt.includes(2) && livePosition === 2 ? 'live' : 'pending',
  });
  return rungs;
}

/** Server-side event log: ids e1.., seqs 1.. unless the event brings its own id. */
export class ServerLog {
  readonly events: FoldScoreEvent[] = [];

  add(kind: string, entrantId: string | null, rung: string | null, targetEventId: string | null = null, id?: string) {
    const seq = this.events.length + 1;
    const eventId = id ?? `e${seq}`;
    this.events.push({ id: eventId, categoryId: CATEGORY_UUID, seq, kind, entrantId, rungId: rung, targetEventId });
    return eventId;
  }

  /** Records waiting taps in order, all of them (for taps known to count). */
  record(taps: readonly CompTap[]) {
    for (const tap of taps) {
      this.add(tap.kind, tap.entrantUuid, tap.rungUuid, tap.targetEventId, tap.id);
    }
  }

  /**
   * Records taps the way `recordCompScoreEvents` does (score-batch.ts): each
   * one is folded with everything before it and stored only if it counts.
   */
  submit(taps: readonly CompTap[], rungs: FoldRung[]): { id: string; accepted: boolean; seq: number | null }[] {
    return taps.map((tap) => {
      const seq = this.events.length + 1;
      const event: FoldScoreEvent = {
        id: tap.id,
        categoryId: CATEGORY_UUID,
        seq,
        kind: tap.kind,
        entrantId: tap.entrantUuid,
        rungId: tap.rungUuid,
        targetEventId: tap.targetEventId,
      };
      if (tap.kind === 'void' && !this.events.some((stored) => stored.id === tap.targetEventId)) {
        return { id: tap.id, accepted: false, seq: null };
      }
      const after = serverFold(rungs, [...this.events, event], 'live');
      const counts =
        !after.rejected.some((rejection) => rejection.eventId === tap.id) &&
        (tap.kind === 'void' || after.lastUndoableEventId === tap.id);
      if (!counts) {
        return { id: tap.id, accepted: false, seq: null };
      }
      this.events.push(event);
      return { id: tap.id, accepted: true, seq };
    });
  }
}

export function serverFold(rungs: FoldRung[], events: readonly FoldScoreEvent[], status: CompLiveCategory['status']) {
  return foldCategory(
    { id: CATEGORY_UUID, lives: LIVES, status },
    DIVISIONS.map((division) => ({
      id: division.uuid,
      categoryId: CATEGORY_UUID,
      startRungPosition: division.startRungPosition,
    })),
    rungs,
    ENTRANTS.map((entrant) => ({
      id: entrant.uuid,
      categoryId: CATEGORY_UUID,
      divisionId: entrant.divisionUuid,
      runningOrder: entrant.runningOrder,
      status: entrant.status,
    })),
    events,
  );
}

export function toLiveCategory(
  state: CategoryState,
  status: CompLiveCategory['status'],
  revision = 1,
): CompLiveCategory {
  return {
    categoryUuid: CATEGORY_UUID,
    status,
    revision,
    lastSeq: state.lastSeq,
    liveRung: state.liveRung
      ? {
          rungUuid: state.liveRung.rungId,
          position: state.liveRung.position,
          inCount: state.liveRung.inCount,
          throughCount: state.liveRung.throughCount,
          complete: state.liveRung.complete,
          hasNextRung: state.liveRung.hasNextRung,
        }
      : null,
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
    hostPrompt: state.hostPrompt,
    lastUndoableEventId: state.lastUndoableEventId,
    estimatedStartAt: '2027-01-16T18:00:00.000Z',
  };
}

export function snapshotOf(
  rungs: FoldRung[],
  events: readonly FoldScoreEvent[],
  status: CompLiveCategory['status'] = 'live',
  revision = 1,
): CompLiveSnapshot {
  const state = serverFold(rungs, events, status);
  const live = toLiveCategory(state, status, revision);
  const phaseByStatus: Partial<Record<CompLiveCategory['status'], CompLiveSnapshot['phase']>> = {
    paused: 'break',
    live: 'live',
  };
  return {
    phase: phaseByStatus[status] ?? 'between_categories',
    liveCategoryUuid: status === 'live' || status === 'paused' ? CATEGORY_UUID : null,
    revision,
    lastSeq: state.lastSeq,
    serverTime: '2027-01-16T19:00:00.000Z',
    lastCall: null,
    comp: {
      uuid: COMP_UUID,
      gymUuid: 'gym-1',
      boardUuid: 'board-1',
      boardName: 'Kilter Original',
      name: 'Winter ladder',
      description: null,
      registrationUrl: null,
      startsAt: '2027-01-16T18:00:00.000Z',
      status: 'live',
      categories: [
        {
          uuid: CATEGORY_UUID,
          name: 'Open',
          angle: 40,
          lives: LIVES,
          format: 'ladder_knockout',
          status,
          position: 1,
          plannedStartAt: null,
          divisions: DIVISIONS,
          revealedRungs: rungs
            .filter((rung) => rung.state === 'live' || rung.state === 'done')
            .map((rung) => ({
              uuid: rung.id,
              position: rung.position,
              climbUuid: `climb-${rung.id}`,
              mirrored: false,
              gradeLabel: `V${rung.position + 2}`,
              state: rung.state,
              climbName: `Climb ${rung.id}`,
              frames: 'p1r12',
            })),
          entrants: ENTRANTS,
        },
      ],
    },
    categories: [live],
  };
}

let tapCounter = 0;

export function makeTap(
  kind: CompTap['kind'],
  entrantUuid: string | null,
  rung: string | null,
  targetEventId: string | null = null,
): CompTap {
  tapCounter += 1;
  return {
    id: `tap-${tapCounter}`,
    compUuid: COMP_UUID,
    categoryUuid: CATEGORY_UUID,
    kind,
    entrantUuid,
    rungUuid: rung,
    targetEventId,
    tappedAt: 1_000 + tapCounter,
    firstSentAt: null,
  };
}
