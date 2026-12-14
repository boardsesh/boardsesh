/**
 * The recap share card and the app's recap story must say the same numbers.
 * The app builds its story pages (`buildRecapPages`) from whatever scope the
 * Profile shows, then asks for a card of the recap's month and board in the
 * summary's zone; the card route summarises that month on its own
 * (`recapCardDataOf`). Both must agree on sends, climbing days, sessions,
 * flashes, the hardest send and the days climbed.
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

const ZONES = ['UTC', 'Pacific/Kiritimati', 'Etc/GMT+12', 'America/Los_Angeles', 'Australia/Sydney'];
const SCOPES: Array<{ name: string; scope: ProfileSummaryScopeInput }> = [
  { name: 'this month, every board', scope: { period: 'month' } },
  { name: 'this month, one board', scope: { period: 'month', boardType: 'kilter' } },
  { name: 'this year', scope: { period: 'year' } },
  { name: 'all time, one board', scope: { period: 'allTime', boardType: 'kilter' } },
];

describe('the recap share card and the recap story', () => {
  for (const timeZone of ZONES) {
    for (const { name, scope } of SCOPES) {
      it(`agree in ${timeZone} for ${name}`, () => {
        const facts = logbook();
        // What the app opens: the Profile's scope, read in the device zone.
        const summary = buildProfileSummary({ facts, scope, timeZone, now: NOW, perspective: 'self' });
        const recap = summary.recap;
        expect(recap?.kind).toBe('full');
        if (!recap) {
          return;
        }
        const today = createLocalCalendar(summary.scope.timeZone).dateOf(NOW);
        const closing = buildRecapPages(recap, summary, today).at(-1);
        if (closing?.kind !== 'share' || !closing.shareable) {
          throw new Error('A full recap ends on a shareable closing page');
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
          kind: 'full',
          sends: closing.sends,
          climbingDays: closing.climbingDays,
          sessions: closing.sessions,
          flashes: closing.flashes,
          hardest: closing.hardest,
          climbedDates: closing.days?.climbedDates,
          today: closing.days?.today ?? null,
        });
      });
    }
  }
});
