import {
  ADVANCE_COMP_RUNG,
  END_COMP_CATEGORY,
  PAUSE_COMP_CATEGORY,
  PUBLISH_COMP_CATEGORY,
  REOPEN_COMP_CATEGORY,
  RESUME_COMP_CATEGORY,
  SKIP_COMP_RUNG,
  START_COMP_CATEGORY,
  SWAP_COMP_RUNG,
  type CompControlMutationResponse,
  type CompControlMutationVariables,
  type CompControlResult,
  type CompLiveCategory,
  type CompLiveSnapshot,
} from '@boardsesh/graphql/operations';
import type { CompSetupCategory, CompSetupRung } from '@boardsesh/graphql/operations/comps';

// The host's console as pure rules (epic #8916, slice 6): which control moves a
// category offers in each status, and how one move runs. Every move names the
// category revision the console last saw; the server applies it only if that
// is still the revision, and otherwise answers `conflict` with the state that
// won. The console then shows that state and one line saying so. It never
// sends the move again by itself: the host looks at the new state and decides.

export type CompControlMove =
  | 'startCompCategory'
  | 'advanceCompRung'
  | 'pauseCompCategory'
  | 'resumeCompCategory'
  | 'swapCompRung'
  | 'skipCompRung'
  | 'endCompCategory'
  | 'reopenCompCategory'
  | 'publishCompCategory';

export const COMP_CONTROL_DOCUMENTS: Record<CompControlMove, string> = {
  startCompCategory: START_COMP_CATEGORY,
  advanceCompRung: ADVANCE_COMP_RUNG,
  pauseCompCategory: PAUSE_COMP_CATEGORY,
  resumeCompCategory: RESUME_COMP_CATEGORY,
  swapCompRung: SWAP_COMP_RUNG,
  skipCompRung: SKIP_COMP_RUNG,
  endCompCategory: END_COMP_CATEGORY,
  reopenCompCategory: REOPEN_COMP_CATEGORY,
  publishCompCategory: PUBLISH_COMP_CATEGORY,
};

/** Moves that change something a judge or climber can't easily take back: asked first. */
export const CONFIRMED_MOVES: ReadonlySet<CompControlMove> = new Set([
  'swapCompRung',
  'skipCompRung',
  'endCompCategory',
  'publishCompCategory',
]);

/**
 * The move asks first: one of `CONFIRMED_MOVES`, or Next climb while someone is
 * still climbing the climb it closes (they stop there, which nothing undoes).
 */
export function confirmsFirst(move: CompControlMove, category: Pick<CompLiveCategory, 'liveRung'>): boolean {
  if (move === 'advanceCompRung') {
    return (category.liveRung?.inCount ?? 0) > 0;
  }
  return CONFIRMED_MOVES.has(move);
}

export type ConsoleControlsInput = {
  status: CompLiveCategory['status'];
  liveRung: Pick<NonNullable<CompLiveCategory['liveRung']>, 'hasNextRung'> | null;
  /** Another category of this comp is live or on a break: only one runs at a time. */
  anotherCategoryRunning: boolean;
  /** The comp is still a draft: it must be scheduled before anything starts. */
  compIsDraft: boolean;
  /** The live climb has an unused spare (from the staff setup view). */
  spareAvailable: boolean;
};

/**
 * The moves a host can make on one category, in the order the console lists
 * them. Mirrors the server's status checks (control-moves.ts), so a button the
 * server would refuse isn't offered; the server checks again.
 */
export function consoleControls(input: ConsoleControlsInput): CompControlMove[] {
  switch (input.status) {
    case 'ready':
      return input.anotherCategoryRunning || input.compIsDraft ? [] : ['startCompCategory'];
    case 'live': {
      const moves: CompControlMove[] = [];
      // After a skip nothing is lit, and Next climb brings the next one up.
      if (!input.liveRung || input.liveRung.hasNextRung) {
        moves.push('advanceCompRung');
      }
      moves.push('pauseCompCategory');
      if (input.liveRung && input.spareAvailable) {
        moves.push('swapCompRung');
      }
      if (input.liveRung) {
        moves.push('skipCompRung');
      }
      moves.push('endCompCategory');
      return moves;
    }
    case 'paused': {
      const moves: CompControlMove[] = ['resumeCompCategory'];
      if (input.liveRung && input.spareAvailable) {
        moves.push('swapCompRung');
      }
      if (input.liveRung) {
        moves.push('skipCompRung');
      }
      moves.push('endCompCategory');
      return moves;
    }
    case 'finished':
      return input.anotherCategoryRunning ? ['publishCompCategory'] : ['reopenCompCategory', 'publishCompCategory'];
    default:
      return [];
  }
}

/** The move the fold suggests right now, so the console can lead with it. */
export function suggestedMove(category: Pick<CompLiveCategory, 'status' | 'hostPrompt'>): CompControlMove | null {
  if (category.status !== 'live') {
    return null;
  }
  if (category.hostPrompt === 'next_rung') {
    return 'advanceCompRung';
  }
  return category.hostPrompt === 'end_category' ? 'endCompCategory' : null;
}

export type CompControlOutcome = 'applied' | 'conflict';

export type RunCompControlDeps = {
  request: <Response>(document: string, variables: CompControlMutationVariables) => Promise<Response>;
  /** Shows the answer's snapshot (applied or conflict alike). */
  applySnapshot: (snapshot: CompLiveSnapshot) => void;
};

/**
 * One control move, sent once. The answer's snapshot is shown whatever the
 * status; a conflict is reported, never retried. A failure (network, or a move
 * the status doesn't allow) throws for the caller to show.
 */
export async function runCompControl(
  deps: RunCompControlDeps,
  move: CompControlMove,
  category: Pick<CompLiveCategory, 'categoryUuid' | 'revision'>,
): Promise<CompControlOutcome> {
  const variables: CompControlMutationVariables = {
    input: { categoryUuid: category.categoryUuid, expectedRevision: category.revision },
  };
  const response = await deps.request<CompControlMutationResponse<CompControlMove>>(
    COMP_CONTROL_DOCUMENTS[move],
    variables,
  );
  const result: CompControlResult = response[move];
  if (result.snapshot) {
    deps.applySnapshot(result.snapshot);
  }
  return result.status === 'conflict' ? 'conflict' : 'applied';
}

type SetupRung = Pick<CompSetupRung, 'uuid' | 'spareOfRungUuid' | 'state'>;

// Spare chains longer than this are broken data, as in `@boardsesh/comp-scoring`.
const MAX_SPARE_DEPTH = 64;

/**
 * The live climb has a spare left to swap in. A spare stands in for a main
 * climb (`spareOfRungUuid`), and a spare can have spares of its own. A swap
 * takes the next unused rung anywhere under the main climb (the fold's
 * takeover order), so any pending rung in that family means Swap can run.
 */
export function hasSpareLeft(rungs: readonly SetupRung[], liveRungUuid: string): boolean {
  const byUuid = new Map(rungs.map((rung) => [rung.uuid, rung]));
  const sparesOf = new Map<string, SetupRung[]>();
  for (const rung of rungs) {
    if (rung.spareOfRungUuid) {
      sparesOf.set(rung.spareOfRungUuid, [...(sparesOf.get(rung.spareOfRungUuid) ?? []), rung]);
    }
  }
  let main = byUuid.get(liveRungUuid);
  for (let depth = 0; main?.spareOfRungUuid && depth < MAX_SPARE_DEPTH; depth += 1) {
    main = byUuid.get(main.spareOfRungUuid);
  }
  if (!main) {
    return false;
  }
  const visited = new Set<string>([main.uuid]);
  const toVisit = [...(sparesOf.get(main.uuid) ?? [])];
  for (let rung = toVisit.pop(); rung; rung = toVisit.pop()) {
    if (visited.has(rung.uuid)) {
      continue;
    }
    visited.add(rung.uuid);
    if (rung.state === 'pending') {
      return true;
    }
    toVisit.push(...(sparesOf.get(rung.uuid) ?? []));
  }
  return false;
}

/** One category on the console, as pure data. */
export type ConsoleCategoryRow = {
  categoryUuid: string;
  name: string;
  status: CompLiveCategory['status'];
  climb: { position: number; name: string | null } | null;
  /** Still climbing the live climb, and through it. */
  climbing: number;
  through: number;
  upNow: { name: string | null; runningOrder: number } | null;
  moves: CompControlMove[];
  suggested: CompControlMove | null;
  /** The server's state, for a move's revision and its confirm. */
  live: CompLiveCategory;
};

export type ConsoleSetup = {
  categories: ReadonlyArray<Pick<CompSetupCategory, 'uuid'> & { rungs: readonly SetupRung[] }>;
};

/**
 * Every category of the comp, in order, with the moves each offers. Spares come
 * from the staff setup view (`setup`), because the stream only shows climbs
 * that are live or done; without it Swap climb isn't offered.
 */
export function consoleRows(snapshot: CompLiveSnapshot, setup: ConsoleSetup | null): ConsoleCategoryRow[] {
  const rows: ConsoleCategoryRow[] = [];
  for (const live of snapshot.categories) {
    const category = snapshot.comp.categories.find((candidate) => candidate.uuid === live.categoryUuid);
    if (!category) {
      continue;
    }
    const liveRung = live.liveRung ?? null;
    const rung = liveRung ? category.revealedRungs.find((candidate) => candidate.uuid === liveRung.rungUuid) : null;
    const upNow = live.upNow ? category.entrants.find((entrant) => entrant.uuid === live.upNow) : undefined;
    const setupRungs = setup?.categories.find((candidate) => candidate.uuid === live.categoryUuid)?.rungs ?? [];
    rows.push({
      categoryUuid: live.categoryUuid,
      name: category.name,
      status: live.status,
      climb: liveRung ? { position: liveRung.position, name: rung?.climbName ?? null } : null,
      climbing: liveRung?.inCount ?? 0,
      through: liveRung?.throughCount ?? 0,
      upNow: upNow ? { name: upNow.screenName ?? null, runningOrder: upNow.runningOrder } : null,
      moves: consoleControls({
        status: live.status,
        liveRung,
        anotherCategoryRunning: snapshot.liveCategoryUuid != null && snapshot.liveCategoryUuid !== live.categoryUuid,
        compIsDraft: snapshot.comp.status === 'draft',
        spareAvailable: liveRung !== null && hasSpareLeft(setupRungs, liveRung.rungUuid),
      }),
      suggested: suggestedMove(live),
      live,
    });
  }
  return rows;
}
