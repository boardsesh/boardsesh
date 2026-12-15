import type { ProfileSummaryData } from '@boardsesh/graphql/operations';
import { buildProfileSummary, type ProfileTickFact } from '@boardsesh/profile-stats';
import { describe, expect, it } from 'vitest';
import { establishedFacts, PROFILE_STORY_NOW, shortMonthFacts } from '../../../dev/fixtures/profile-summary-facts';
import { isReadableProfileSummary, toProfileSummary } from '../adapter';

// The month recap through the adapter: a short month read back as the builder wrote it, and an
// answer from a server before short months told the month, whose short recap was all time.

function monthData(facts: ReturnType<typeof establishedFacts>): ProfileSummaryData {
  return buildProfileSummary({
    facts,
    scope: { period: 'month' },
    timeZone: 'UTC',
    now: PROFILE_STORY_NOW,
    perspective: 'self',
  });
}

describe('month recap adapter', () => {
  it.each([
    ['a full month', establishedFacts(), 'full'],
    ['a short month', shortMonthFacts(), 'soFar'],
  ] as const)('reads %s back exactly as the builder wrote it', (_label, facts, kind) => {
    const data = monthData([...facts]);
    expect(data.recap?.kind).toBe(kind);

    expect(toProfileSummary(data, 'self').recap).toEqual(data.recap);
  });

  it.each(['UTC', 'Pacific/Kiritimati', 'Etc/GMT+12', 'America/Los_Angeles'])(
    'keeps a session across midnight at the month’s end and a day-only import in %s',
    (timeZone) => {
      const tick = (overrides: Partial<ProfileTickFact> & Pick<ProfileTickFact, 'uuid' | 'climbedAt'>) =>
        ({
          boardType: 'kilter',
          layoutId: 1,
          climbUuid: overrides.uuid,
          climbName: null,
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
        }) satisfies ProfileTickFact;
      const facts = [
        tick({ uuid: 'before-midnight', climbedAt: '2026-11-30T23:30:00Z', sessionId: 'across-midnight' }),
        tick({ uuid: 'after-midnight', climbedAt: '2026-12-01T00:30:00Z', sessionId: 'across-midnight' }),
        // A day-only import keeps its reported day in every zone, in a session keyed by that day.
        tick({
          uuid: 'imported',
          climbedAt: '2026-12-01T00:00:00Z',
          dayPrecision: true,
          reportingDate: '2026-12-01',
          origin: 'aurora_pull',
        }),
      ];
      const recaps = ['2026-11', '2026-12'].map((month) => {
        const data: ProfileSummaryData = buildProfileSummary({
          facts,
          scope: { period: 'month', month },
          timeZone,
          now: PROFILE_STORY_NOW,
          perspective: 'self',
        });
        expect(toProfileSummary(data, 'self').recap).toEqual(data.recap);
        return data.recap;
      });
      // Every send lands in one of the two months, whichever zone splits them.
      expect(recaps.reduce((sends, recap) => sends + (recap?.totals.sends ?? 0), 0)).toBe(3);
    },
  );

  it('reads an older server’s all-time story as no recap, never under the month’s name', () => {
    const data = monthData(shortMonthFacts());
    const recap = data.recap!;
    // What that server sent for a short December: the latest sends of all time, November's too.
    const november = { ...recap.sessions[0], key: 'session:story-session-2026-11-22', date: '2026-11-22' };
    const allTime = { ...data, recap: { ...recap, sessions: [november, ...recap.sessions] } };

    expect(isReadableProfileSummary(allTime)).toBe(true);
    expect(toProfileSummary(allTime, 'self').recap).toBeNull();
  });
});
