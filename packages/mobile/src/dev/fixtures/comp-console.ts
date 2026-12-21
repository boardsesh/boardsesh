import type { CompLiveCategory } from '@boardsesh/graphql/operations/comp-live';
import type { ConsoleCategoryRow } from '../../lib/comps/comp-console-model';
import type { JudgePadModel, PadEntrant, PadTapRow } from '../../lib/comps/comp-judge-pad-model';
import { STORY_CLIMBS } from './climbs';

// Fixtures for the judge pad and console stories (epic #8916, slice 6): one
// comp mid-category, as the pure view models the screens build. Names are the
// made-up climbers of `comps.ts`; climbs are the real Kilter frames.

const LIVES = 3;

function entrant(index: number, name: string | null, livesLeft: number, goes: number): PadEntrant {
  return { entrantUuid: `story-entrant-${index}`, name, runningOrder: index, livesLeft, lives: LIVES, goes };
}

const SAM = entrant(1, 'Sam Okafor', 2, 1);
const MIA = entrant(2, 'Mia Jansen', 3, 0);
const CLIMBER_3 = entrant(3, null, 3, 0);
const ANA = entrant(5, 'Ana Petrović', 1, 2);

function tap(id: string, kind: PadTapRow['kind'], who: PadEntrant, state: PadTapRow['state']): PadTapRow {
  return {
    id,
    kind,
    entrantUuid: who.entrantUuid,
    name: who.name,
    runningOrder: who.runningOrder,
    climbPosition: 2,
    state,
    reason: state === 'refused' ? 'rung_not_active' : null,
    canUndo: state === 'counted' || state === 'waiting',
    undoRefusal: null,
  };
}

function who({ entrantUuid, name, runningOrder }: PadEntrant) {
  return { entrantUuid, name, runningOrder };
}

const CLIMB = {
  rungUuid: 'story-rung-2',
  position: 2,
  name: STORY_CLIMBS[1].name,
  gradeLabel: 'V4',
};

/** Sam is up on climb 2 with two lives left, Mia and climber 3 behind. */
export const STORY_PAD_CLIMBER_UP: JudgePadModel = {
  categoryUuid: 'story-comp-category-open',
  categoryName: 'Open',
  status: 'live',
  climb: CLIMB,
  upNow: SAM,
  upNext: [MIA, CLIMBER_3],
  canScore: true,
  hostPrompt: null,
  lastUndoableEventId: 'story-tap-3',
  taps: [
    tap('story-tap-3', 'fall', SAM, 'counted'),
    tap('story-tap-2', 'top', ANA, 'counted'),
    tap('story-tap-1', 'fall', MIA, 'undone'),
  ],
  refusals: [],
};

/** Ana on her last life. */
export const STORY_PAD_LAST_LIFE: JudgePadModel = {
  ...STORY_PAD_CLIMBER_UP,
  upNow: ANA,
  upNext: [SAM, MIA],
  lastUndoableEventId: 'story-tap-4',
  taps: [tap('story-tap-4', 'fall', ANA, 'counted'), ...STORY_PAD_CLIMBER_UP.taps],
};

/**
 * The server turned two taps down: Mia's Sent (she had already sent the
 * climb) and an Undo of Sam's Fell (the server never got that go).
 */
export const STORY_PAD_REFUSED: JudgePadModel = {
  ...STORY_PAD_CLIMBER_UP,
  lastUndoableEventId: 'story-tap-3',
  taps: [
    { ...tap('story-tap-8', 'top', MIA, 'refused'), reason: 'already_topped' },
    { ...tap('story-tap-3', 'fall', SAM, 'counted'), undoRefusal: { reason: 'unknown_target' } },
    ...STORY_PAD_CLIMBER_UP.taps.slice(1),
  ],
  refusals: [
    { id: 'story-tap-8', kind: 'top', ...who(MIA), reason: 'already_topped' },
    { id: 'story-tap-7', kind: 'void', ...who(SAM), reason: 'unknown_target' },
  ],
};

/** Three taps made offline, still on the phone. */
export const STORY_PAD_OUTBOX_WAITING: JudgePadModel = {
  ...STORY_PAD_CLIMBER_UP,
  upNow: MIA,
  upNext: [CLIMBER_3, ANA],
  lastUndoableEventId: 'story-tap-6',
  taps: [
    tap('story-tap-6', 'fall', MIA, 'waiting'),
    tap('story-tap-5', 'top', SAM, 'waiting'),
    tap('story-tap-4', 'fall', SAM, 'waiting'),
    ...STORY_PAD_CLIMBER_UP.taps,
  ],
};

function liveCategory(overrides: Partial<CompLiveCategory>): CompLiveCategory {
  return {
    categoryUuid: 'story-comp-category-open',
    entrants: [],
    revision: 7,
    standings: [],
    status: 'live',
    upNext: [],
    ...overrides,
  };
}

const LIVE_RUNG = {
  rungUuid: 'story-rung-2',
  position: 2,
  inCount: 6,
  throughCount: 4,
  complete: false,
  hasNextRung: true,
};

function row(
  categoryUuid: string,
  name: string,
  overrides: Partial<ConsoleCategoryRow> & Pick<ConsoleCategoryRow, 'status' | 'moves'>,
): ConsoleCategoryRow {
  return {
    categoryUuid,
    name,
    climb: null,
    climbing: 0,
    through: 0,
    upNow: null,
    suggested: null,
    live: liveCategory({ categoryUuid, status: overrides.status }),
    ...overrides,
  };
}

const YOUTH_READY = row('story-comp-category-youth', 'Youth', { status: 'ready', moves: [] });

/** Before the start: both categories ready, the first can start. */
export const STORY_CONSOLE_IDLE: ConsoleCategoryRow[] = [
  row('story-comp-category-open', 'Open', { status: 'ready', moves: ['startCompCategory'] }),
  row('story-comp-category-youth', 'Youth', { status: 'ready', moves: ['startCompCategory'] }),
];

const OPEN_LIVE = row('story-comp-category-open', 'Open', {
  status: 'live',
  climb: { position: 2, name: STORY_CLIMBS[1].name },
  climbing: 6,
  through: 4,
  upNow: { name: 'Sam Okafor', runningOrder: 1 },
  moves: ['advanceCompRung', 'pauseCompCategory', 'swapCompRung', 'skipCompRung', 'endCompCategory'],
  live: liveCategory({ liveRung: LIVE_RUNG }),
});

/** Open is live on climb 2, Youth waits its turn. */
export const STORY_CONSOLE_LIVE: ConsoleCategoryRow[] = [OPEN_LIVE, YOUTH_READY];

/** Open is on a break. */
export const STORY_CONSOLE_BREAK: ConsoleCategoryRow[] = [
  {
    ...OPEN_LIVE,
    status: 'paused',
    moves: ['resumeCompCategory', 'swapCompRung', 'skipCompRung', 'endCompCategory'],
    live: liveCategory({ status: 'paused', liveRung: LIVE_RUNG }),
  },
  YOUTH_READY,
];

/** Open has finished and waits to be published; Youth can start. */
export const STORY_CONSOLE_FINISHED: ConsoleCategoryRow[] = [
  row('story-comp-category-open', 'Open', {
    status: 'finished',
    moves: ['reopenCompCategory', 'publishCompCategory'],
  }),
  row('story-comp-category-youth', 'Youth', { status: 'ready', moves: ['startCompCategory'] }),
];

/** Everyone is through climb 2: Next climb leads. */
export const STORY_CONSOLE_SUGGEST_NEXT: ConsoleCategoryRow[] = [
  { ...OPEN_LIVE, climbing: 0, through: 10, upNow: null, suggested: 'advanceCompRung' },
  YOUTH_READY,
];
