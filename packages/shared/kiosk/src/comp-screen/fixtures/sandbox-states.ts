/**
 * The Sandbox comp at the moments each TV state shows. Every go is a real
 * score event folded by `@boardsesh/comp-scoring`, so lives, places and who
 * is up are what the fold says, not what a fixture author guessed.
 */
import type { CategoryStatus } from '@boardsesh/comp-scoring';
import type { CompLastCall, CompLiveSnapshot, CompLivePhase, CompPublic } from '../snapshot-types';
import { simulateFixtureCategory, type FixtureCategory, type FixtureRun } from './simulate';
import { OPEN_A, OPEN_B, OPEN_C, SANDBOX_COMP_UUID, compDayTime, entrantUuid, fixtureUuid } from './sandbox-roster';

type Goes = Record<string, string>;

function byName(category: FixtureCategory, goes: Record<string, string>): Goes {
  return Object.fromEntries(Object.entries(goes).map(([name, script]) => [entrantUuid(category, name), script]));
}

/** Open C through climb 4: Tia, Una, Kai and Alexandra are out. */
const OPEN_C_FIRST_FOUR: Record<string, string> = {
  'Mia R.': 'T|T|T|T',
  'Ana P.': 'FT|T|T|FT',
  'Jo W.': 'T|FT|T|T',
  'Bea N.': 'T|T|FT|T',
  'Tia M.': 'T|FT|FT|F',
  'Una Castellanos': 'FT|T|FF',
  '#7': '||T|T',
  'Sam K.': '||T|T',
  'Leo T.': '||T|FT',
  'Raf D.': '||FT|T',
  'Ned O.': '||T|T',
  'Kai P.': '||T|FFF',
  'Ola F.': '||FT|T',
  'Alexandra Petrov': '||FFF',
  'Gus H.': '||T|FT',
};

function extend(base: Record<string, string>, later: Record<string, string[]>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(base).map(([name, script]) => [name, [script, ...(later[name] ?? [])].join('|')]),
  );
}

/** Climb 5 under way: Mia on the mat on her second go, Ola just out. */
const OPEN_C_CLIMB_5 = extend(OPEN_C_FIRST_FOUR, {
  'Mia R.': ['F'],
  'Ana P.': ['T'],
  'Jo W.': ['FT'],
  'Bea N.': ['F'],
  '#7': ['F'],
  'Sam K.': ['T'],
  'Leo T.': ['F'],
  'Raf D.': ['FT'],
  'Ned O.': ['T'],
  'Ola F.': ['FF'],
  'Gus H.': ['F'],
});

/** Climb 8: Mia, Jo, Sam and Ned started it; Ned has topped, Jo is out. */
const OPEN_C_CLIMB_8 = extend(OPEN_C_FIRST_FOUR, {
  'Mia R.': ['T', 'T', 'FT', ''],
  'Ana P.': ['T', 'F'],
  'Jo W.': ['FT', 'T', 'T', 'F'],
  'Bea N.': ['FF'],
  '#7': ['FFF'],
  'Sam K.': ['T', 'FT', 'T', 'F'],
  'Leo T.': ['FF'],
  'Raf D.': ['FT', 'F'],
  'Ned O.': ['T', 'T', 'FT', 'T'],
  'Ola F.': ['FF'],
  'Gus H.': ['FF'],
});

/** Open C after End category: Mia and Ned top climb 8. */
const OPEN_C_FINISHED = { ...OPEN_C_CLIMB_8, 'Mia R.': 'T|T|T|T|T|T|FT|T', 'Sam K.': '||T|T|T|FT|T|FT' };

const OPEN_B_FINISHED: Record<string, string> = {
  'Zoe K.': 'T|T|T|T|FT|T|FF',
  'Elle R.': 'T|FT|T|T|T|FF',
  'Nia T.': 'T|T|FT|T|FT|F',
  'Ruth A.': 'T|T|FFF',
  'Lou B.': 'FT|FF',
  'Max W.': '||T|T|T|T|T',
  'Joel P.': '||T|FT|T|T|FT',
  'Ravi M.': '||T|T|FT|T|FF',
  'Dan E.': '||T|FT|T|FF',
  'Ike C.': '||FT|T|FF',
  'Theo V.': '||T|FFF',
  'Remy S.': '||FFF',
};

const OPEN_A_FINISHED: Record<string, string> = {
  'Lena H.': 'T|T|T|FT|T|T|FF',
  'Cass V.': 'T|FT|T|T|FF',
  'Pia G.': 'FT|T|T|FT|F',
  'Fern O.': 'T|FFF',
  'Tom B.': '||T|T|T|T|T|T',
  'Arlo J.': '||T|T|FT|T|T|FF',
  'Finn S.': '||T|FT|T|T|FT|F',
  'Hugo L.': '||T|T|FFF',
  'Ezra N.': '||FT|FF',
  'Moss D.': '||FFF',
};

function run(
  status: CategoryStatus,
  reached: number | null,
  live: boolean,
  goes: Goes,
  estimatedStartAt: string,
): FixtureRun {
  return { status, reachedPosition: reached, reachedIsLive: live, goes, estimatedStartAt };
}

const notStarted = (estimatedStartAt: string): FixtureRun => run('ready', null, false, {}, estimatedStartAt);

/** The first `checkedIn` climbers have checked in; the rest are registered. No-shows stay no-shows. */
function withCheckIns(category: FixtureCategory, checkedIn: number): FixtureCategory {
  return {
    ...category,
    entrants: category.entrants.map((entrant, index) => {
      if (entrant.status === 'no_show') {
        return entrant;
      }
      return { ...entrant, status: index < checkedIn ? 'checked_in' : 'registered' };
    }),
  };
}

interface SnapshotInput {
  phase: CompLivePhase;
  compStatus: CompPublic['status'];
  categories: [FixtureCategory, FixtureRun][];
  liveCategoryUuid: string | null;
  serverTime: string;
  lastCall?: {
    kind: CompLastCall['kind'];
    entrant: string;
    category: FixtureCategory;
    position: number;
    ageMs: number;
  };
}

function snapshot(input: SnapshotInput): CompLiveSnapshot {
  const simulated = input.categories.map(([category, categoryRun]) => simulateFixtureCategory(category, categoryRun));
  const serverMs = Date.parse(input.serverTime);
  const call = input.lastCall;
  return {
    comp: {
      uuid: SANDBOX_COMP_UUID,
      gymUuid: fixtureUuid(9, 1),
      boardUuid: fixtureUuid(9, 2),
      boardName: 'Tension Board 2',
      name: 'TB2 Comp',
      description: null,
      registrationUrl: null,
      startsAt: compDayTime(14),
      status: input.compStatus,
      categories: simulated.map((category) => category.publicCategory),
    },
    phase: input.phase,
    liveCategoryUuid: input.liveCategoryUuid,
    revision: 12,
    lastSeq: Math.max(0, ...simulated.map((category) => category.lastSeq ?? 0)) || null,
    serverTime: input.serverTime,
    categories: simulated.map((category) => category.live),
    lastCall: call
      ? {
          kind: call.kind,
          entrantUuid: entrantUuid(call.category, call.entrant),
          rungUuid: call.category.rungs[call.position - 1].uuid,
          at: new Date(serverMs - call.ageMs).toISOString(),
        }
      : null,
  };
}

const C_START = compDayTime(15);
const B_START = compDayTime(16, 50);
const A_START = compDayTime(19);

export const COMP_SCREEN_FIXTURE_NAMES = [
  'lead-up',
  'doors-open',
  'category-starting',
  'climb-live',
  'climb-live-call',
  'climb-live-final-four',
  'break',
  'category-finished',
  'comp-finished',
] as const;
export type CompScreenFixtureName = (typeof COMP_SCREEN_FIXTURE_NAMES)[number];

export interface CompScreenFixture {
  name: CompScreenFixtureName;
  snapshot: CompLiveSnapshot;
  /** Server-clock epoch ms to render the fixture at. */
  now: number;
}

function climbLive(
  goes: Record<string, string>,
  reached: number,
  status: CategoryStatus,
): [FixtureCategory, FixtureRun] {
  return [OPEN_C, run(status, reached, true, byName(OPEN_C, goes), C_START)];
}

const BUILDERS: Record<CompScreenFixtureName, () => Omit<CompScreenFixture, 'name' | 'now'> & { at: string }> = {
  'lead-up': () => {
    const at = compDayTime(18, 0, 5);
    const categories: [FixtureCategory, FixtureRun][] = [
      [withCheckIns(OPEN_C, 0), notStarted(C_START)],
      [withCheckIns(OPEN_B, 0), notStarted(compDayTime(16))],
      [withCheckIns(OPEN_A, 0), notStarted(A_START)],
    ];
    return {
      at,
      snapshot: snapshot({
        phase: 'upcoming',
        compStatus: 'scheduled',
        categories,
        liveCategoryUuid: null,
        serverTime: at,
      }),
    };
  },
  'doors-open': () => {
    const at = compDayTime(14, 25);
    const categories: [FixtureCategory, FixtureRun][] = [
      [withCheckIns(OPEN_C, 13), notStarted(C_START)],
      [withCheckIns(OPEN_B, 6), notStarted(compDayTime(16))],
      [withCheckIns(OPEN_A, 2), notStarted(A_START)],
    ];
    return {
      at,
      snapshot: snapshot({
        phase: 'upcoming',
        compStatus: 'scheduled',
        categories,
        liveCategoryUuid: null,
        serverTime: at,
      }),
    };
  },
  'category-starting': () => {
    const at = compDayTime(15, 2);
    const categories: [FixtureCategory, FixtureRun][] = [
      [OPEN_C, run('live', null, false, {}, C_START)],
      [OPEN_B, notStarted(compDayTime(16))],
      [OPEN_A, notStarted(A_START)],
    ];
    return {
      at,
      snapshot: snapshot({
        phase: 'live',
        compStatus: 'live',
        categories,
        liveCategoryUuid: OPEN_C.uuid,
        serverTime: at,
      }),
    };
  },
  'climb-live': () => {
    const at = compDayTime(15, 48);
    const categories = [
      climbLive(OPEN_C_CLIMB_5, 5, 'live'),
      [OPEN_B, notStarted(compDayTime(16, 20))],
      [OPEN_A, notStarted(A_START)],
    ] satisfies [FixtureCategory, FixtureRun][];
    return {
      at,
      snapshot: snapshot({
        phase: 'live',
        compStatus: 'live',
        categories,
        liveCategoryUuid: OPEN_C.uuid,
        serverTime: at,
      }),
    };
  },
  'climb-live-call': () => {
    const at = compDayTime(15, 49);
    const categories = [
      climbLive(OPEN_C_CLIMB_5, 5, 'live'),
      [OPEN_B, notStarted(compDayTime(16, 20))],
      [OPEN_A, notStarted(A_START)],
    ] satisfies [FixtureCategory, FixtureRun][];
    const lastCall = { kind: 'out' as const, entrant: 'Ola F.', category: OPEN_C, position: 5, ageMs: 2_000 };
    return {
      at,
      snapshot: snapshot({
        phase: 'live',
        compStatus: 'live',
        categories,
        liveCategoryUuid: OPEN_C.uuid,
        serverTime: at,
        lastCall,
      }),
    };
  },
  'climb-live-final-four': () => {
    const at = compDayTime(16, 31);
    const categories = [
      climbLive(OPEN_C_CLIMB_8, 8, 'live'),
      [OPEN_B, notStarted(B_START)],
      [OPEN_A, notStarted(A_START)],
    ] satisfies [FixtureCategory, FixtureRun][];
    // Climb 8 is the top of the ladder: topping it is a through-all call.
    const lastCall = { kind: 'through_all' as const, entrant: 'Ned O.', category: OPEN_C, position: 8, ageMs: 1_500 };
    return {
      at,
      snapshot: snapshot({
        phase: 'live',
        compStatus: 'live',
        categories,
        liveCategoryUuid: OPEN_C.uuid,
        serverTime: at,
        lastCall,
      }),
    };
  },
  break: () => {
    const at = compDayTime(16, 5);
    const categories = [
      climbLive(OPEN_C_CLIMB_5, 5, 'paused'),
      [OPEN_B, notStarted(compDayTime(16, 40))],
      [OPEN_A, notStarted(A_START)],
    ] satisfies [FixtureCategory, FixtureRun][];
    return {
      at,
      snapshot: snapshot({
        phase: 'break',
        compStatus: 'live',
        categories,
        liveCategoryUuid: OPEN_C.uuid,
        serverTime: at,
      }),
    };
  },
  'category-finished': () => {
    const at = compDayTime(16, 36);
    const categories: [FixtureCategory, FixtureRun][] = [
      [OPEN_C, run('finished', 8, false, byName(OPEN_C, OPEN_C_FINISHED), C_START)],
      [OPEN_B, notStarted(B_START)],
      [OPEN_A, notStarted(A_START)],
    ];
    return {
      at,
      snapshot: snapshot({
        phase: 'between_categories',
        compStatus: 'live',
        categories,
        liveCategoryUuid: null,
        serverTime: at,
      }),
    };
  },
  'comp-finished': () => {
    const at = compDayTime(21, 10);
    const categories: [FixtureCategory, FixtureRun][] = [
      [OPEN_C, run('finished', 8, false, byName(OPEN_C, OPEN_C_FINISHED), C_START)],
      [OPEN_B, run('finished', 7, false, byName(OPEN_B, OPEN_B_FINISHED), B_START)],
      [OPEN_A, run('finished', 8, false, byName(OPEN_A, OPEN_A_FINISHED), A_START)],
    ];
    return {
      at,
      snapshot: snapshot({
        phase: 'finished',
        compStatus: 'finished',
        categories,
        liveCategoryUuid: null,
        serverTime: at,
      }),
    };
  },
};

export function isCompScreenFixtureName(value: string): value is CompScreenFixtureName {
  return (COMP_SCREEN_FIXTURE_NAMES as readonly string[]).includes(value);
}

export function buildCompScreenFixture(name: CompScreenFixtureName): CompScreenFixture {
  const { at, snapshot: fixtureSnapshot } = BUILDERS[name]();
  return { name, snapshot: fixtureSnapshot, now: Date.parse(at) };
}
