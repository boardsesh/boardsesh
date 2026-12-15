import type { ProfileTickFact } from '@boardsesh/profile-stats';
import { sessionFacts } from './profile-summary-facts';
import { establishedYearFacts } from './profile-year-recap-facts';

// Tick facts for the year recap's top-board page: three boards with Kilter Original on top, a
// long board name, a tie on sends that days settle, a year on one board and five small ones, and
// a year mostly on a Spraywall. Only dates, boards and grade ids live here; the real builders make
// every number on screen.

/** Kilter difficulty ids, easiest first. */
const GRADES = [16, 18, 20, 22, 24, 26, 28, 30] as const;

type StoryBoard = { boardType: string; layoutId: number; angle: number };

const KILTER_ORIGINAL: StoryBoard = { boardType: 'kilter', layoutId: 1, angle: 40 };
const TENSION_MIRROR: StoryBoard = { boardType: 'tension', layoutId: 10, angle: 35 };
const MOONBOARD_2016: StoryBoard = { boardType: 'moonboard', layoutId: 2, angle: 40 };
const QUANTUM_S_FITNESS: StoryBoard = { boardType: 'quantum', layoutId: 9104, angle: 30 };
const DECOY: StoryBoard = { boardType: 'decoy', layoutId: 2, angle: 40 };
const WOODS: StoryBoard = { boardType: 'woods', layoutId: 1, angle: 45 };
const GRASSHOPPER: StoryBoard = { boardType: 'grasshopper', layoutId: 1, angle: 40 };
/** A story wall's id: the page never shows it, only "Spraywall". */
const SPRAY_WALL: StoryBoard = { boardType: 'spray', layoutId: 9_000_001, angle: 30 };

/** `count` dates `step` days apart from `from`. */
function datesFrom(from: string, count: number, step: number): string[] {
  const start = Date.parse(`${from}T12:00:00Z`);
  return Array.from({ length: count }, (_, index) =>
    new Date(start + index * step * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  );
}

/**
 * `sessions` sessions of `perSession` sends on `board`, `step` days apart from `from`, every one a
 * climb of its own, in sessions of their own.
 */
function onBoard(
  board: StoryBoard,
  { from, sessions, perSession, step }: { from: string; sessions: number; perSession: number; step: number },
): ProfileTickFact[] {
  const tag = `${board.boardType}-${board.layoutId}`;
  return datesFrom(from, sessions, step).flatMap((date, index) =>
    sessionFacts({
      date,
      sends: Array.from({ length: perSession }, (_, send) => GRADES[(index + send) % 6]),
    }).map((fact) => ({
      ...fact,
      uuid: `${fact.uuid}-${tag}`,
      climbUuid: `${fact.climbUuid}-${tag}`,
      boardType: board.boardType,
      layoutId: board.layoutId,
      angle: board.angle,
      sessionId: `${fact.sessionId}-${tag}`,
    })),
  );
}

/** The two-board 2026 with eight MoonBoard 2016 sessions on top: Kilter, then Tension, then MoonBoard. */
export function threeBoardYearFacts(): ProfileTickFact[] {
  return [
    ...establishedYearFacts(),
    ...onBoard(MOONBOARD_2016, { from: '2026-03-07', sessions: 8, perSession: 3, step: 30 }),
  ];
}

/** Mostly a Quantum Board S Fitness, the longest board name, with some Kilter Original. */
export function longBoardNameYearFacts(): ProfileTickFact[] {
  return [
    ...onBoard(QUANTUM_S_FITNESS, { from: '2026-01-10', sessions: 20, perSession: 4, step: 15 }),
    ...onBoard(KILTER_ORIGINAL, { from: '2026-02-03', sessions: 6, perSession: 3, step: 40 }),
  ];
}

/** 24 sends on each of two boards: Tension Mirror over 8 days beats Kilter Original over 4. */
export function tiedBoardsYearFacts(): ProfileTickFact[] {
  return [
    ...onBoard(KILTER_ORIGINAL, { from: '2026-02-14', sessions: 4, perSession: 6, step: 60 }),
    ...onBoard(TENSION_MIRROR, { from: '2026-01-20', sessions: 8, perSession: 3, step: 35 }),
  ];
}

/** Kilter Original and Tension Mirror, then four boards with a few sends each: "4 other boards". */
export function manyBoardsYearFacts(): ProfileTickFact[] {
  return [
    ...onBoard(KILTER_ORIGINAL, { from: '2026-01-05', sessions: 30, perSession: 5, step: 11 }),
    ...onBoard(TENSION_MIRROR, { from: '2026-01-25', sessions: 10, perSession: 3, step: 30 }),
    ...onBoard(MOONBOARD_2016, { from: '2026-04-11', sessions: 2, perSession: 2, step: 90 }),
    ...onBoard(DECOY, { from: '2026-05-16', sessions: 1, perSession: 3, step: 1 }),
    ...onBoard(WOODS, { from: '2026-07-04', sessions: 1, perSession: 2, step: 1 }),
    ...onBoard(GRASSHOPPER, { from: '2026-09-19', sessions: 1, perSession: 1, step: 1 }),
  ];
}

/** Mostly a Spraywall, with a few Kilter Original sessions: the wall is never named. */
export function sprayWallYearFacts(): ProfileTickFact[] {
  return [
    ...onBoard(SPRAY_WALL, { from: '2026-01-08', sessions: 24, perSession: 4, step: 14 }),
    ...onBoard(KILTER_ORIGINAL, { from: '2026-03-01', sessions: 5, perSession: 3, step: 50 }),
  ];
}
