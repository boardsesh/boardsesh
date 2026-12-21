import type { Comp, CompCategory, CompLiveSnapshot, MyCompEntry } from '@boardsesh/graphql/operations';
import { buildDivisions, entrantLives, entrantName, gradeAt, indexCategory, turnsBefore } from './comp-viewer-rows';
import type { CategoryIndex } from './comp-viewer-rows';
import type {
  CompViewerCall,
  CompViewerCategory,
  CompViewerClimb,
  CompViewerModel,
  CompViewerStage,
  CompViewerYou,
  CompViewerYouBlock,
} from './comp-viewer-types';

// The climber's comp model (epic #8916, slice 7): one pure function from the
// public comp, the public live snapshot and the viewer's own entries to what
// the Comp screen, the Comp sheet and the iPad wall display draw.

/** How long a call stays up, measured from its `at` on the server clock. Same as the kiosk. */
export const COMP_CALL_VISIBLE_MS = 6_000;

export type CompViewerInput = {
  /** The public comp: the snapshot's own copy wins when both are there. */
  comp: Comp | null;
  /** The public live snapshot for this comp, or null. A snapshot of another comp is ignored. */
  snapshot: CompLiveSnapshot | null;
  /** The viewer's own entries in this comp (Part B); empty when signed out. */
  myEntries: readonly MyCompEntry[];
  /** Epoch ms on the server clock. */
  nowMs: number;
};

const NOT_STARTED = new Set(['draft', 'ready']);
const RUNNING = new Set(['live', 'paused']);
const OVER = new Set(['finished', 'published']);

function stageFromCategories(categories: readonly CompCategory[]): CompViewerStage {
  if (categories.some((category) => category.status === 'live')) {
    return 'live';
  }
  if (categories.some((category) => category.status === 'paused')) {
    return 'break';
  }
  const over = categories.filter((category) => OVER.has(category.status)).length;
  if (categories.length > 0 && over === categories.length) {
    return 'finished';
  }
  return over > 0 ? 'between' : 'upcoming';
}

function stageOf(comp: Comp, snapshot: CompLiveSnapshot | null): CompViewerStage {
  switch (snapshot?.phase) {
    case 'live':
      return 'live';
    case 'break':
      return 'break';
    case 'between_categories':
      return 'between';
    case 'finished':
      return 'finished';
    case 'upcoming':
      return 'upcoming';
    default:
      return comp.status === 'finished' ? 'finished' : stageFromCategories(comp.categories);
  }
}

function viewerCategory(index: CategoryIndex): CompViewerCategory {
  const { category, live } = index;
  return {
    categoryUuid: category.uuid,
    name: category.name,
    angle: category.angle,
    lives: category.lives,
    status: live?.status ?? category.status,
    startAt: live?.estimatedStartAt ?? category.plannedStartAt ?? null,
  };
}

function pickFocus(indexes: readonly CategoryIndex[], liveCategoryUuid: string | null): CategoryIndex | null {
  const byLive = liveCategoryUuid ? indexes.find((index) => index.category.uuid === liveCategoryUuid) : undefined;
  if (byLive) {
    return byLive;
  }
  const running = indexes.find((index) => RUNNING.has(index.category.status));
  if (running) {
    return running;
  }
  const lastOver = [...indexes].reverse().find((index) => OVER.has(index.category.status));
  return lastOver ?? indexes.find((index) => NOT_STARTED.has(index.category.status)) ?? null;
}

function climbOf(index: CategoryIndex | null): CompViewerClimb | null {
  const liveRung = index?.live?.liveRung;
  if (!index || !liveRung || !RUNNING.has(index.category.status)) {
    return null;
  }
  const rung = index.category.revealedRungs.find((revealed) => revealed.uuid === liveRung.rungUuid);
  if (!rung) {
    return null;
  }
  return {
    rungUuid: rung.uuid,
    position: rung.position,
    gradeLabel: rung.gradeLabel ?? null,
    climbName: rung.climbName ?? null,
    climbUuid: rung.climbUuid,
    frames: rung.frames ?? '',
    mirrored: rung.mirrored,
  };
}

function callOf(
  snapshot: CompLiveSnapshot | null,
  indexes: readonly CategoryIndex[],
  nowMs: number,
): CompViewerCall | null {
  const call = snapshot?.lastCall;
  if (!call) {
    return null;
  }
  const expiresAt = Date.parse(call.at) + COMP_CALL_VISIBLE_MS;
  if (!Number.isFinite(expiresAt) || nowMs >= expiresAt) {
    return null;
  }
  const index = indexes.find((candidate) => candidate.entrants.has(call.entrantUuid));
  if (!index) {
    return null;
  }
  return { kind: call.kind, entrant: entrantName(index, call.entrantUuid), expiresAt };
}

function youStatus(index: CategoryIndex, entry: MyCompEntry, divisionName: string): CompViewerYou {
  const { category, live } = index;
  const status = live?.status ?? category.status;
  if (NOT_STARTED.has(status)) {
    return { kind: 'registered' };
  }
  const standing = live?.standings
    .find((standings) => standings.divisionUuid === entry.divisionUuid)
    ?.rows.find((row) => row.entrantUuid === entry.entrantUuid);
  if (OVER.has(status)) {
    return {
      kind: 'done',
      place: standing?.place ?? null,
      sharedPlace: standing?.sharedPlace ?? false,
      divisionName,
    };
  }
  const liveEntrant = index.liveEntrants.get(entry.entrantUuid);
  switch (liveEntrant?.status) {
    case 'no_show':
      return { kind: 'no_show' };
    case 'out': {
      const climbReached = liveEntrant.highestToppedPosition ?? null;
      return { kind: 'out', climbReached, gradeReached: gradeAt(index, climbReached) };
    }
    default:
      break;
  }
  if (status === 'paused') {
    return { kind: 'break' };
  }
  switch (liveEntrant?.status) {
    case 'through':
      return { kind: 'through' };
    case 'in': {
      const count = turnsBefore(index, entry.entrantUuid);
      if (count === 0) {
        return { kind: 'on' };
      }
      return count === null || count === 1 ? { kind: 'next' } : { kind: 'turns_before', count };
    }
    default: {
      const division = category.divisions.find((candidate) => candidate.uuid === entry.divisionUuid);
      return { kind: 'division_waits', startClimb: division?.startRungPosition ?? 1 };
    }
  }
}

function youOf(focus: CategoryIndex | null, myEntries: readonly MyCompEntry[]): CompViewerYouBlock | null {
  if (!focus) {
    return null;
  }
  const entry = myEntries.find((candidate) => candidate.categoryUuid === focus.category.uuid);
  if (!entry) {
    return null;
  }
  const divisionName = focus.category.divisions.find((division) => division.uuid === entry.divisionUuid)?.name ?? '';
  return {
    status: youStatus(focus, entry, divisionName),
    lives: entrantLives(focus, entry.entrantUuid),
    categoryName: focus.category.name,
    divisionName,
  };
}

/** Null when there is no comp to show. */
export function buildCompViewerModel(input: CompViewerInput): CompViewerModel | null {
  const snapshot =
    input.snapshot && (!input.comp || input.snapshot.comp.uuid === input.comp.uuid) ? input.snapshot : null;
  const comp = snapshot?.comp ?? input.comp;
  if (!comp) {
    return null;
  }
  const liveByCategory = new Map((snapshot?.categories ?? []).map((live) => [live.categoryUuid, live]));
  const indexes = [...comp.categories]
    .sort((a, b) => a.position - b.position)
    .map((category) => indexCategory(category, liveByCategory.get(category.uuid) ?? null));
  const focus = pickFocus(indexes, snapshot?.liveCategoryUuid ?? null);
  const viewerEntrants = new Set(input.myEntries.map((entry) => entry.entrantUuid));
  const live = focus && RUNNING.has(focus.category.status) ? focus.live : null;
  const upNowUuid = live?.upNow ?? null;
  const nextCategory = indexes.find(
    (index) => NOT_STARTED.has(index.category.status) && (!focus || index.category.position > focus.category.position),
  );
  return {
    compUuid: comp.uuid,
    gymUuid: comp.gymUuid,
    boardUuid: comp.boardUuid,
    compName: comp.name,
    boardName: comp.boardName,
    description: comp.description ?? null,
    registrationUrl: comp.registrationUrl ?? null,
    startsAt: comp.startsAt ?? null,
    stage: stageOf(comp, snapshot),
    focus: focus ? viewerCategory(focus) : null,
    climb: climbOf(focus),
    upNow:
      focus && upNowUuid
        ? {
            entrant: entrantName(focus, upNowUuid),
            lives: entrantLives(focus, upNowUuid),
            attempt: (focus.liveEntrants.get(upNowUuid)?.goesOnLiveRung ?? 0) + 1,
          }
        : null,
    upNext: focus && live ? live.upNext.slice(0, 2).map((uuid) => entrantName(focus, uuid)) : [],
    divisions: focus ? buildDivisions(focus, viewerEntrants) : [],
    call: callOf(snapshot, indexes, input.nowMs),
    schedule: indexes.map(viewerCategory),
    nextCategory: nextCategory ? viewerCategory(nextCategory) : null,
    results: indexes
      .filter((index) => OVER.has(index.category.status) && index.live)
      .reverse()
      .map((index) => ({ category: viewerCategory(index), divisions: buildDivisions(index, viewerEntrants) })),
    you: youOf(focus, input.myEntries),
  };
}

/** True once a category the viewer entered is over: their comp climbs are on the way to their logbook. */
export function viewerHasFinishedCategory(comp: Comp | null, myEntries: readonly MyCompEntry[]): boolean {
  if (!comp || myEntries.length === 0) {
    return false;
  }
  const entered = new Set(myEntries.map((entry) => entry.categoryUuid));
  return comp.categories.some((category) => entered.has(category.uuid) && OVER.has(category.status));
}
