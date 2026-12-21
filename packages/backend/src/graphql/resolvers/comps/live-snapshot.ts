import { estimateCategorySchedule, type CategoryState } from '@boardsesh/comp-scoring';
import type { Comp, CompLiveCategory, CompLivePhase, CompLiveSnapshot } from '@boardsesh/shared-schema/generated';
import type { CompCategoryRow } from '@boardsesh/db/schema';
import { REVEALED_RUNG_STATES } from './public-view';
import { lastCallOf } from './live-call';
import {
  categoryRowsOf,
  foldCategoryRows,
  foldIdOf,
  hasStarted,
  type CategoryRows,
  type CompLiveData,
} from './live-data';

/**
 * The live snapshot (contracts.md, "Live snapshot"): the public `Comp`, the
 * phase, and each category's fold with database ids replaced by uuids.
 *
 * What may appear, and nothing else:
 *
 * - Rungs: a uuid only for a rung that is live or done (`revealedRungUuid`). A
 *   pending rung, an unused spare or a skipped rung never appears, even inside
 *   the fold (`outRungUuid` reads null instead).
 * - Names: the public audience gets the public `Comp`, a name only with
 *   consent. The staff audience (compLive) gets every name.
 * - From the fold, only the fields the contract names plus revision, lastSeq,
 *   status, hostPrompt and lastUndoableEventId (the last two for staff only;
 *   null for the public audience). The ladder, per-rung records and rejected
 *   events stay on the server.
 */

export type SnapshotAudience = 'public' | 'staff';

const REVEALED: ReadonlySet<string> = new Set(REVEALED_RUNG_STATES);

/** fold id → uuid for one category's rows, rungs only when shown to everyone. */
export type UuidMaps = {
  entrant: (foldId: string | null) => string | null;
  division: (foldId: string) => string;
  revealedRung: (foldId: string | null) => string | null;
};

export function uuidMapsOf(rows: CategoryRows): UuidMaps {
  const byFoldId = <Row extends { id: number; uuid: string }>(list: Row[]) =>
    new Map(list.map((row) => [foldIdOf(row.id), row]));
  const entrants = byFoldId(rows.entrants);
  const divisions = byFoldId(rows.divisions);
  const rungs = byFoldId(rows.rungs);
  return {
    entrant: (foldId) => (foldId ? (entrants.get(foldId)?.uuid ?? null) : null),
    division: (foldId) => divisions.get(foldId)?.uuid ?? '',
    revealedRung: (foldId) => {
      const rung = foldId ? rungs.get(foldId) : undefined;
      return rung && REVEALED.has(rung.state) ? rung.uuid : null;
    },
  };
}

function presentUuids(uuids: Array<string | null>): string[] {
  return uuids.filter((uuid): uuid is string => uuid !== null);
}

/**
 * One category's fold as the snapshot carries it. `hostPrompt` and
 * `lastUndoableEventId` drive the host's console, so only staff get them; the
 * public audience reads null.
 */
export function liveCategoryOf(
  category: CompCategoryRow,
  state: CategoryState,
  maps: UuidMaps,
  estimatedStartAt: string | null,
  audience: SnapshotAudience,
): CompLiveCategory {
  const forStaff = audience === 'staff';
  const liveRungUuid = state.liveRung ? maps.revealedRung(state.liveRung.rungId) : null;
  return {
    categoryUuid: category.uuid,
    status: category.status,
    revision: category.revision,
    lastSeq: state.lastSeq,
    liveRung:
      state.liveRung && liveRungUuid
        ? {
            rungUuid: liveRungUuid,
            position: state.liveRung.position,
            inCount: state.liveRung.inCount,
            throughCount: state.liveRung.throughCount,
            complete: state.liveRung.complete,
            hasNextRung: state.liveRung.hasNextRung,
          }
        : null,
    upNow: maps.entrant(state.upNow),
    upNext: presentUuids(state.upNext.map(maps.entrant)),
    entrants: state.entrants.flatMap((entrant) => {
      const entrantUuid = maps.entrant(entrant.entrantId);
      return entrantUuid
        ? [
            {
              entrantUuid,
              status: entrant.status,
              livesLeft: entrant.livesLeft,
              outRungUuid: maps.revealedRung(entrant.outRungId),
              outReason: entrant.outReason,
              goesOnLiveRung: entrant.goesOnLiveRung,
              highestToppedPosition: entrant.highestToppedPosition,
            },
          ]
        : [];
    }),
    standings: state.standings.map((division) => ({
      divisionUuid: maps.division(division.divisionId),
      rows: division.rows.flatMap((row) => {
        const entrantUuid = maps.entrant(row.entrantId);
        return entrantUuid
          ? [
              {
                entrantUuid,
                place: row.place,
                sharedPlace: row.sharedPlace,
                status: row.status,
                highestToppedPosition: row.highestToppedPosition,
                goesOnToppedRungs: row.goesOnToppedRungs,
              },
            ]
          : [];
      }),
    })),
    hostPrompt: forStaff ? state.hostPrompt : null,
    lastUndoableEventId: forStaff ? state.lastUndoableEventId : null,
    estimatedStartAt,
  };
}

/** Derived, as contracts.md says: any category live → live; paused → break. */
export function phaseOf(data: Pick<CompLiveData, 'comp' | 'categories'>): CompLivePhase {
  const statuses = data.categories.map((category) => category.status);
  if (statuses.includes('live')) {
    return 'live';
  }
  if (statuses.includes('paused')) {
    return 'break';
  }
  if (data.comp.status === 'finished') {
    return 'finished';
  }
  return data.categories.some(hasStarted) ? 'between_categories' : 'upcoming';
}

/** The category screens follow: the live or paused one, else the one that started last. */
export function currentCategoryOf(categories: readonly CompCategoryRow[]): CompCategoryRow | null {
  const running = categories.find((category) => category.status === 'live' || category.status === 'paused');
  if (running) {
    return running;
  }
  const started = categories.filter((category) => category.startedAt !== null);
  return started.sort((left, right) => (right.startedAt?.getTime() ?? 0) - (left.startedAt?.getTime() ?? 0))[0] ?? null;
}

function compForAudience(data: CompLiveData, audience: SnapshotAudience): Comp {
  if (audience === 'public') {
    return data.publicComp;
  }
  const namesByUuid = new Map(data.entrants.map((entrant) => [entrant.uuid, entrant.screenName]));
  return {
    ...data.publicComp,
    categories: data.publicComp.categories.map((category) => ({
      ...category,
      entrants: category.entrants.map((entrant) => ({
        ...entrant,
        screenName: namesByUuid.get(entrant.uuid) ?? entrant.screenName,
      })),
    })),
  };
}

function estimatedStarts(data: CompLiveData, now: Date): Map<number, string | null> {
  const estimates = estimateCategorySchedule(
    data.categories.map((category, index) => ({
      categoryId: String(category.id),
      plannedStartAt: (category.plannedStartAt ?? (index === 0 ? data.comp.startsAt : null))?.getTime() ?? null,
      startedAt: category.startedAt?.getTime() ?? null,
      finishedAt: category.finishedAt?.getTime() ?? null,
    })),
    { now: now.getTime() },
  );
  return new Map(
    estimates.map((estimate) => [
      Number(estimate.categoryId),
      estimate.startAt === null ? null : new Date(estimate.startAt).toISOString(),
    ]),
  );
}

export function buildCompLiveSnapshot(
  data: CompLiveData,
  audience: SnapshotAudience,
  now: Date = new Date(),
): CompLiveSnapshot {
  const starts = estimatedStarts(data, now);
  const current = currentCategoryOf(data.categories);
  let lastSeq: number | null = null;
  let lastCall: CompLiveSnapshot['lastCall'] = null;
  const categories = data.categories.map((category) => {
    const rows = categoryRowsOf(data, category);
    const state = foldCategoryRows(rows);
    const maps = uuidMapsOf(rows);
    if (current?.id === category.id) {
      lastSeq = state.lastSeq;
      lastCall = lastCallOf(rows, state, maps);
    }
    return liveCategoryOf(category, state, maps, starts.get(category.id) ?? null, audience);
  });
  const running = data.categories.find((category) => category.status === 'live' || category.status === 'paused');
  return {
    comp: compForAudience(data, audience),
    phase: phaseOf(data),
    liveCategoryUuid: running?.uuid ?? null,
    revision: data.comp.revision,
    lastSeq,
    serverTime: now.toISOString(),
    categories,
    lastCall,
  };
}
