// What the Strava session card (v2) draws, decided from plain facts so every
// rule here can be tested without a database: which one climb the board shows,
// which board words a public post may carry, and the workout's rep marks.
// See docs/integrations/strava-launch.md, "Session card".

import { formatBoardDisplayName } from '@boardsesh/board-config';
import { getBoardDetailsForBoard } from '@boardsesh/board-render';
import {
  isFourByFourStage,
  plannedReps,
  workoutBlockName,
  workoutKindName,
  type DerivedWorkout,
  type WorkoutTranslate,
} from '@boardsesh/workout-summary';

export type FeaturedReason = 'personalBest' | 'projectSent' | 'flash' | 'hardest' | 'projecting';

/** One of the exporter's ticks, with what the card needs to rank it. */
export type NotableTickCandidate = {
  tickUuid: string;
  climbUuid: string;
  boardType: string;
  angle: number;
  status: string;
  attemptCount: number;
  difficulty: number | null;
  climbedAt: string;
  /**
   * The climb may appear on a public post: published, listed, not on a wall a
   * stranger can't see, and not hidden by the community. Only these are drawn.
   */
  featurable: boolean;
};

export type NotableHistory = {
  /** The exporter's hardest send per board type before this session started. Absent: no earlier send. */
  priorBestDifficultyByBoardType: ReadonlyMap<string, number>;
  /** Climbs (`boardType:climbUuid:angle`) the exporter logged before this session. */
  earlierTriedClimbs: ReadonlySet<string>;
  /** Of those, the ones they had already sent. A repeat is not a project. */
  earlierSentClimbs: ReadonlySet<string>;
  /** Tries logged on each earlier-tried climb before this session, so a project's count is its whole story. */
  earlierTriesByClimb: ReadonlyMap<string, number>;
};

export type NotableAscent = {
  reason: FeaturedReason;
  tick: NotableTickCandidate;
  /**
   * Tries on this climb in the session, up to and including the featured tick.
   * For a project sent, the tries from earlier sessions are added too.
   */
  tries: number;
};

export const notableClimbKey = (tick: Pick<NotableTickCandidate, 'boardType' | 'climbUuid' | 'angle'>): string =>
  `${tick.boardType}:${tick.climbUuid}:${tick.angle}`;

const isSend = (status: string) => status === 'send' || status === 'flash';

function attemptUnits(status: string, attemptCount: number): number {
  if (status === 'flash') {
    return 1;
  }
  if (status === 'send') {
    return Math.max(attemptCount, 1);
  }
  if (status === 'attempt') {
    return Math.max(attemptCount, 0);
  }
  return 0;
}

const byTime = (first: NotableTickCandidate, second: NotableTickCandidate) =>
  first.climbedAt.localeCompare(second.climbedAt) || first.tickUuid.localeCompare(second.tickUuid);

/**
 * The session's one most notable ascent, in this order (owner decision,
 * 2026-12-07):
 *
 * 1. a new personal best grade on that board type: harder than every send the
 *    climber logged before the session started (a first-ever send is not one);
 * 2. a project sent: a climb they tried at that angle in an earlier session
 *    and had not sent before;
 * 3. the hardest send, ties to a flash, then the most tries, then the latest;
 * 4. with no sends at all, the climb they tried most ("Projecting").
 *
 * Within 1 and 2 the hardest wins, with the same tie-breaks. Only featurable
 * ticks are drawn; a session whose sends are all unfeaturable features
 * nothing rather than putting an attempt forward as its headline.
 */
export function selectNotableAscent(
  ticks: readonly NotableTickCandidate[],
  history: NotableHistory,
): NotableAscent | null {
  const ordered = [...ticks].sort(byTime);
  const triesUpTo = (target: NotableTickCandidate) => {
    let tries = 0;
    for (const tick of ordered) {
      if (notableClimbKey(tick) !== notableClimbKey(target)) {
        continue;
      }
      tries += attemptUnits(tick.status, tick.attemptCount);
      if (tick.tickUuid === target.tickUuid) {
        break;
      }
    }
    return Math.max(tries, 1);
  };

  const sends = ordered.filter((tick) => isSend(tick.status));
  const featurableSends = sends.filter((tick) => tick.featurable);

  const hardestOf = (candidates: readonly NotableTickCandidate[]): NotableTickCandidate | null => {
    let best: { tick: NotableTickCandidate; tries: number } | null = null;
    for (const tick of candidates) {
      const tries = triesUpTo(tick);
      if (best === null) {
        best = { tick, tries };
        continue;
      }
      const difficulty = tick.difficulty ?? -Infinity;
      const bestDifficulty = best.tick.difficulty ?? -Infinity;
      let better: boolean;
      if (difficulty !== bestDifficulty) {
        better = difficulty > bestDifficulty;
      } else if ((tick.status === 'flash') !== (best.tick.status === 'flash')) {
        better = tick.status === 'flash';
      } else if (tries !== best.tries) {
        better = tries > best.tries;
      } else {
        better = byTime(tick, best.tick) > 0;
      }
      if (better) {
        best = { tick, tries };
      }
    }
    return best?.tick ?? null;
  };

  if (sends.length > 0) {
    if (featurableSends.length === 0) {
      return null;
    }
    const personalBests = featurableSends.filter((tick) => {
      const prior = history.priorBestDifficultyByBoardType.get(tick.boardType);
      return prior !== undefined && tick.difficulty !== null && tick.difficulty > prior;
    });
    const personalBest = hardestOf(personalBests);
    if (personalBest) {
      return { reason: 'personalBest', tick: personalBest, tries: triesUpTo(personalBest) };
    }

    const projects = featurableSends.filter((tick) => {
      const key = notableClimbKey(tick);
      return history.earlierTriedClimbs.has(key) && !history.earlierSentClimbs.has(key);
    });
    const project = hardestOf(projects);
    if (project) {
      const earlierTries = history.earlierTriesByClimb.get(notableClimbKey(project)) ?? 0;
      return { reason: 'projectSent', tick: project, tries: earlierTries + triesUpTo(project) };
    }

    const hardest = hardestOf(featurableSends)!;
    return { reason: hardest.status === 'flash' ? 'flash' : 'hardest', tick: hardest, tries: triesUpTo(hardest) };
  }

  // No sends: the climb tried most, then the hardest, then the latest.
  const triesByClimb = new Map<string, { tick: NotableTickCandidate; tries: number }>();
  for (const tick of ordered) {
    if (!tick.featurable) {
      continue;
    }
    const key = notableClimbKey(tick);
    const existing = triesByClimb.get(key);
    triesByClimb.set(key, {
      tick,
      tries: (existing?.tries ?? 0) + attemptUnits(tick.status, tick.attemptCount),
    });
  }
  let projecting: { tick: NotableTickCandidate; tries: number } | null = null;
  for (const entry of triesByClimb.values()) {
    if (
      projecting === null ||
      entry.tries > projecting.tries ||
      (entry.tries === projecting.tries &&
        ((entry.tick.difficulty ?? -Infinity) > (projecting.tick.difficulty ?? -Infinity) ||
          ((entry.tick.difficulty ?? -Infinity) === (projecting.tick.difficulty ?? -Infinity) &&
            byTime(entry.tick, projecting.tick) > 0)))
    ) {
      projecting = entry;
    }
  }
  return projecting ? { reason: 'projecting', tick: projecting.tick, tries: Math.max(projecting.tries, 1) } : null;
}

// --- board identity ------------------------------------------------------

/** The `user_boards` row a tick was logged on, and its gym, as the loader reads them. */
export type CardBoardRow = {
  name: string;
  ownerId: string;
  isPublic: boolean;
  isUnlisted: boolean;
  hideLocation: boolean;
  deletedAt: Date | string | null;
  /** A spray wall an admin hid, or deleted, from its `spray_walls` row. False for every other board. */
  sprayWallHidden: boolean;
  gym: { name: string; isPublic: boolean; isListed: boolean; deletedAt: Date | string | null } | null;
};

/**
 * The board words a public post may carry. The board's own name only when
 * strangers can already find that board (public, listed, live) or it is the
 * climber's own; its gym only under the same rule, when the board does not
 * hide its location, and when the gym itself is public, listed and live.
 * A spray wall an admin hid says nothing, even to its owner: the post is public.
 * Otherwise the card says just the configuration.
 */
export function publicBoardIdentity(
  board: CardBoardRow | null,
  climberId: string,
): { boardName: string | null; gymName: string | null } {
  if (!board || board.sprayWallHidden) {
    return { boardName: null, gymName: null };
  }
  const discoverable = board.isPublic && !board.isUnlisted && board.deletedAt === null;
  const owned = board.ownerId === climberId && board.deletedAt === null;
  if (!discoverable && !owned) {
    return { boardName: null, gymName: null };
  }
  const gym = board.gym;
  const gymShown = !board.hideLocation && gym !== null && gym.isPublic && gym.isListed && gym.deletedAt === null;
  const boardName = board.name.trim() || null;
  const gymName = gymShown ? gym.name.trim() || null : null;
  return { boardName, gymName };
}

/** "12×12" from "12 x 12 with kickboard" or "12 high x 12 wide"; null when the size names no grid. */
function compactSize(sizeName: string | undefined): string | null {
  const match = sizeName?.match(/(\d+)\s*(?:high\s*)?x\s*(\d+)/i);
  return match ? `${match[1]}×${match[2]}` : null;
}

/**
 * "Kilter · Original 12×12 · 40°", "Tension Board 2 Mirror 12×12 · 40°",
 * "MoonBoard 2016 · 40°". A layout that names its brand plus a model number
 * leads on its own; otherwise the brand leads. Catalogue lookups that fail
 * (spray walls, a retired layout) leave just the brand and angle.
 */
export function describeCardBoardConfig(
  boardType: string,
  config: { layoutId: number; sizeId: number; setIds: readonly number[] } | null,
  angle: number | null,
): string {
  const brand = formatBoardDisplayName(boardType);
  let lead = brand;
  if (config) {
    try {
      const details = getBoardDetailsForBoard({
        board_name: boardType as Parameters<typeof getBoardDetailsForBoard>[0]['board_name'],
        layout_id: config.layoutId,
        size_id: config.sizeId,
        set_ids: [...config.setIds],
      });
      const layoutName = details.layout_name?.trim() ?? '';
      const size = compactSize(details.size_name);
      const brandPrefix = new RegExp(`^${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s+Board)?\\s*`, 'i');
      const remainder = layoutName.replace(brandPrefix, '').trim();
      const resolveModel = () => {
        if (!layoutName) {
          return '' as const;
        }
        if (remainder === layoutName || /^\d/.test(remainder) || remainder === '') {
          return layoutName;
        }
        return remainder;
      };
      const model = resolveModel();
      const modelWithSize = [model, size].filter(Boolean).join(' ');
      if (model && model.toLowerCase().startsWith(brand.toLowerCase())) {
        lead = modelWithSize;
      } else if (modelWithSize) {
        lead = `${brand} · ${modelWithSize}`;
      }
    } catch {
      // Not a catalogue board: the brand alone.
    }
  }
  return angle === null ? lead : `${lead} · ${angle}°`;
}

// --- workout blocks ------------------------------------------------------

/** One line of at most `maximum` code points, so a block always fits the stored snapshot's schema. */
function cardText(input: string, maximum: number): string {
  const characters = Array.from(input.replace(/\s+/g, ' ').trim());
  return characters.length > maximum ? `${characters.slice(0, maximum - 1).join('')}…` : characters.join('');
}

export type CardRepMark = 'send' | 'flash' | 'attempt' | 'unlogged';

export type CardWorkoutBlock = {
  kind: string;
  /** "4x4 at V4", "Pyramid at V5", "Warm-up", "Cool-down". */
  title: string;
  /** "4x4", "Pyramid": the kind's own name, for "4x4 set 3". */
  kindName: string;
  targetGrade: string | null;
  isWarmUp: boolean;
  isCoolDown: boolean;
  /** Reps per set on a sets × reps block; null on every other block. */
  repsPerSet: number | null;
  climbs: { grade: string | null; difficulty: number | null; reps: CardRepMark[] }[];
};

/** Bounds that keep a stored snapshot small whatever a plan holds. */
export const MAX_CARD_WORKOUT_BLOCKS = 30;
export const MAX_CARD_BLOCK_CLIMBS = 60;
export const MAX_CARD_CLIMB_REPS = 24;

/**
 * Each block as rep marks, for the rep row and the pyramid glyph. Reps come in
 * logged order, then the reps a set planned but nobody logged. A 4x4 set the
 * plan named but the climber never reached still gets its row of unlogged reps.
 */
export function buildCardWorkoutBlocks(
  derived: DerivedWorkout,
  gradeOf: (difficulty: number) => string | null,
  tickDifficulty: ReadonlyMap<string, number | null>,
  translate: WorkoutTranslate,
): CardWorkoutBlock[] {
  return derived.stages.slice(0, MAX_CARD_WORKOUT_BLOCKS).map((stage) => {
    const targetGrade = stage.targetGrade === undefined ? null : gradeOf(stage.targetGrade);
    const stageLike = { kind: stage.kind, repsPerSet: stage.repsPerSet ?? null };
    // A plan may ask for up to 100 reps a set; the card keeps the first 24.
    const repsPerSet = isFourByFourStage(stageLike) ? Math.min(stageLike.repsPerSet, MAX_CARD_CLIMB_REPS) : null;
    const climbs = stage.climbs.map((climb) => {
      const difficulty =
        climb.tickUuids.map((uuid) => tickDifficulty.get(uuid) ?? null).find((value) => value !== null) ?? null;
      const logged: CardRepMark[] = [...climb.reps];
      const planned = Math.min(
        MAX_CARD_CLIMB_REPS,
        repsPerSet === null ? Math.max(1, logged.length) : plannedReps(climb, repsPerSet),
      );
      const reps = [
        ...logged.slice(0, MAX_CARD_CLIMB_REPS),
        ...Array<CardRepMark>(Math.max(0, planned - logged.length)).fill('unlogged'),
      ];
      return {
        grade: difficulty === null ? null : gradeOf(difficulty),
        difficulty,
        reps: reps.slice(0, MAX_CARD_CLIMB_REPS),
      };
    });
    if (repsPerSet !== null) {
      const plannedSets = Math.min(MAX_CARD_BLOCK_CLIMBS, stage.sets ?? climbs.length);
      for (let set = climbs.length; set < plannedSets; set++) {
        climbs.push({ grade: null, difficulty: null, reps: Array<CardRepMark>(repsPerSet).fill('unlogged') });
      }
    }
    return {
      kind: stage.kind,
      title: cardText(
        workoutBlockName({ kind: stage.kind, isCoolDown: stage.isCoolDown, targetGrade }, translate),
        120,
      ),
      kindName: cardText(workoutKindName(stage.kind, translate, stage.isCoolDown), 64),
      targetGrade,
      isWarmUp: stage.kind === 'warmUp' && !stage.isCoolDown,
      isCoolDown: stage.isCoolDown,
      repsPerSet,
      climbs: climbs.slice(0, MAX_CARD_BLOCK_CLIMBS),
    };
  });
}

/**
 * Where a tick sits in the workout, for the featured climb's eyebrow:
 * "4x4 set 3, 3 of 4 reps", "Pyramid climb 5 of 7". Null off plan.
 */
export function workoutPlaceOfTick(
  derived: DerivedWorkout,
  blocks: readonly CardWorkoutBlock[],
  tickUuid: string,
): string | null {
  for (const [stageIndex, stage] of derived.stages.entries()) {
    const block = blocks[stageIndex];
    if (!block) {
      return null;
    }
    for (const [climbIndex, climb] of stage.climbs.entries()) {
      if (!climb.tickUuids.includes(tickUuid)) {
        continue;
      }
      if (block.repsPerSet !== null) {
        const sent = climb.reps.filter((rep) => rep !== 'attempt').length;
        // The plan's own count in words; the drawn row stops at 24.
        const planned = plannedReps(climb, stage.repsPerSet ?? block.repsPerSet);
        return `${block.kindName} set ${climbIndex + 1}, ${sent} of ${planned} reps`;
      }
      return `${block.kindName.toLowerCase()} climb ${climbIndex + 1} of ${stage.climbs.length}`;
    }
  }
  return null;
}
