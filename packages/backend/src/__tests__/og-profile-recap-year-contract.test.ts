/**
 * The year recap share card and the app's year story must say the same
 * numbers. The app builds its story pages (`buildYearRecapPages`) from the
 * year summary it plays, then asks for a card of that year and board in the
 * summary's zone; the card route summarises that year on its own
 * (`yearRecapCardDataOf`) from the year's window of ticks. Both must agree on sends, climbing days, sessions,
 * flashes, the hardest send, every month's bar and the top board's name and share.
 */
import { describe, expect, it } from 'vite-plus/test';
import { boardLayoutName } from '@boardsesh/board-config';
import {
  buildProfileSummary,
  buildYearBoardRing,
  buildYearRecapPages,
  createLocalCalendar,
  type ProfileSummaryScopeInput,
  type ProfileTickFact,
} from '@boardsesh/profile-stats';
import { recapYearFactsWindow, yearRecapCardDataOf } from '../services/og-family/profile-year-recap-model';

/** The ticks the card route's select returns for `year`: only those inside its `climbed_at` window. */
function factsInYearWindow(facts: readonly ProfileTickFact[], year: number): ProfileTickFact[] {
  const window = recapYearFactsWindow(year);
  const from = Date.parse(`${window.from.replace(' ', 'T')}Z`);
  const to = Date.parse(`${window.to.replace(' ', 'T')}Z`);
  return facts.filter((entry) => {
    const climbedAt = Date.parse(entry.climbedAt);
    return climbedAt >= from && climbedAt < to;
  });
}

let sequence = 0;
function fact(overrides: Partial<ProfileTickFact> & Pick<ProfileTickFact, 'climbedAt'>): ProfileTickFact {
  sequence += 1;
  return {
    uuid: `year-contract-${String(sequence).padStart(4, '0')}`,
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
 * Two boards over 2025 and 2026, with sends just either side of midnight UTC
 * on New Year's Eve so the zone moves them between years, repeats of one climb
 * across months, flashes, an attempt-only day and an ungraded send.
 */
function logbook(): ProfileTickFact[] {
  const at = (iso: string, overrides: Partial<ProfileTickFact> = {}) => fact({ climbedAt: iso, ...overrides });
  return [
    at('2025-03-04T18:00:00Z'),
    at('2025-03-04T18:20:00Z', { status: 'flash' }),
    at('2025-06-11T18:00:00Z', { difficulty: 23 }),
    at('2025-06-11T18:30:00Z', { boardType: 'tension', layoutId: 9, difficulty: 21 }),
    at('2025-09-02T19:00:00Z', { climbUuid: 'repeat' }),
    at('2025-12-31T11:30:00Z'),
    at('2025-12-31T23:30:00Z', { status: 'flash' }),
    at('2026-01-01T00:30:00Z', { difficulty: 24 }),
    at('2026-01-01T13:00:00Z'),
    at('2026-02-03T19:00:00Z', { climbUuid: 'repeat' }),
    at('2026-02-03T19:30:00Z', { difficulty: null }),
    at('2026-03-09T18:00:00Z', { status: 'attempt', climbUuid: 'project' }),
    at('2026-04-10T18:00:00Z', { boardType: 'tension', layoutId: 9, difficulty: 22 }),
    at('2026-04-10T18:20:00Z', { boardType: 'tension', layoutId: 9 }),
    at('2026-05-11T18:00:00Z', { difficulty: 19 }),
    at('2026-05-11T18:10:00Z'),
    at('2026-07-11T18:20:00Z', { status: 'flash', difficulty: 17 }),
    at('2026-08-12T17:00:00Z', { difficulty: 20 }),
    at('2026-10-12T17:10:00Z'),
    at('2026-11-30T23:59:00Z', { status: 'flash' }),
    at('2026-12-01T00:01:00Z', { difficulty: 21 }),
    at('2026-12-14T23:59:00Z'),
    // Ten more 2025 sends, so 2025 clears the threshold in every zone.
    ...Array.from({ length: 10 }, (_, index) =>
      at(`2025-07-${String(index + 10).padStart(2, '0')}T12:00:00Z`, { difficulty: 16 + (index % 5) }),
    ),
  ];
}

const ZONES = ['UTC', 'Pacific/Kiritimati', 'Etc/GMT+12', 'America/Los_Angeles', 'Australia/Sydney'];
const SCOPES: Array<{ name: string; scope: ProfileSummaryScopeInput }> = [
  { name: 'this year, every board', scope: { period: 'year' } },
  { name: 'this year, one board', scope: { period: 'year', boardType: 'kilter' } },
  { name: 'last year, every board', scope: { period: 'year', year: 2025 } },
];
const MOMENTS = [
  { name: 'in December', now: Date.parse('2026-12-15T04:00:00Z') },
  { name: 'in the running year', now: Date.parse('2026-11-20T04:00:00Z') },
];

describe('the year recap share card and the year recap story', () => {
  for (const { name: moment, now } of MOMENTS) {
    for (const timeZone of ZONES) {
      for (const { name, scope } of SCOPES) {
        it(`agree in ${timeZone} for ${name}, ${moment}`, () => {
          const facts = logbook();
          // What the app plays: a year summary, read in the device zone.
          const summary = buildProfileSummary({ facts, scope, timeZone, now, perspective: 'self' });
          const yearRecap = summary.yearRecap;
          if (yearRecap?.status !== 'ready') {
            throw new Error(`expected a year recap, got ${yearRecap?.status ?? 'none'}`);
          }
          const today = createLocalCalendar(summary.scope.timeZone).dateOf(now);
          const pages = buildYearRecapPages(yearRecap, summary.scope, today);
          const closing = pages.at(-1);
          if (closing?.kind !== 'yearShare' || !closing.shareable) {
            throw new Error('A year recap ends on a shareable closing page');
          }
          const topBoardPage = pages.find((page) => page.kind === 'yearTopBoard');
          const topBoard =
            topBoardPage?.kind === 'yearTopBoard'
              ? {
                  name: boardLayoutName(topBoardPage.board.boardType, topBoardPage.board.layoutId),
                  percent: buildYearBoardRing(topBoardPage.board)[0].percent,
                  spray: false,
                }
              : null;

          // What the card route reads: the link's year, board and the summary's zone, from the
          // year's window of ticks only, where the app read the whole logbook.
          const cardSummary = buildProfileSummary({
            facts: factsInYearWindow(facts, closing.year),
            scope: { period: 'year', year: closing.year, boardType: closing.boardType },
            timeZone: summary.scope.timeZone,
            now,
            perspective: 'self',
          });
          const card = yearRecapCardDataOf(cardSummary, now);

          expect(card).toEqual({
            year: closing.year,
            soFar: closing.soFar,
            sends: closing.sends,
            climbingDays: closing.climbingDays,
            sessions: closing.sessions,
            flashes: closing.flashes,
            hardest: closing.hardest,
            months: closing.months.map(({ month, sends, upcoming }) => ({ month, sends, upcoming })),
            topBoard,
          });
          // A year read on every board names its board on the card; one narrowed to a board does not.
          expect(topBoard === null).toBe(closing.boardType !== null);
        });
      }
    }
  }

  it('moves a send at 23:30 on New Year’s Eve into the year its zone saw', () => {
    const now = Date.parse('2026-12-15T04:00:00Z');
    const sendsIn = (year: number, timeZone: string) =>
      buildProfileSummary({ facts: logbook(), scope: { period: 'year', year }, timeZone, now, perspective: 'self' })
        .yearRecap?.sends;

    // 31 December 23:30 UTC is 1 January 10:30 in Sydney; 1 January 00:30 UTC is still 31 December in Los Angeles.
    expect((sendsIn(2025, 'UTC') ?? 0) + (sendsIn(2026, 'UTC') ?? 0)).toBe(
      (sendsIn(2025, 'Australia/Sydney') ?? 0) + (sendsIn(2026, 'Australia/Sydney') ?? 0),
    );
    expect(sendsIn(2026, 'Australia/Sydney')).toBe((sendsIn(2026, 'UTC') ?? 0) + 1);
    expect(sendsIn(2025, 'America/Los_Angeles')).toBe((sendsIn(2025, 'UTC') ?? 0) + 1);
  });
});
