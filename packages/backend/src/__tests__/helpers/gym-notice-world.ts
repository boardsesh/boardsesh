import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { expect, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { CommentReportReason, GymNoticeReportDecision } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { SYSTEM_BOARD_OWNER_ID } from '../../graphql/resolvers/board-presence/shared';
import {
  gymNoticeFieldResolvers,
  gymNoticeMutations,
  gymNoticeQueries,
} from '../../graphql/resolvers/social/gym-notices';
import { resetGymNoticesFlagForTests } from '../../services/gym-notices-flag';

const { gymNotices, gyms, users } = schema;

export const NEW_SET = 'Fresh set on the Kilter this Friday. 20 new climbs from V2 to V8.';
export const DAY = 24 * 60 * 60 * 1000;

export const as = (userId: string | null): ConnectionContext =>
  ({ connectionId: randomUUID(), isAuthenticated: userId !== null, userId }) as ConnectionContext;
export const code = (expected: string) =>
  expect.objectContaining({ extensions: expect.objectContaining({ code: expected }) });

export async function addPerson(name: string): Promise<string> {
  const id = `${name}-${randomUUID()}`;
  await db.insert(users).values({ id, email: `${id}@test.invalid`, name });
  return id;
}

export async function addAdmin(role: 'admin' | 'community_leader' = 'admin', boardType: string | null = null) {
  const userId = await addPerson(role);
  await db.insert(schema.communityRoles).values({ userId, role, boardType });
  return userId;
}

export async function addGym(ownerId: string, { isPublic = true, isClaimed = true } = {}) {
  const uuid = randomUUID();
  const [gym] = await db.insert(gyms).values({ uuid, slug: uuid, name: 'Notice gym', ownerId, isPublic }).returning();
  if (isClaimed) {
    await db
      .insert(schema.gymClaims)
      .values({ gymId: gym.id, claimantUserId: ownerId, method: 'admin', status: 'approved' });
  }
  return gym;
}

export const read = (gymUuid: string, viewer: string | null) =>
  gymNoticeQueries.gymNotice(null, { gymUuid }, as(viewer));
export const post = (gymUuid: string, viewer: string | null, body = NEW_SET) =>
  gymNoticeMutations.postGymNotice(null, { gymUuid, body }, as(viewer));
export const remove = (gymUuid: string, viewer: string | null) =>
  gymNoticeMutations.removeGymNotice(null, { gymUuid }, as(viewer));
export const canPost = (gymUuid: string, viewer: string | null) =>
  gymNoticeFieldResolvers.viewerCanPostGymNotice({ uuid: gymUuid }, null, as(viewer));
export const report = (
  noticeUuid: string,
  viewer: string | null,
  { reason = 'SPAM', note }: { reason?: CommentReportReason; note?: string } = {},
) => gymNoticeMutations.reportGymNotice(null, { noticeUuid, reason, note }, as(viewer));
export const queue = (viewer: string, page: { limit?: number; cursor?: string | null } = {}) =>
  gymNoticeQueries.gymNoticeReports(null, page, as(viewer));
export const resolve = (noticeUuid: string, viewer: string, decision: GymNoticeReportDecision) =>
  gymNoticeMutations.resolveGymNoticeReports(null, { noticeUuid, decision }, as(viewer));

export const rows = (gymId: number) =>
  db.select().from(gymNotices).where(eq(gymNotices.gymId, gymId)).orderBy(asc(gymNotices.createdAt));
export const makeOlder = (noticeUuid: string, days: number) =>
  db
    .update(gymNotices)
    .set({ createdAt: new Date(Date.now() - days * DAY), expiresAt: new Date(Date.now() + (14 - days) * DAY - 1000) })
    .where(eq(gymNotices.id, noticeUuid));

export const addSystemOwner = () =>
  db
    .insert(users)
    .values({ id: SYSTEM_BOARD_OWNER_ID, email: 'system@test.invalid', name: 'System' })
    .onConflictDoNothing();

export function turn(flag: 'on' | 'off') {
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', flag === 'on' ? 'gym-notices' : 'gym-notices=false');
  resetGymNoticesFlagForTests();
}
