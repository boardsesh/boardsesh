import { describe, expect, it } from 'vitest';
import { RATING_DAILY_CAP, RATING_SAME_VALUE_STREAK, ratingWindowBlockedTickUuids } from '../guards';
import { planRatingRows } from '../planners/rating';
import type { TickFact } from '../types';
import { accounts, climb, daysAfter, minutesAfter, NOON, rowsOf, tick } from './fixtures';

const ratingFacts = (ticks: TickFact[], climbs = [climb()]) => ({
  climbs,
  ticks,
  accounts: accounts('setter', 'rater', 'other'),
});

/** `count` rated sends by `userId` on distinct climbs, one a minute from `start`. */
function ratedSends(count: number, quality: (index: number) => number, start = NOON, userId = 'rater'): TickFact[] {
  return Array.from({ length: count }, (_, index) =>
    tick({
      userId,
      climbUuid: `rated-${String(index).padStart(3, '0')}`,
      quality: quality(index),
      createdAt: minutesAfter(start, index),
    }),
  );
}

const climbsFor = (ticks: TickFact[]) =>
  [...new Set(ticks.map((ratedTick) => ratedTick.climbUuid))].map((climbUuid) => climb({ climbUuid }));

describe('help_rating', () => {
  it('pays the rater 1 point on their earliest rated send at a climb and angle', () => {
    const first = tick({ userId: 'rater', quality: 3 });
    const later = tick({ userId: 'rater', quality: 5, createdAt: daysAfter(NOON, 1) });
    const rows = rowsOf(planRatingRows(ratingFacts([first, later])), 'rater', 'help_rating');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sourceId: 'kilter:climb-a:40',
      points: 1,
      tickUuid: first.tickUuid,
      actorId: 'rater',
      category: 'help',
    });
  });

  it('a second angle is its own row', () => {
    const ticks = [tick({ userId: 'rater', quality: 3 }), tick({ userId: 'rater', quality: 3, angle: 45 })];
    expect(rowsOf(planRatingRows(ratingFacts(ticks)), 'rater', 'help_rating').map((row) => row.sourceId)).toEqual([
      'kilter:climb-a:40',
      'kilter:climb-a:45',
    ]);
  });

  it('self-rating: the setter rating their own climb earns nothing', () => {
    expect(planRatingRows(ratingFacts([tick({ userId: 'setter', quality: 5 })]))).toEqual([]);
  });

  it('rating on send: stars on an attempt earn nothing', () => {
    expect(planRatingRows(ratingFacts([tick({ userId: 'rater', quality: 4, status: 'attempt' })]))).toEqual([]);
  });

  it('stars on an Aurora-set climb still earn', () => {
    const rows = planRatingRows(ratingFacts([tick({ userId: 'rater', quality: 4 })], [climb({ setterId: null })]));
    expect(rowsOf(rows, 'rater', 'help_rating')).toHaveLength(1);
  });
});

describe('daily rating cap', () => {
  it('only the first 10 rated sends of a server UTC day earn; the next day earns again', () => {
    const sameDay = ratedSends(RATING_DAILY_CAP + 1, (index) => (index % 5) + 1);
    const nextDay = tick({ userId: 'rater', climbUuid: 'next-day', quality: 2, createdAt: daysAfter(NOON, 1) });
    const ticks = [...sameDay, nextDay];
    const rows = rowsOf(planRatingRows(ratingFacts(ticks, climbsFor(ticks))), 'rater', 'help_rating');
    expect(rows).toHaveLength(RATING_DAILY_CAP + 1);
    expect(rows.map((row) => row.climbUuid)).not.toContain('rated-010');
    expect(rows.map((row) => row.climbUuid)).toContain('next-day');
  });

  it('a capped earliest rated send blocks the climb-angle: a re-send next day earns nothing', () => {
    const sameDay = ratedSends(RATING_DAILY_CAP + 1, (index) => (index % 5) + 1);
    const resend = tick({ userId: 'rater', climbUuid: 'rated-010', quality: 3, createdAt: daysAfter(NOON, 1) });
    const ticks = [...sameDay, resend];
    const rows = rowsOf(planRatingRows(ratingFacts(ticks, climbsFor(ticks))), 'rater', 'help_rating');
    expect(rows.map((row) => row.climbUuid)).not.toContain('rated-010');
  });

  it('a too-young earliest rated send blocks the climb-angle for good', () => {
    const youngRater = { userId: 'rater', createdAt: daysAfter(NOON, -3) };
    const early = tick({ userId: 'rater', quality: 3 });
    const resend = tick({ userId: 'rater', quality: 3, createdAt: daysAfter(NOON, 30) });
    const facts = { climbs: [climb()], ticks: [early, resend], accounts: [...accounts('setter'), youngRater] };
    expect(planRatingRows(facts)).toEqual([]);
  });
});

describe('same-value streak', () => {
  it('earns nothing while the 20 rated sends before it all share one value', () => {
    // 21 rated sends over three days so the daily cap stays out of the way.
    const ticks = Array.from({ length: RATING_SAME_VALUE_STREAK + 1 }, (_, index) =>
      tick({
        userId: 'rater',
        climbUuid: `streak-${String(index).padStart(2, '0')}`,
        quality: 5,
        createdAt: minutesAfter(daysAfter(NOON, Math.floor(index / 8)), index),
      }),
    );
    expect(ratingWindowBlockedTickUuids(ticks)).toEqual(new Set([ticks[RATING_SAME_VALUE_STREAK].tickUuid]));
  });

  it('one different value inside the 20 breaks the streak', () => {
    const ticks = Array.from({ length: RATING_SAME_VALUE_STREAK + 1 }, (_, index) =>
      tick({
        userId: 'rater',
        quality: index === 5 ? 4 : 5,
        createdAt: minutesAfter(daysAfter(NOON, Math.floor(index / 8)), index),
      }),
    );
    expect(ratingWindowBlockedTickUuids(ticks).size).toBe(0);
  });
});

describe('help_rating_scarce', () => {
  const othersRatings = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      tick({ userId: `other-${index}`, quality: 3, createdAt: minutesAfter(NOON, -100 + index) }),
    );

  it('pays +1 while the climb-angle had fewer than 10 earlier rated sends, and moves at the boundary on delete', () => {
    const mine = tick({ userId: 'rater', quality: 4 });
    const scarceRows = (earlier: TickFact[]) =>
      rowsOf(planRatingRows(ratingFacts([...earlier, mine])), 'rater', 'help_rating_scarce');
    const tenEarlier = othersRatings(10);
    expect(scarceRows(tenEarlier)).toEqual([]);
    const afterDelete = scarceRows(tenEarlier.slice(1));
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0]).toMatchObject({ points: 1, sourceId: 'kilter:climb-a:40', tickUuid: mine.tickUuid });
  });

  it('counts earlier rated sends by every climber, earning or not, but never only_me ones', () => {
    const mine = tick({ userId: 'rater', quality: 4 });
    const nine = othersRatings(9);
    const setterRating = tick({ userId: 'setter', quality: 5, createdAt: minutesAfter(NOON, -1) });
    const privateRating = tick({ userId: 'other', quality: 5, createdAt: minutesAfter(NOON, -2), audience: 'only_me' });
    expect(rowsOf(planRatingRows(ratingFacts([...nine, setterRating, mine])), 'rater', 'help_rating_scarce')).toEqual(
      [],
    );
    expect(
      rowsOf(planRatingRows(ratingFacts([...nine, privateRating, mine])), 'rater', 'help_rating_scarce'),
    ).toHaveLength(1);
  });
});
