import type { ProfileSummaryData } from '@boardsesh/graphql/operations';
import { buildProfileSummary } from '@boardsesh/profile-stats';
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
