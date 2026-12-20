import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vite-plus/test';
import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';
import type { GraphQLError } from 'graphql';
import { v4 as uuidv4 } from 'uuid';
import { and, eq, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { rowsFromResult } from '@boardsesh/db/client';
import type { ConnectionContext, GymDeleteBlocker } from '@boardsesh/shared-schema';

vi.mock('../services/analytics/posthog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/analytics/posthog')>()),
  captureBackendEvent: vi.fn(() => true),
}));

vi.mock('../services/job-queue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/job-queue')>()),
  getJobQueue: vi.fn(() => null),
}));

// The real blocker, wrapped so a test can act between `deleteGym`'s blocker
// read and the rest of its transaction (the gym row lock is held by then).
vi.mock('../graphql/resolvers/social/gym-delete', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../graphql/resolvers/social/gym-delete')>();
  return { ...actual, gymDeleteBlocker: vi.fn(actual.gymDeleteBlocker) };
});

import { db } from '../db/client';
import { schema as executableSchema } from '../graphql/index';
import { socialGymMutations } from '../graphql/resolvers/social/gyms';
import { socialBoardMutations } from '../graphql/resolvers/social/boards';
import { seedAuroraCatalogFixtures } from './helpers/board-catalog-fixture';
import {
  GYM_DELETE_BLOCKED_CODE,
  gymDeleteBlocker,
  gymDeleteFieldResolvers,
  lockLiveGymForBoardLink,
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
const linkBoardToGym = (userId: string, boardUuid: string, gymUuid: string | null) =>
  socialGymMutations.linkBoardToGym(null, { input: { boardUuid, gymUuid } }, authCtx(userId));

type GymDeleteModule = typeof import('../graphql/resolvers/social/gym-delete');
const realGymDeleteBlocker = async (...args: Parameters<GymDeleteModule['gymDeleteBlocker']>) =>
  (await vi.importActual<GymDeleteModule>('../graphql/resolvers/social/gym-delete')).gymDeleteBlocker(...args);

/** Runs `between` once, inside the next `deleteGym`, right after its blocker read. */
function actAfterNextBlockerRead(between: () => Promise<void>): void {
  vi.mocked(gymDeleteBlocker).mockImplementationOnce(async (...args) => {
    const blocker = await realGymDeleteBlocker(...args);
    await between();
    return blocker;
  });
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** True once `minimum` other connections wait on a lock; false after `timeoutMs`. */
async function waitForLockWaiters(minimum: number, timeoutMs = 3000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const [row] = rowsFromResult<{ waiting: number }>(
      await db.execute(sql`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()
      `),
    );
    if ((row?.waiting ?? 0) >= minimum) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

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
  if (savedOverrides === undefined) {
    delete process.env.FEATURE_FLAG_OVERRIDES;
  } else {
    process.env.FEATURE_FLAG_OVERRIDES = savedOverrides;
  }
  __resetDirectoryReportsFlagForTests();
});

const CATALOG_SIZE_ID = 951;
let cleanupCatalog: () => Promise<void> = async () => {};

beforeAll(async () => {
  cleanupCatalog = await seedAuroraCatalogFixtures([
    {
      boardType: 'kilter',
      productId: 2_100_514_910,
      layoutId: 1,
      sizeId: CATALOG_SIZE_ID,
      setIds: [1, 2],
      associationIdBase: 2_100_515_100,
    },
  ]);
});

afterAll(async () => {
  await settleDirectoryNoticePublishes();
  await cleanupCatalog();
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

describe('boards that change while the owner deletes', () => {
  it("a soft-deleted board of another climber doesn't block; it comes off the gym with no event", async () => {
    const gym = await insertGym(OWNER);
    const ownBoard = await insertBoard(OWNER, gym.id);
    const deletedBoard = await insertBoard(OTHER_CLIMBER, gym.id, { deleted: true });

    await expect(deleteGym(gym.uuid, OWNER)).resolves.toBe(true);

    expect(await boardGymId(deletedBoard.id)).toBeNull();
    expect(await removalEvents(deletedBoard.id)).toEqual([]);
    expect(await removalEvents(ownBoard.id)).toEqual([{ gymId: gym.id, actorUserId: OWNER, actorRole: 'board_owner' }]);
    expect(await noticeTypes(OTHER_CLIMBER)).toEqual([]);
  });

  it("another climber's board restored after the blocker read refuses the owner and rolls everything back", async () => {
    const gym = await insertGym(OWNER);
    const ownBoard = await insertBoard(OWNER, gym.id);
    const restoredBoard = await insertBoard(OTHER_CLIMBER, gym.id, { deleted: true });
    const gymReport = await reportGym(REPORTER, { gymUuid: gym.uuid, reason: 'closed' });

    // Restoring writes only the board row, so the gym lock doesn't stop it.
    actAfterNextBlockerRead(async () => {
      await db.update(dbSchema.userBoards).set({ deletedAt: null }).where(eq(dbSchema.userBoards.id, restoredBoard.id));
    });
    await expectBlocked(deleteGym(gym.uuid, OWNER), 'OTHER_BOARDS');

    expect((await gymRow(gym.id)).deletedAt).toBeNull();
    expect(await boardGymId(restoredBoard.id)).toBe(gym.id);
    expect(await boardGymId(ownBoard.id)).toBe(gym.id);
    // No event in anyone's name, least of all a global admin's.
    expect(await removalEvents(restoredBoard.id)).toEqual([]);
    expect(await removalEvents(ownBoard.id)).toEqual([]);
    expect(await reportRow(gymReport.reportUuid)).toMatchObject({ status: 'escalated' });
  });

  it("the owner's own board restored mid-way comes off with the owner's event", async () => {
    const gym = await insertGym(OWNER);
    const restoredBoard = await insertBoard(OWNER, gym.id, { deleted: true });

    actAfterNextBlockerRead(async () => {
      await db.update(dbSchema.userBoards).set({ deletedAt: null }).where(eq(dbSchema.userBoards.id, restoredBoard.id));
    });
    await expect(deleteGym(gym.uuid, OWNER)).resolves.toBe(true);

    expect(await boardGymId(restoredBoard.id)).toBeNull();
    expect(await removalEvents(restoredBoard.id)).toEqual([
      { gymId: gym.id, actorUserId: OWNER, actorRole: 'board_owner' },
    ]);
  });
});

describe('linking a board to a deleted gym', () => {
  it('is refused once the gym is deleted', async () => {
    const gym = await insertGym(OWNER);
    const board = await insertBoard(OWNER, null);
    await expect(deleteGym(gym.uuid, OWNER)).resolves.toBe(true);

    await expect(linkBoardToGym(OWNER, board.uuid, gym.uuid)).rejects.toThrow('Gym not found');
    expect(await boardGymId(board.id)).toBeNull();
    await expect(db.transaction((tx) => lockLiveGymForBoardLink(gym.id, tx))).rejects.toThrow('Gym not found');
  });

  it('a link that passed its gate waits for a delete in flight, then is refused', async () => {
    const gym = await insertGym(OWNER);
    const theirBoard = await insertBoard(OTHER_CLIMBER, null);

    // The delete pauses right after its blocker read, holding the gym FOR UPDATE.
    const deleteInBlocker = deferred();
    const resumeDelete = deferred();
    actAfterNextBlockerRead(async () => {
      deleteInBlocker.resolve();
      await resumeDelete.promise;
    });
    const deleting = deleteGym(gym.uuid, OWNER);
    await deleteInBlocker.promise;

    // The gym still reads live, so the climber's self-link gets past its gate
    // and parks on the gym row.
    const linkOutcome = linkBoardToGym(OTHER_CLIMBER, theirBoard.uuid, gym.uuid).then(
      () => 'linked',
      (error: unknown) => (error as Error).message,
    );
    const parked = await waitForLockWaiters(1);
    resumeDelete.resolve();
    expect(parked).toBe(true);

    await expect(deleting).resolves.toBe(true);
    expect(await linkOutcome).toBe('Gym not found');
    expect(await boardGymId(theirBoard.id)).toBeNull();
    expect((await gymRow(gym.id)).deletedAt).not.toBeNull();
  });

  it('a board created onto the gym while it is being deleted is refused, and no board is left', async () => {
    const gym = await insertGym(OWNER);

    const deleteInBlocker = deferred();
    const resumeDelete = deferred();
    actAfterNextBlockerRead(async () => {
      deleteInBlocker.resolve();
      await resumeDelete.promise;
    });
    const deleting = deleteGym(gym.uuid, OWNER);
    await deleteInBlocker.promise;

    const createOutcome = socialBoardMutations
      .createBoard(
        null,
        {
          input: {
            boardType: 'kilter',
            layoutId: 1,
            sizeId: CATALOG_SIZE_ID,
            setIds: '1,2',
            name: 'New wall',
            locationName: 'Mistake Gym',
            ...BASE,
            gymUuid: gym.uuid,
            allowDuplicateConfig: true,
          },
        },
        authCtx(OTHER_CLIMBER),
      )
      .then(
        () => 'created',
        (error: unknown) => (error as Error).message,
      );
    // Parked on the gym row. (The test schema has no user_boards.gym_id foreign
    // key, so this wait is the explicit lock's alone.)
    const parked = await waitForLockWaiters(1);
    resumeDelete.resolve();
    expect(parked).toBe(true);

    await expect(deleting).resolves.toBe(true);
    expect(await createOutcome).toBe('Gym not found');
    const theirBoards = await db
      .select({ id: dbSchema.userBoards.id })
      .from(dbSchema.userBoards)
      .where(eq(dbSchema.userBoards.ownerId, OTHER_CLIMBER));
    expect(theirBoards).toEqual([]);
  });
});

describe('board reports filed at the deleted gym', () => {
  it("closes the admin-queue report the owner's own unlink leaves open", async () => {
    const gym = await insertGym(OWNER);
    const ownBoard = await insertBoard(OWNER, gym.id);
    const wrongPlace = await reportBoard(REPORTER, { boardUuid: ownBoard.uuid, reason: 'wrong_place' });
    expect(await reportRow(wrongPlace.reportUuid)).toMatchObject({ status: 'escalated', gymIdAtReport: gym.id });

    await expect(deleteGym(gym.uuid, OWNER)).resolves.toBe(true);

    expect(await reportRow(wrongPlace.reportUuid)).toMatchObject({
      status: 'removed',
      resolvedBy: OWNER,
      resolvedByRole: 'creator',
    });
  });

  it('closes a report on a board that had already left the gym', async () => {
    const gym = await insertGym(OWNER);
    const theirBoard = await insertBoard(OTHER_CLIMBER, gym.id);
    const gone = await reportBoard(REPORTER, { boardUuid: theirBoard.uuid, reason: 'gone' });
    // Off the gym with no event, as a sync would leave it.
    await db.update(dbSchema.userBoards).set({ gymId: null }).where(eq(dbSchema.userBoards.id, theirBoard.id));

    await expect(deleteGym(gym.uuid, OWNER)).resolves.toBe(true);

    expect(await reportRow(gone.reportUuid)).toMatchObject({ status: 'removed', resolvedByRole: 'creator' });
    expect(await removalEvents(theirBoard.id)).toEqual([]);
  });

  it('leaves board reports filed at another gym alone', async () => {
    const gym = await insertGym(OWNER);
    const otherGym = await insertGym(OTHER_CLIMBER);
    const theirBoard = await insertBoard(OTHER_CLIMBER, otherGym.id);
    const elsewhere = await reportBoard(REPORTER, { boardUuid: theirBoard.uuid, reason: 'gone' });

    await expect(deleteGym(gym.uuid, OWNER)).resolves.toBe(true);

    expect(await reportRow(elsewhere.reportUuid)).toMatchObject({ status: 'open', gymIdAtReport: otherGym.id });
  });
});
