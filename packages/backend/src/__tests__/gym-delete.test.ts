import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vite-plus/test';
import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';
import type { GraphQLError } from 'graphql';
import { v4 as uuidv4 } from 'uuid';
import { and, eq, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext, GymDeleteBlocker } from '@boardsesh/shared-schema';

vi.mock('../services/analytics/posthog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/analytics/posthog')>()),
  captureBackendEvent: vi.fn(() => true),
}));

vi.mock('../services/job-queue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/job-queue')>()),
  getJobQueue: vi.fn(() => null),
}));

import { db } from '../db/client';
import { schema as executableSchema } from '../graphql/index';
import { socialGymMutations } from '../graphql/resolvers/social/gyms';
import {
  GYM_DELETE_BLOCKED_CODE,
  gymDeleteBlocker,
  gymDeleteFieldResolvers,
} from '../graphql/resolvers/social/gym-delete';
import { directoryReportMutations } from '../graphql/resolvers/social/directory-reports';
import { settleDirectoryNoticePublishes } from '../graphql/resolvers/social/directory-reports/notices';
import { __resetDirectoryReportsFlagForTests } from '../services/directory-reports-flag';
import { resetAllRateLimits } from '../utils/rate-limiter';

/**
 * Deleting a gym (docs/product/gym-board-governance.md, "Deleting a gym"): its
 * creator may while nobody else is affected, a global admin may always, and
 * either closes the gym's waiting reports in the same transaction. The owner's
 * way out otherwise is a report, which lands in the admin queue.
 */

const { execute, parse } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

const SYSTEM_OWNER = '00000000-0000-0000-0000-000000000000';
const OWNER = 'gd-owner';
const OTHER_CLIMBER = 'gd-other-climber';
const REPORTER = 'gd-reporter';
const GLOBAL_ADMIN = 'gd-global-admin';
const KILTER_ADMIN = 'gd-kilter-admin';
const ALL_USERS = [SYSTEM_OWNER, OWNER, OTHER_CLIMBER, REPORTER, GLOBAL_ADMIN, KILTER_ADMIN];

const BASE = { latitude: 47.2, longitude: 8.3 };

let connectionCounter = 0;
const authCtx = (userId: string): ConnectionContext =>
  ({ connectionId: `gd-${userId}-${connectionCounter++}`, isAuthenticated: true, userId }) as ConnectionContext;
const anonCtx = (): ConnectionContext =>
  ({ connectionId: `gd-anon-${connectionCounter++}`, isAuthenticated: false }) as ConnectionContext;

type Ref = { id: number; uuid: string };

async function insertGym(ownerId: string): Promise<Ref> {
  const uuid = uuidv4();
  const [gym] = await db
    .insert(dbSchema.gyms)
    .values({ uuid, slug: uuid, name: 'Mistake Gym', ownerId, isPublic: true, ...BASE })
    .returning({ id: dbSchema.gyms.id, uuid: dbSchema.gyms.uuid });
  return gym;
}

let boardCounter = 0;
async function insertBoard(ownerId: string, gymId: number | null, options: { deleted?: boolean } = {}): Promise<Ref> {
  const uuid = uuidv4();
  const [board] = await db
    .insert(dbSchema.userBoards)
    .values({
      uuid,
      slug: uuid,
      name: `Wall ${boardCounter}`,
      ownerId,
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 800 + boardCounter++,
      setIds: '1,2',
      gymId,
      isPublic: true,
      angle: 40,
      ...BASE,
      deletedAt: options.deleted ? new Date() : null,
    })
    .returning({ id: dbSchema.userBoards.id, uuid: dbSchema.userBoards.uuid });
  return board;
}

async function approveClaim(gymId: number, claimantUserId: string) {
  await db.insert(dbSchema.gymClaims).values({ gymId, claimantUserId, method: 'admin', status: 'approved' });
}

const deleteGym = (gymUuid: string, userId: string) => socialGymMutations.deleteGym(null, { gymUuid }, authCtx(userId));

type SubmitResult = { status: string; reportUuid: string; routedTo: string[] };
const reportGym = (userId: string, input: Record<string, unknown>) =>
  directoryReportMutations.reportGym(null, { input }, authCtx(userId)) as Promise<SubmitResult>;
const reportBoard = (userId: string, input: Record<string, unknown>) =>
  directoryReportMutations.reportBoard(null, { input }, authCtx(userId)) as Promise<SubmitResult>;

const GYM_DELETE_FIELDS = `
  query GymDeleteFields($gymUuid: ID!) {
    gym(gymUuid: $gymUuid) { uuid canDelete deleteBlocker }
  }
`;

/** `canDelete` / `deleteBlocker` through the shipped schema, field resolvers included. */
async function readDeleteFields(
  gymUuid: string,
  ctx: ConnectionContext,
): Promise<{ canDelete: boolean; deleteBlocker: GymDeleteBlocker | null }> {
  const result = await execute({
    schema: executableSchema,
    document: parse(GYM_DELETE_FIELDS),
    variableValues: { gymUuid },
    contextValue: ctx,
  });
  expect(result.errors ?? []).toEqual([]);
  const gym = (result.data as { gym: { canDelete: boolean; deleteBlocker: GymDeleteBlocker | null } | null }).gym;
  expect(gym).not.toBeNull();
  return { canDelete: gym!.canDelete, deleteBlocker: gym!.deleteBlocker };
}

async function expectBlocked(promise: Promise<unknown>, reason: GymDeleteBlocker): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error, `expected a ${GYM_DELETE_BLOCKED_CODE} refusal`).not.toBeNull();
  expect((error as GraphQLError).extensions).toMatchObject({ code: GYM_DELETE_BLOCKED_CODE, reason });
}

async function gymRow(gymId: number) {
  const [gym] = await db.select().from(dbSchema.gyms).where(eq(dbSchema.gyms.id, gymId));
  return gym;
}

async function boardGymId(boardId: number): Promise<number | null> {
  const [board] = await db
    .select({ gymId: dbSchema.userBoards.gymId })
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.id, boardId));
  return board.gymId;
}

async function reportRow(uuid: string) {
  const [row] = await db.select().from(dbSchema.directoryReports).where(eq(dbSchema.directoryReports.uuid, uuid));
  return row;
}

async function removalEvents(boardId: number) {
  return db
    .select({
      gymId: dbSchema.boardModerationEvents.gymId,
      actorUserId: dbSchema.boardModerationEvents.actorUserId,
      actorRole: dbSchema.boardModerationEvents.actorRole,
    })
    .from(dbSchema.boardModerationEvents)
    .where(
      and(
        eq(dbSchema.boardModerationEvents.boardId, boardId),
        eq(dbSchema.boardModerationEvents.action, 'removed_from_gym'),
      ),
    );
}

async function noticeTypes(recipientId: string): Promise<string[]> {
  const rows = await db
    .select({ type: dbSchema.notifications.type })
    .from(dbSchema.notifications)
    .where(eq(dbSchema.notifications.recipientId, recipientId));
  return rows.map((row) => row.type).sort();
}

const savedOverrides = process.env.FEATURE_FLAG_OVERRIDES;

beforeEach(async () => {
  resetAllRateLimits();
  process.env.FEATURE_FLAG_OVERRIDES = 'directory-reports';
  __resetDirectoryReportsFlagForTests();
  await db.execute(sql`
    TRUNCATE TABLE
      "directory_notification_context", "directory_report_reporters", "directory_reports",
      "notifications", "resource_privacy", "resource_grants", "community_roles", "gym_members",
      "gym_follows", "gym_claims", "gym_owner_reassignments", "board_moderation_events", "user_boards", "gyms"
    RESTART IDENTITY CASCADE
  `);
  await db
    .insert(dbSchema.users)
    .values(ALL_USERS.map((id) => ({ id, email: `${id}@test.com`, name: id })))
    .onConflictDoNothing();
  await db.insert(dbSchema.communityRoles).values([
    { userId: GLOBAL_ADMIN, role: 'admin', boardType: null },
    { userId: KILTER_ADMIN, role: 'admin', boardType: 'kilter' },
  ]);
});

afterEach(() => {
  if (savedOverrides === undefined) delete process.env.FEATURE_FLAG_OVERRIDES;
  else process.env.FEATURE_FLAG_OVERRIDES = savedOverrides;
  __resetDirectoryReportsFlagForTests();
});

afterAll(async () => {
  await settleDirectoryNoticePublishes();
});

describe('the owner deletes a gym they listed by mistake', () => {
  it('reads canDelete true, then deletes it: gym gone and frozen, own boards off it, its reports closed', async () => {
    const gym = await insertGym(OWNER);
    const ownBoard = await insertBoard(OWNER, gym.id);
    // Neither blocks: a deleted board someone else owns, and another climber's board elsewhere.
    await insertBoard(OTHER_CLIMBER, gym.id, { deleted: true });
    await insertBoard(OTHER_CLIMBER, null);

    expect(await readDeleteFields(gym.uuid, authCtx(OWNER))).toEqual({ canDelete: true, deleteBlocker: null });
    expect(await gymDeleteBlocker(gym.id, OWNER)).toBeNull();

    const gymReport = await reportGym(REPORTER, { gymUuid: gym.uuid, reason: 'closed' });
    const boardReport = await reportBoard(REPORTER, { boardUuid: ownBoard.uuid, reason: 'gone' });
    expect(gymReport.routedTo).toEqual(['admin']);

    await expect(deleteGym(gym.uuid, OWNER)).resolves.toBe(true);

    const after = await gymRow(gym.id);
    expect(after.deletedAt).not.toBeNull();
    expect(after.syncFrozenAt).not.toBeNull();
    expect(await boardGymId(ownBoard.id)).toBeNull();
    expect(await removalEvents(ownBoard.id)).toEqual([{ gymId: gym.id, actorUserId: OWNER, actorRole: 'board_owner' }]);

    expect(await reportRow(gymReport.reportUuid)).toMatchObject({
      status: 'deleted',
      resolvedBy: OWNER,
      resolvedByRole: 'creator',
    });
    // The board is still the owner's; its report filed at the gym closes as removed.
    expect(await reportRow(boardReport.reportUuid)).toMatchObject({ status: 'removed', resolvedByRole: 'creator' });
    expect(await noticeTypes(REPORTER)).toEqual(['board_report_resolved', 'gym_report_resolved']);
  });

  it('a gym with no boards at all can be deleted', async () => {
    const gym = await insertGym(OWNER);
    expect(await readDeleteFields(gym.uuid, authCtx(OWNER))).toEqual({ canDelete: true, deleteBlocker: null });
    await expect(deleteGym(gym.uuid, OWNER)).resolves.toBe(true);
    expect((await gymRow(gym.id)).deletedAt).not.toBeNull();
  });
});

describe('the owner is refused while someone else is affected', () => {
  it("another climber's board blocks it as OTHER_BOARDS", async () => {
    const gym = await insertGym(OWNER);
    await insertBoard(OWNER, gym.id);
    const theirBoard = await insertBoard(OTHER_CLIMBER, gym.id);

    expect(await readDeleteFields(gym.uuid, authCtx(OWNER))).toEqual({
      canDelete: false,
      deleteBlocker: 'OTHER_BOARDS',
    });
    await expectBlocked(deleteGym(gym.uuid, OWNER), 'OTHER_BOARDS');
    expect((await gymRow(gym.id)).deletedAt).toBeNull();
    expect(await boardGymId(theirBoard.id)).toBe(gym.id);
  });

  it('a synced (SYSTEM) board blocks it as OTHER_BOARDS', async () => {
    const gym = await insertGym(OWNER);
    const syncedBoard = await insertBoard(SYSTEM_OWNER, gym.id);

    expect(await readDeleteFields(gym.uuid, authCtx(OWNER))).toEqual({
      canDelete: false,
      deleteBlocker: 'OTHER_BOARDS',
    });
    await expectBlocked(deleteGym(gym.uuid, OWNER), 'OTHER_BOARDS');
    expect(await boardGymId(syncedBoard.id)).toBe(gym.id);
  });

  it('a gym held through an approved claim blocks it as CLAIMED, before any board check', async () => {
    const gym = await insertGym(OWNER);
    await approveClaim(gym.id, OWNER);
    await insertBoard(OTHER_CLIMBER, gym.id);

    expect(await readDeleteFields(gym.uuid, authCtx(OWNER))).toEqual({ canDelete: false, deleteBlocker: 'CLAIMED' });
    await expectBlocked(deleteGym(gym.uuid, OWNER), 'CLAIMED');
    expect((await gymRow(gym.id)).deletedAt).toBeNull();
  });

  it('a gym handed over by an admin blocks it as CLAIMED', async () => {
    const gym = await insertGym(OWNER);
    await db.insert(dbSchema.gymOwnerReassignments).values({
      gymUuid: gym.uuid,
      previousOwnerId: SYSTEM_OWNER,
      newOwnerId: OWNER,
      reason: 'Verified by phone',
      performedBy: GLOBAL_ADMIN,
    });

    expect(await readDeleteFields(gym.uuid, authCtx(OWNER))).toEqual({ canDelete: false, deleteBlocker: 'CLAIMED' });
    await expectBlocked(deleteGym(gym.uuid, OWNER), 'CLAIMED');
  });

  it('the refused owner can ask us: their own report on the gym goes to the admin queue', async () => {
    const gym = await insertGym(OWNER);
    await insertBoard(OTHER_CLIMBER, gym.id);

    const filed = await reportGym(OWNER, { gymUuid: gym.uuid, reason: 'other', note: 'I added this gym by mistake' });
    expect(filed).toMatchObject({ status: 'created', routedTo: ['admin'] });
    expect(await reportRow(filed.reportUuid)).toMatchObject({ status: 'escalated', routedTo: ['admin'] });
  });

  it('a claimed gym owner asking us to remove it lands in the admin queue too', async () => {
    const gym = await insertGym(OWNER);
    await approveClaim(gym.id, OWNER);

    const filed = await reportGym(OWNER, { gymUuid: gym.uuid, reason: 'closed' });
    expect(filed).toMatchObject({ status: 'created', routedTo: ['admin'] });
    expect(await reportRow(filed.reportUuid)).toMatchObject({ status: 'escalated' });
  });
});

describe('everyone but the owner', () => {
  it('reads canDelete false and no blocker, with no query', async () => {
    const gym = await insertGym(OWNER);
    await insertBoard(OTHER_CLIMBER, gym.id);
    const parent = { uuid: gym.uuid, ownerId: OWNER };

    const select = vi.spyOn(db, 'select');
    try {
      for (const ctx of [authCtx(OTHER_CLIMBER), authCtx(GLOBAL_ADMIN), anonCtx()]) {
        await expect(gymDeleteFieldResolvers.canDelete(parent, {}, ctx)).resolves.toBe(false);
        await expect(gymDeleteFieldResolvers.deleteBlocker(parent, {}, ctx)).resolves.toBeNull();
      }
      expect(select).not.toHaveBeenCalled();
    } finally {
      select.mockRestore();
    }

    expect(await readDeleteFields(gym.uuid, authCtx(OTHER_CLIMBER))).toEqual({
      canDelete: false,
      deleteBlocker: null,
    });
    expect(await readDeleteFields(gym.uuid, anonCtx())).toEqual({ canDelete: false, deleteBlocker: null });
  });

  it('may not delete it, a board-type-scoped admin included', async () => {
    const gym = await insertGym(OWNER);
    for (const userId of [OTHER_CLIMBER, KILTER_ADMIN]) {
      await expect(deleteGym(gym.uuid, userId)).rejects.toThrow('Not authorized to delete this gym');
    }
    expect((await gymRow(gym.id)).deletedAt).toBeNull();
  });
});

describe('a global admin removes any listing', () => {
  it("deletes a claimed gym with other climbers' and synced boards, closes its reports and tells the creator", async () => {
    const gym = await insertGym(OWNER);
    await approveClaim(gym.id, OWNER);
    const theirBoard = await insertBoard(OTHER_CLIMBER, gym.id);
    const syncedBoard = await insertBoard(SYSTEM_OWNER, gym.id);

    const closedReport = await reportGym(REPORTER, { gymUuid: gym.uuid, reason: 'closed' });
    const ownerAsk = await reportGym(OWNER, { gymUuid: gym.uuid, reason: 'other', note: 'Please remove our listing' });
    const boardReport = await reportBoard(REPORTER, { boardUuid: theirBoard.uuid, reason: 'gone' });

    await expect(deleteGym(gym.uuid, GLOBAL_ADMIN)).resolves.toBe(true);

    const after = await gymRow(gym.id);
    expect(after.deletedAt).not.toBeNull();
    expect(after.syncFrozenAt).not.toBeNull();
    expect(await boardGymId(theirBoard.id)).toBeNull();
    expect(await boardGymId(syncedBoard.id)).toBeNull();
    expect(await removalEvents(theirBoard.id)).toEqual([
      { gymId: gym.id, actorUserId: GLOBAL_ADMIN, actorRole: 'global_admin' },
    ]);

    for (const report of [closedReport, ownerAsk]) {
      expect(await reportRow(report.reportUuid)).toMatchObject({
        status: 'deleted',
        resolvedBy: GLOBAL_ADMIN,
        resolvedByRole: 'admin',
      });
    }
    expect(await reportRow(boardReport.reportUuid)).toMatchObject({ status: 'removed', resolvedByRole: 'admin' });
    expect(await noticeTypes(REPORTER)).toEqual(['board_report_resolved', 'gym_report_resolved']);
    expect(await noticeTypes(OWNER)).toContain('gym_report_resolved');
    expect(await noticeTypes(OTHER_CLIMBER)).toContain('board_removed_from_gym');
  });
});
