import type { ProfileSummaryData } from '@boardsesh/graphql/operations';
import { buildProfileSummary } from '@boardsesh/profile-stats';
import { describe, expect, it } from 'vitest';
import { establishedFacts, PROFILE_STORY_NOW } from '../../../dev/fixtures/profile-summary-facts';
import { isReadableProfileSummary, toProfileSummary, toYearRecapTopSendCards } from '../adapter';

// The year recap through the adapter: what the server sends for a year scope, read back
// into the shapes the year story draws, and a kept answer from before the field existed.

function yearData(year: number): ProfileSummaryData {
  return buildProfileSummary({
    facts: establishedFacts(),
    scope: { period: 'year', year },
    timeZone: 'UTC',
    now: PROFILE_STORY_NOW,
    perspective: 'self',
  });
}

describe('year recap adapter', () => {
  it('reads a ready year back exactly as the builder wrote it', () => {
    const data = yearData(2026);
    expect(data.yearRecap?.status).toBe('ready');

    expect(toProfileSummary(data, 'self').yearRecap).toEqual(data.yearRecap);
  });

  it('reads a thin year as its count, without a recap', () => {
    const data = { ...yearData(2026), yearRecap: { year: 2024, status: 'belowThreshold', sends: 6, recap: null } };

    expect(toProfileSummary(data as ProfileSummaryData, 'self').yearRecap).toEqual({
      status: 'belowThreshold',
      year: 2024,
      sends: 6,
    });
  });

  it('reads a month scope as no year recap', () => {
    const data = buildProfileSummary({
      facts: establishedFacts(),
      scope: { period: 'month' },
      timeZone: 'UTC',
      now: PROFILE_STORY_NOW,
      perspective: 'self',
    });
    expect(toProfileSummary(data, 'self').yearRecap).toBeNull();
  });

  it('still draws an answer kept before the year recap existed', () => {
    const { yearRecap: _yearRecap, ...kept } = yearData(2026);

    expect(isReadableProfileSummary(kept)).toBe(true);
    expect(toProfileSummary(kept as ProfileSummaryData, 'self').yearRecap).toBeNull();
    expect(toYearRecapTopSendCards(kept as ProfileSummaryData)).toEqual([]);
  });

  it('reads a year from a server before the top board as one without it', () => {
    const data = yearData(2026);
    const recap = data.yearRecap?.recap;
    if (!recap) {
      throw new Error('expected a ready year');
    }
    expect(recap.topBoard).not.toBeNull();
    const { topBoard: _topBoard, ...older } = recap;
    const kept = { ...data, yearRecap: { ...data.yearRecap, recap: older } } as ProfileSummaryData;

    const read = toProfileSummary(kept, 'self').yearRecap;
    expect(read?.status === 'ready' ? read.recap.topBoard : 'not ready').toBeNull();
  });

  it('turns the top climbs into cards, a plain tile where the server joined no art', () => {
    const data = yearData(2026);
    const cards = toYearRecapTopSendCards(data);
    const topSends = data.yearRecap?.recap?.topSends ?? [];

    expect(cards.map((card) => card.climbUuid)).toEqual(topSends.map((send) => send.climbUuid));
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.length).toBeLessThanOrEqual(3);
    expect(cards[0]).toMatchObject({ frames: '', layoutId: null, sizeId: 0, setIds: '' });
  });
});
