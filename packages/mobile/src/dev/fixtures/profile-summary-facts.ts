import type { ProfileTickFact, ProfileTickStatus } from '@boardsesh/profile-stats';
import { STORY_BOARD } from './climbs';

// Tick-fact fixtures for the Profile summary stories. The stories feed these through the real
// `buildProfileSummary`, so every number on screen is one a builder produced. Only names and
// dates live here; no English UI text.

/** The frozen "now" of the stories: Sunday 13 December 2026, noon UTC. */
export const PROFILE_STORY_NOW = Date.UTC(2026, 11, 13, 12);
/** The viewer's local date at `PROFILE_STORY_NOW`. */
export const PROFILE_STORY_TODAY = '2026-12-13';

/** Kilter difficulty ids, easiest first: eight grades for the established climber. */
const GRADE_IDS = [16, 18, 20, 22, 24, 26, 28, 30] as const;

const FIRST_WORDS = [
  'Night',
  'Paper',
  'Iron',
  'Tidal',
  'Half',
  'Pocket',
  'Bell',
  'Mono',
  'Slate',
  'Copper',
  'Quiet',
  'Salt',
];
const SECOND_WORDS = [
  'Shift',
  'Lantern',
  'Rail',
  'Pull',
  'Moon',
  'Rocket',
  'Hop',
  'Mania',
  'Ridge',
  'Wire',
  'Tide',
  'Crown',
];

let climbCounter = 0;

function nextClimb(): { uuid: string; name: string } {
  const index = climbCounter++;
  return {
    uuid: `story-climb-${String(index).padStart(4, '0')}`,
    name: `${FIRST_WORDS[index % FIRST_WORDS.length]} ${SECOND_WORDS[Math.floor(index / FIRST_WORDS.length) % SECOND_WORDS.length]}`,
  };
}

export type SessionSpec = {
  /** `YYYY-MM-DD`. */
  date: string;
  /** Grade ids of the climbs sent, in order. */
  sends: readonly number[];
  /** Indexes into `sends` that were flashed. */
  flashes?: readonly number[];
  /** Attempts on climbs that were not sent that day. */
  attempts?: number;
};

/** One session's facts: a tick per send (a flash is one tick) and the attempts, an hour apart. */
export function sessionFacts({ date, sends, flashes = [], attempts = 0 }: SessionSpec): ProfileTickFact[] {
  const facts: ProfileTickFact[] = [];
  const push = (status: ProfileTickStatus, difficulty: number | null, hour: number, tries: number) => {
    const climb = nextClimb();
    facts.push({
      uuid: `story-tick-${climb.uuid}`,
      boardType: STORY_BOARD.boardType,
      layoutId: STORY_BOARD.layoutId,
      climbUuid: climb.uuid,
      climbName: climb.name,
      angle: STORY_BOARD.angle,
      isMirror: false,
      difficulty,
      status,
      attemptCount: tries,
      climbedAt: `${date} ${String(hour).padStart(2, '0')}:${String((facts.length * 7) % 60).padStart(2, '0')}:00`,
      dayPrecision: false,
      reportingDate: null,
      sessionId: `story-session-${date}`,
      inferredSessionId: null,
      origin: 'native',
    });
  };
  sends.forEach((difficulty, index) => {
    const flashed = flashes.includes(index);
    push(flashed ? 'flash' : 'send', difficulty, 18 + Math.floor(index / 4), flashed ? 1 : 2 + (index % 4));
  });
  // Attempts sit in the grades the climber sends, so the logbook preview reads like a real session.
  for (let attempt = 0; attempt < attempts; attempt++) {
    push('attempt', GRADE_IDS[2 + (attempt % 3)], 20, 3);
  }
  return facts;
}

/** Local dates `YYYY-MM-DD` stepping back from a start date by the given day gaps. */
function datesBackFrom(start: string, gaps: readonly number[]): string[] {
  const dates: string[] = [];
  let cursor = Date.parse(`${start}T12:00:00Z`);
  for (const gap of gaps) {
    dates.push(new Date(cursor).toISOString().slice(0, 10));
    cursor -= gap * 24 * 60 * 60 * 1000;
  }
  return dates;
}

/**
 * About 220 ticks and 174 sends over a year and 52 sessions, eight grades. December holds 14 sends
 * over 4 sessions; some summer weeks are skipped, so the weekly bars have honest gaps.
 */
export function establishedFacts(): ProfileTickFact[] {
  climbCounter = 0;
  const december: SessionSpec[] = [
    { date: '2026-12-02', sends: [GRADE_IDS[2], GRADE_IDS[1], GRADE_IDS[2], GRADE_IDS[3]], flashes: [1, 3] },
    { date: '2026-12-05', sends: [GRADE_IDS[1], GRADE_IDS[3], GRADE_IDS[2]], attempts: 2 },
    { date: '2026-12-09', sends: [GRADE_IDS[2], GRADE_IDS[4]], flashes: [0] },
    {
      date: '2026-12-12',
      sends: [GRADE_IDS[1], GRADE_IDS[3], GRADE_IDS[2], GRADE_IDS[3], GRADE_IDS[4]],
      flashes: [0, 2],
      attempts: 3,
    },
  ];
  // 48 earlier sessions, most a few days apart, with gaps of a week or more now and then.
  const gaps = [
    3, 4, 3, 11, 3, 4, 3, 4, 3, 17, 4, 3, 4, 3, 4, 3, 4, 10, 3, 4, 3, 4, 3, 4, 3, 4, 3, 9, 4, 3, 4, 3, 4, 3, 4, 3, 4, 3,
    4, 3, 4, 3, 4, 3, 4, 3, 4, 3,
  ];
  const earlierDates = datesBackFrom('2026-11-28', gaps);
  const earlier: SessionSpec[] = earlierDates.map((date, index) => {
    const grades = [GRADE_IDS[index % 5], GRADE_IDS[(index + 1) % 6], GRADE_IDS[(index + 3) % 7]];
    if (index % 11 === 4) {
      grades.push(GRADE_IDS[7]);
    }
    return { date, sends: grades, flashes: index % 3 === 0 ? [0] : [], attempts: index % 2 };
  });
  return [...earlier.reverse(), ...december].flatMap(sessionFacts);
}

/** 8 sends over 2 sessions in November, three grades, nothing in December. */
export function typicalFacts(): ProfileTickFact[] {
  climbCounter = 500;
  return [
    { date: '2026-11-08', sends: [GRADE_IDS[0], GRADE_IDS[1], GRADE_IDS[0], GRADE_IDS[1]] },
    { date: '2026-11-22', sends: [GRADE_IDS[1], GRADE_IDS[2], GRADE_IDS[1], GRADE_IDS[2]], flashes: [1] },
  ].flatMap(sessionFacts);
}

/**
 * The typical climber's November, then 4 sends over 2 sessions in December so far: a short month
 * still running, whose recap must tell December alone.
 */
export function shortMonthFacts(): ProfileTickFact[] {
  const november = typicalFacts();
  return [
    ...november,
    ...[
      { date: '2026-12-03', sends: [GRADE_IDS[1], GRADE_IDS[0]], attempts: 1 },
      { date: '2026-12-10', sends: [GRADE_IDS[2], GRADE_IDS[1]], flashes: [1] },
    ].flatMap(sessionFacts),
  ];
}

/** One session, this week: the weekly bars with a single active week, the current one. */
export function thisWeekOnlyFacts(): ProfileTickFact[] {
  climbCounter = 600;
  return sessionFacts({ date: '2026-12-12', sends: [GRADE_IDS[1], GRADE_IDS[2], GRADE_IDS[2]], flashes: [0] });
}

/** Two sessions in spring 2025: sends in the climber's history, none in the last 12 weeks. */
export function longAgoFacts(): ProfileTickFact[] {
  climbCounter = 700;
  return [
    { date: '2025-04-06', sends: [GRADE_IDS[2], GRADE_IDS[3]] },
    { date: '2025-04-13', sends: [GRADE_IDS[3]] },
  ].flatMap(sessionFacts);
}

/**
 * The established climber plus a Tension logbook: every third tick of the Kilter one, copied to a
 * Tension layout, so the Grades screen has two boards to break down.
 */
export function multiBoardFacts(): ProfileTickFact[] {
  const kilter = establishedFacts();
  const tension = kilter
    .filter((_fact, index) => index % 3 === 0)
    .map((fact) => ({
      ...fact,
      uuid: `${fact.uuid}-tension`,
      climbUuid: `${fact.climbUuid}-tension`,
      boardType: 'tension',
      layoutId: 9,
      sessionId: `${fact.sessionId}-tension`,
    }));
  return [...kilter, ...tension];
}

/** Two sessions in spring 2025 and two in November 2026: months between them with nothing logged. */
export function gappedFacts(): ProfileTickFact[] {
  return [...longAgoFacts(), ...typicalFacts()];
}

export function emptyFacts(): ProfileTickFact[] {
  return [];
}
