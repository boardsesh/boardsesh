/**
 * The recap share card and the app's recap story must say the same numbers.
 * The app builds its story pages (`buildRecapPages`) from whatever scope the
 * Profile shows, then asks for a card of the recap's month and board in the
 * summary's zone; the card route summarises that month on its own
 * (`recapCardDataOf`). Both must agree on sends, climbing days, sessions,
 * flashes, the hardest send and the days climbed, for a full month and for a
 * short one (under `RECAP_MIN_SENDS`), which is shared too.
 */
import { describe, expect, it } from 'vite-plus/test';
import {
  buildProfileSummary,
  buildRecapPages,
  createLocalCalendar,
  type ProfileSummaryScopeInput,
  type ProfileTickFact,
} from '@boardsesh/profile-stats';
import { recapCardDataOf } from '../services/og-family/profile-recap-model';

/** Tuesday 15 December 2026, 04:00 UTC. */
const NOW = Date.parse('2026-12-15T04:00:00Z');

let sequence = 0;
function fact(overrides: Partial<ProfileTickFact> & Pick<ProfileTickFact, 'climbedAt'>): ProfileTickFact {
  sequence += 1;
  return {
    uuid: `recap-contract-${String(sequence).padStart(4, '0')}`,
    boardType: 'kilter',
    layoutId: 1,
    climbUuid: `climb-${sequence}`,
    climbName: `Climb ${sequence}`,
    angle: 40,
    isMirror: false,
    difficulty: 18,
    status: 'send',
    attemptCount: 1,
    dayPrecision: false,
    reportingDate: null,
    sessionId: null,
    inferredSessionId: null,
    origin: 'native',
    ...overrides,
  };
}

/**
 * Two boards over November and December, with sends just either side of
 * midnight UTC so the zone moves them between days and months, repeats of one
 * climb, flashes, an attempt-only day and an ungraded send.
 */
function logbook(): ProfileTickFact[] {
  const at = (iso: string, overrides: Partial<ProfileTickFact> = {}) => fact({ climbedAt: iso, ...overrides });
  return [
    at('2026-11-30T23:30:00Z', { status: 'flash' }),
    at('2026-12-01T00:30:00Z'),
    at('2026-12-01T01:00:00Z', { difficulty: 24 }),
    at('2026-12-03T19:00:00Z', { status: 'flash' }),
    at('2026-12-03T19:30:00Z', { climbUuid: 'repeat' }),
    at('2026-12-03T20:00:00Z', { climbUuid: 'repeat' }),
    at('2026-12-06T23:50:00Z'),
    at('2026-12-07T00:10:00Z', { difficulty: null }),
    at('2026-12-09T18:00:00Z', { status: 'attempt', climbUuid: 'project' }),
    at('2026-12-10T18:00:00Z', { boardType: 'tension', layoutId: 9, difficulty: 22 }),
    at('2026-12-10T18:20:00Z', { boardType: 'tension', layoutId: 9 }),
    at('2026-12-11T18:00:00Z', { difficulty: 19 }),
    at('2026-12-11T18:10:00Z'),
    at('2026-12-11T18:20:00Z', { status: 'flash', difficulty: 17 }),
    at('2026-12-12T17:00:00Z', { difficulty: 20 }),
    at('2026-12-12T17:10:00Z'),
    at('2026-12-12T17:20:00Z', { status: 'flash' }),
    at('2026-12-14T23:59:00Z'),
    at('2026-12-15T00:01:00Z', { difficulty: 21 }),
  ];
}

/** Three November sends mid-month, a flash and a Tension one among them, and an attempt, before `logbook`. */
function shortNovember(): ProfileTickFact[] {
  return [
    fact({ climbedAt: '2026-11-10T12:00:00Z', status: 'flash' }),
    fact({ climbedAt: '2026-11-10T12:20:00Z', difficulty: 22 }),
    fact({ climbedAt: '2026-11-17T12:00:00Z', boardType: 'tension', layoutId: 9 }),
    fact({ climbedAt: '2026-11-18T12:00:00Z', status: 'attempt', climbUuid: 'november-project' }),
    ...logbook(),
  ];
}

/**
 * A short year: two November sends, then a December still running with three
 * Kilter sends (a flash among them), an attempt and one Tension send. Every
 * tick sits at noon UTC, so it stays on its day in every zone below.
 */
function shortDecember(): ProfileTickFact[] {
  return [
    fact({ climbedAt: '2026-11-12T12:00:00Z' }),
    fact({ climbedAt: '2026-11-20T12:00:00Z', difficulty: 21 }),
    fact({ climbedAt: '2026-12-05T12:00:00Z', status: 'flash' }),
    fact({ climbedAt: '2026-12-05T12:30:00Z', status: 'attempt', climbUuid: 'december-project' }),
    fact({ climbedAt: '2026-12-09T12:00:00Z', difficulty: 23 }),
    fact({ climbedAt: '2026-12-12T12:00:00Z', boardType: 'tension', layoutId: 9, difficulty: 20 }),
  ];
}

const ZONES = ['UTC', 'Pacific/Kiritimati', 'Etc/GMT+12', 'America/Los_Angeles', 'Australia/Sydney'];
const SCOPES: Array<{ name: string; scope: ProfileSummaryScopeInput }> = [
  { name: 'this month, every board', scope: { period: 'month' } },
  { name: 'this month, one board', scope: { period: 'month', boardType: 'kilter' } },
  { name: 'this year', scope: { period: 'year' } },
  { name: 'all time, one board', scope: { period: 'allTime', boardType: 'kilter' } },
];
const SHORT_SCOPES: Array<{ name: string; scope: ProfileSummaryScopeInput }> = [
  { name: 'a short past month, every board', scope: { period: 'month', month: '2026-11' } },
  { name: 'a short past month, one board', scope: { period: 'month', month: '2026-11', boardType: 'kilter' } },
];
/** December still running and short, reached from every scope whose hero link plays it. */
const RUNNING_SHORT_SCOPES: Array<{ name: string; scope: ProfileSummaryScopeInput }> = [
  { name: 'a short month still running', scope: { period: 'month' } },
  { name: 'a one-send month still running', scope: { period: 'month', boardType: 'tension' } },
  { name: 'a short year, its latest month', scope: { period: 'year' } },
  { name: 'all time, its latest month short', scope: { period: 'allTime', boardType: 'kilter' } },
];

/** The app's story for `scope` read in `timeZone`, and the card the closing page would share, which it returns. */
function expectCardToMatchStory(
  facts: readonly ProfileTickFact[],
  scope: ProfileSummaryScopeInput,
  timeZone: string,
  kind: 'full' | 'soFar',
) {
  // What the app opens: the Profile's scope, read in the device zone.
  const summary = buildProfileSummary({ facts, scope, timeZone, now: NOW, perspective: 'self' });
  const recap = summary.recap;
  if (recap?.kind !== kind) {
    throw new Error(`Expected a ${kind} recap, got ${recap?.kind ?? 'none'}`);
  }
  const today = createLocalCalendar(summary.scope.timeZone).dateOf(NOW);
  const closing = buildRecapPages(recap, summary, today).at(-1);
  if (closing?.kind !== 'share' || !closing.shareable) {
    throw new Error('A recap on every layout ends on a shareable closing page');
  }

  // What the card route reads: the link's month, board and the summary's zone.
  const cardSummary = buildProfileSummary({
    facts,
    scope: { period: 'month', month: closing.month, boardType: closing.boardType },
    timeZone: summary.scope.timeZone,
    now: NOW,
    perspective: 'self',
  });
  const card = recapCardDataOf(cardSummary, facts, NOW);

  expect(card).toMatchObject({
    month: closing.month,
    kind,
    sends: closing.sends,
    climbingDays: closing.climbingDays,
    sessions: closing.sessions,
    flashes: closing.flashes,
    hardest: closing.hardest,
    climbedDates: closing.days.climbedDates,
    today: closing.days.today,
  });
  return card;
}

describe('the recap share card and the recap story', () => {
  for (const timeZone of ZONES) {
    for (const { name, scope } of SCOPES) {
      it(`agree in ${timeZone} for ${name}`, () => {
        expectCardToMatchStory(logbook(), scope, timeZone, 'full');
      });
    }
    for (const { name, scope } of SHORT_SCOPES) {
      it(`agree in ${timeZone} for ${name}`, () => {
        expectCardToMatchStory(shortNovember(), scope, timeZone, 'soFar');
      });
    }
    for (const { name, scope } of RUNNING_SHORT_SCOPES) {
      it(`agree in ${timeZone} for ${name}`, () => {
        const card = expectCardToMatchStory(shortDecember(), scope, timeZone, 'soFar');
        // The card marks the days still to come, as the story's strip and calendar do.
        expect(card).toMatchObject({ month: '2026-12', today: expect.stringMatching(/^2026-12-1[45]$/) });
      });
    }
  }
});
