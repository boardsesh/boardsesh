import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { and, eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { tickPrivacyCondition } from '../graphql/resolvers/shared/activity-privacy';
import { ALL_TIME, insertClimb, insertUsers, profileSummaryFor } from './helpers/profile-summary-fixture';

/**
 * The privacy matrix of `privacy-read-boundaries.test.ts`, read through
 * `profileSummary`: a private account, an accepted follower, a stranger with a
 * pending request and an anonymous reader. That file is past the 500-line cap,
 * so the summary's rows live here, on the same fixture shape.
 *
 * A private profile is not an error and not an all-or-nothing gate: each tick
 * follows its author's audience, exactly as `userTicks` and `userProfileStats`
 * read it, so the summary counts what `tickPrivacyCondition` lets through.
 */

const owner = 'summary-privacy-owner';
const approved = 'summary-privacy-approved';
const stranger = 'summary-privacy-stranger';
const climbUuid = 'summary-privacy-climb';
const tickIds = ['summary-normal', 'summary-only-me', 'summary-public', 'summary-stale-public', 'summary-aurora'];

async function visibleTickCount(viewer: string | null): Promise<number> {
  const rows = await db
    .select({ uuid: schema.boardseshTicks.uuid })
    .from(schema.boardseshTicks)
    .where(and(eq(schema.boardseshTicks.userId, owner), tickPrivacyCondition(viewer)));
  return rows.length;
}

beforeAll(async () => {
  await insertUsers(owner, approved, stranger);
  await db.insert(schema.userProfiles).values({ userId: owner, isPrivate: true, privacyRevision: 2 });
  await db.insert(schema.userFollows).values({ followerId: approved, followingId: owner });
  await db.insert(schema.userFollowRequests).values({ requesterId: stranger, recipientId: owner });
  await insertClimb(climbUuid);
  await db.insert(schema.boardseshTicks).values(
    tickIds.map((uuid, index) => ({
      uuid,
      userId: owner,
      climbUuid,
      boardType: 'kilter',
      angle: 20 + index * 5,
      status: 'send' as const,
      difficulty: 15 + index,
      climbedAt: '2026-01-01 10:00:00',
      ...(uuid === 'summary-aurora' ? { origin: 'aurora_pull' as const, auroraId: 'summary-aurora-id' } : {}),
    })),
  );
  await db.insert(schema.contentPrivacy).values([
    { entityType: 'tick', entityId: 'summary-only-me', ownerId: owner, audience: 'only_me' },
    { entityType: 'tick', entityId: 'summary-public', ownerId: owner, audience: 'public', publicConsentRevision: 2 },
    {
      entityType: 'tick',
      entityId: 'summary-stale-public',
      ownerId: owner,
      audience: 'public',
      publicConsentRevision: 1,
    },
    { entityType: 'tick', entityId: 'summary-aurora', ownerId: owner, audience: 'public', publicConsentRevision: 2 },
  ]);
});

describe('profileSummary on a private account', () => {
  it('counts every tick for its owner, imports included', async () => {
    const summary = await profileSummaryFor(owner, ALL_TIME, owner);
    expect(summary.totals).toMatchObject({ ticks: 5, hasImportedTicks: true });
    expect(summary.angles).toHaveLength(5);
  });

  it('shows an accepted follower what the author allows, and not whether they import', async () => {
    const summary = await profileSummaryFor(owner, ALL_TIME, approved);
    expect(summary.totals).toMatchObject({ ticks: 4, hasImportedTicks: null });
    expect(summary.totals.ticks).toBe(await visibleTickCount(approved));
    expect(summary.angles.map((angle) => angle.angle)).not.toContain(25);
  });

  it.each([
    ['a stranger with a pending request', stranger],
    ['an anonymous reader', null],
  ])('gives %s only the ticks with current public consent', async (_label, viewer) => {
    const summary = await profileSummaryFor(owner, ALL_TIME, viewer);
    expect(summary.totals.ticks).toBe(2);
    expect(summary.totals.ticks).toBe(await visibleTickCount(viewer));
    expect(summary.angles.map((angle) => angle.angle)).toEqual([30, 40]);
    expect(summary.totals.hasImportedTicks).toBeNull();
    expect(summary.topSends).toEqual([]);
    expect(summary.recap?.topSend).toBeNull();
    expect(summary.recap?.sessions).toEqual([]);
  });

  it('shows an empty summary, not an error, when nothing is public', async () => {
    await db
      .delete(schema.contentPrivacy)
      .where(and(eq(schema.contentPrivacy.ownerId, owner), eq(schema.contentPrivacy.audience, 'public')));
    const summary = await profileSummaryFor(owner, ALL_TIME, stranger);
    expect(summary.totals).toMatchObject({ ticks: 0, sends: 0, hardest: null });
    expect(summary.topSends).toEqual([]);
    expect(summary.boards).toEqual([]);
    expect(summary.hero.key).toBe('hero.other.none');
  });

  it('drops what a follower saw the moment the follow is revoked', async () => {
    await db
      .delete(schema.userFollows)
      .where(and(eq(schema.userFollows.followerId, approved), eq(schema.userFollows.followingId, owner)));
    const summary = await profileSummaryFor(owner, ALL_TIME, approved);
    expect(summary.totals.ticks).toBe(await visibleTickCount(approved));
    expect(summary.totals.ticks).toBe(0);
  });
});
