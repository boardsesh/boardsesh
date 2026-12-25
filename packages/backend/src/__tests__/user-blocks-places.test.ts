/**
 * Blocking (#9075, docs/product/blocking.md): sessions, boards and gyms. A
 * session belongs to its host, so a block closes it, except to somebody who
 * already climbed in it. A board or a gym is a place: it stays open, and the two
 * go unnamed there. Real Postgres, every answer read whole: see
 * helpers/block-world.ts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SessionUser } from '@boardsesh/shared-schema';
import { sessionCoMemberCondition } from '@boardsesh/db/queries';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { redactSessionUsers } from '../services/board-session-privacy';
import { canAccessResource, resourceAccessCondition, visibleActivityUserIds } from '../services/privacy';
import {
  ANNA,
  BEN,
  CARA,
  CLIMBERS,
  ask,
  block,
  clearBlocks,
  expectHiddenBetween,
  mentions,
  nameOf,
  other,
  runField,
  seedClimbers,
  type Viewer,
} from './helpers/block-world';

const LAYOUT_ID = 90_753;
const CLIMB = 'blocks-session-climb';
const PAIR = [ANNA, BEN];
const boardUuids = new Map(CLIMBERS.map((userId) => [userId, randomUUID()]));
const boardOf = (userId: string) => boardUuids.get(userId)!;
const GYM = randomUUID();

beforeAll(async () => {
  vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
  await seedClimbers();
  await db.insert(schema.boardClimbs).values({
    uuid: CLIMB,
    boardType: 'kilter',
    layoutId: LAYOUT_ID,
    name: 'Session line',
    frames: 'p1r12',
    framesCount: 1,
    isDraft: false,
    isListed: true,
  });
  await db.insert(schema.userBoards).values(
    CLIMBERS.map((ownerId, index) => ({
      uuid: boardOf(ownerId),
      slug: `blocks-board-${boardOf(ownerId)}`,
      ownerId,
      name: 'Garage',
      boardType: 'kilter',
      layoutId: LAYOUT_ID,
      sizeId: 10 + index,
      setIds: '1',
      isPublic: true,
    })),
  );
  const [gym] = await db
    .insert(schema.gyms)
    .values({ uuid: GYM, slug: `blocks-gym-${GYM}`, name: 'The Cave', ownerId: ANNA, isPublic: true })
    .returning({ id: schema.gyms.id });
  await db.insert(schema.gymMembers).values(PAIR.map((userId) => ({ gymId: gym.id, userId, role: 'member' as const })));
});
beforeEach(clearBlocks);
afterAll(() => vi.unstubAllEnvs());

/** A session `host` runs, that `climbers` joined and logged a send in. */
async function hostSession(host: string, climbers: string[] = [host]): Promise<string> {
  const id = randomUUID();
  await db.insert(schema.boardSessions).values({
    id,
    boardPath: `kilter/${LAYOUT_ID}/10/1/40`,
    createdByUserId: host,
    isPublic: true,
    status: 'active',
    startedAt: new Date('2026-12-20T10:00:00Z'),
  });
  for (const userId of climbers) {
    await db
      .insert(schema.boardSessionParticipants)
      .values({ sessionId: id, userId, joinedAt: new Date('2026-12-20T10:05:00Z') });
    await db.insert(schema.boardseshTicks).values({
      uuid: randomUUID(),
      userId,
      climbUuid: CLIMB,
      boardType: 'kilter',
      angle: 40,
      status: 'send',
      comment: `${userId} note`,
      climbedAt: '2026-12-20T10:30:00Z',
      sessionId: id,
    });
  }
  return id;
}

const sessionDetail = (viewerId: Viewer, sessionId: string) =>
  ask('sessionDetail', viewerId, { args: `sessionId: "${sessionId}"`, omit: ['isNoMatch'] });

/** The condition the live list and the nearby search put on their candidates. */
async function sessionsListedFor(viewerId: Viewer, sessionIds: string[]): Promise<string[]> {
  const listed = await db
    .select({ id: schema.boardSessions.id })
    .from(schema.boardSessions)
    .where(resourceAccessCondition('session', schema.boardSessions.id, viewerId, { allowUnlistedLink: false }));
  const listedIds = new Set(listed.map((session) => session.id));
  return sessionIds.filter((id) => listedIds.has(id));
}

describe('a session', () => {
  it('closes to the other like one that is not there, and to nobody else', async () => {
    const sessions = new Map([
      [ANNA, await hostSession(ANNA)],
      [BEN, await hostSession(BEN)],
    ]);
    await expectHiddenBetween((viewerId, host) => sessionDetail(viewerId, sessions.get(host)!));
    await expectHiddenBetween(
      (viewerId, host) => ask('sessionSummary', viewerId, { args: `sessionId: "${sessions.get(host)}"` }),
      { signedOut: false },
    );
    for (const viewerId of PAIR) {
      const theirs = sessions.get(other(viewerId))!;
      expect(await sessionDetail(viewerId, theirs)).toBeNull();
      expect(await canAccessResource('session', theirs, viewerId)).toBe(false);
    }
  });

  it('is left out of the feed and of the live list the other reads', async () => {
    const hosted = [await hostSession(ANNA), await hostSession(BEN)];
    await expectHiddenBetween((viewerId) =>
      ask('sessionGroupedFeed', viewerId, { args: 'input: { limit: 20 }', omit: ['isNoMatch'] }),
    );
    expect(await sessionsListedFor(ANNA, hosted)).toEqual([hosted[0]]);
    expect(await sessionsListedFor(BEN, hosted)).toEqual([hosted[1]]);
    expect(await sessionsListedFor(CARA, hosted)).toEqual(hosted);
    expect(await sessionsListedFor(null, hosted)).toEqual(hosted);
  });

  it('two people in it who block each other keep, each unnamed to the other', async () => {
    const sessionId = await hostSession(CARA, [...CLIMBERS]);
    await expectHiddenBetween((viewerId) => sessionDetail(viewerId, sessionId));
    for (const viewerId of PAIR) {
      const detail = await sessionDetail(viewerId, sessionId);
      expect(mentions(detail, viewerId)).toBe(true);
      expect(mentions(detail, CARA)).toBe(true);
    }
  });

  it('the other hosts and you already joined stays open, without their name', async () => {
    const sessionId = await hostSession(ANNA, [ANNA, BEN]);
    await block();
    expect(await canAccessResource('session', sessionId, BEN)).toBe(true);
    const detail = await sessionDetail(BEN, sessionId);
    expect(detail).toMatchObject({ sessionId });
    expect(mentions(detail, ANNA)).toBe(false);
    expect(await sessionsListedFor(BEN, [sessionId])).toEqual([sessionId]);
    // Leaving the crew's record is what closes it.
    await db
      .delete(schema.boardSessionParticipants)
      .where(
        and(eq(schema.boardSessionParticipants.sessionId, sessionId), eq(schema.boardSessionParticipants.userId, BEN)),
      );
    expect(await canAccessResource('session', sessionId, BEN)).toBe(false);
  });

  it('keeps its live roster, with the other as an unnamed climber', async () => {
    const sessionId = await hostSession(CARA, [...CLIMBERS]);
    const roster = CLIMBERS.map(
      (userId) =>
        ({
          id: userId,
          userId,
          username: nameOf(userId),
          isLeader: false,
          connectionState: 'CONNECTED',
        }) as SessionUser,
    );
    await block();
    for (const [viewerId, hidden] of [
      [ANNA, [BEN]],
      [BEN, [ANNA]],
      [CARA, []],
    ] as const) {
      const shown = await redactSessionUsers(roster, viewerId, sessionId);
      expect(shown).toHaveLength(3);
      expect(PAIR.filter((userId) => !mentions(shown, userId))).toEqual(hidden);
    }
    const [coMember] = await db
      .select({ named: sessionCoMemberCondition(sql`${ANNA}::text`, sql`${sessionId}::text`, BEN) })
      .from(sql`(SELECT 1) co_member_check`);
    expect(coMember.named).toBe(false);
  });
});

describe('a board', () => {
  it('stays open, and does not say whose it is', async () => {
    const board = (viewerId: Viewer, owner: string) =>
      ask('board', viewerId, { args: `boardUuid: "${boardOf(owner)}"` });
    await expectHiddenBetween(board);
    expect(await board(BEN, ANNA)).toMatchObject({ uuid: boardOf(ANNA), name: 'Garage' });
  });

  describe('with members', () => {
    beforeEach(async () => {
      await db.delete(schema.resourceGrants);
      await db.delete(schema.notifications);
      await db.delete(schema.resourcePrivacy);
      await db.insert(schema.resourcePrivacy).values(
        CLIMBERS.map((ownerId) => ({
          kind: 'board' as const,
          resourceId: boardOf(ownerId),
          ownerId,
          audience: 'invite_only' as const,
          listedToFollowers: true,
        })),
      );
    });

    const onBoardOf = (owner: string) => `kind: board, resourceId: "${boardOf(owner)}"`;

    it('does not list, approve or invite across the block', async () => {
      await db.insert(schema.resourceGrants).values(
        [
          [ANNA, BEN],
          [BEN, ANNA],
        ].map(([owner, userId]) => ({
          kind: 'board' as const,
          resourceId: boardOf(owner),
          userId,
          status: 'pending' as const,
        })),
      );
      await block();
      for (const owner of PAIR) {
        const asker = other(owner);
        expect(await ask('resourceAccessRequests', owner, { args: onBoardOf(owner) })).toEqual([]);
        await runField('mutation', 'approveResourceAccess', owner, { args: `${onBoardOf(owner)}, userId: "${asker}"` });
        expect(await canAccessResource('board', boardOf(owner), asker)).toBe(false);
        const invite = (userId: string) =>
          runField('mutation', 'inviteResourceMember', owner, { args: `${onBoardOf(owner)}, userId: "${userId}"` });
        const refused = (await invite(asker)).errors.map((error) => error.message);
        expect(refused).toHaveLength(1);
        expect(refused).toEqual((await invite('blk-nobody')).errors.map((error) => error.message));
      }
    });

    it('that both may climb on does not name one to the other', async () => {
      // Fellow members of a closed board see each other's names there, private accounts included.
      await db.update(schema.userProfiles).set({ isPrivate: true }).where(inArray(schema.userProfiles.userId, PAIR));
      const [board] = await db
        .select({ id: schema.userBoards.id })
        .from(schema.userBoards)
        .where(eq(schema.userBoards.uuid, boardOf(CARA)));
      await db.insert(schema.resourceGrants).values(
        PAIR.map((userId) => ({
          kind: 'board' as const,
          resourceId: boardOf(CARA),
          userId,
          status: 'approved' as const,
        })),
      );
      await db.insert(schema.boardseshTicks).values(
        PAIR.map((userId) => ({
          uuid: randomUUID(),
          userId,
          climbUuid: CLIMB,
          boardType: 'kilter',
          angle: 40,
          status: 'send' as const,
          climbedAt: new Date(Date.now() - 3_600_000).toISOString(),
          boardId: Number(board.id),
        })),
      );
      // What the leaderboard, the history and the recent sends of a board ask.
      const namedTo = async (viewerId: string) => [
        ...(await visibleActivityUserIds(PAIR, viewerId, { boardId: Number(board.id) })),
      ];
      expect((await namedTo(ANNA)).sort()).toEqual(PAIR);
      expect((await namedTo(BEN)).sort()).toEqual(PAIR);
      await block();
      expect(await namedTo(ANNA)).toEqual([ANNA]);
      expect(await namedTo(BEN)).toEqual([BEN]);
      expect((await namedTo(CARA)).sort()).toEqual(PAIR);
      await db.update(schema.userProfiles).set({ isPrivate: false }).where(inArray(schema.userProfiles.userId, PAIR));
    });

    it('takes an ask from the other without a word to the owner', async () => {
      // The follows are what let a friend ask at all.
      for (const [followerId, followingId] of [PAIR, [BEN, ANNA]]) {
        await db.insert(schema.userFollows).values({ followerId, followingId }).onConflictDoNothing();
      }
      const askToClimb = () => runField('mutation', 'requestResourceAccess', BEN, { args: onBoardOf(ANNA) });
      expect((await askToClimb()).errors).toEqual([]);
      expect(await ask('resourceAccessRequests', ANNA, { args: onBoardOf(ANNA) })).toHaveLength(1);
      expect(await ask('unreadNotificationCount', ANNA)).toBe(1);

      await db.delete(schema.resourceGrants);
      await db.delete(schema.notifications);
      await block();
      await askToClimb();
      expect(await ask('resourceAccessRequests', ANNA, { args: onBoardOf(ANNA) })).toEqual([]);
      expect(await db.select().from(schema.notifications)).toEqual([]);
      await db.delete(schema.userFollows);
    });

    it('leaves the friends’ boards of both, with the follows', async () => {
      await db.insert(schema.userFollows).values([
        ...[PAIR, [BEN, ANNA]].map(([followerId, followingId]) => ({ followerId, followingId })),
        ...[ANNA, BEN].flatMap((userId) => [
          { followerId: userId, followingId: CARA },
          { followerId: CARA, followingId: userId },
        ]),
      ]);
      const friendsBoards = (viewerId: string) => ask('friendsBoards', viewerId, { args: 'input: { limit: 20 }' });
      for (const viewerId of PAIR) {
        expect(mentions(await friendsBoards(viewerId), other(viewerId))).toBe(true);
      }
      expect((await runField('mutation', 'blockUser', ANNA, { args: `userId: "${BEN}"` })).errors).toEqual([]);
      for (const viewerId of PAIR) {
        const shown = await friendsBoards(viewerId);
        expect(mentions(shown, other(viewerId))).toBe(false);
        expect(mentions(shown, CARA)).toBe(true);
      }
      await db.delete(schema.userFollows);
    });

    it('does not open a share link across the block', async () => {
      const { answer } = await runField('query', 'boardShareLink', ANNA, { args: `boardUuid: "${boardOf(ANNA)}"` });
      const { token } = answer as { token: string };
      const redeem = (viewerId: string, value: string) =>
        runField('mutation', 'redeemBoardShareLink', viewerId, { args: `token: "${value}"` });
      await block();
      const refused = (await redeem(BEN, token)).errors.map((error) => error.message);
      expect(refused).toHaveLength(1);
      expect(refused).toEqual((await redeem(BEN, token.replace(/.$/, 'x'))).errors.map((error) => error.message));
      expect(await canAccessResource('board', boardOf(ANNA), BEN)).toBe(false);
      expect((await redeem(CARA, token)).errors).toEqual([]);
    });
  });
});

describe('a gym', () => {
  it('does not name its owner across the block, and stays open', async () => {
    const gym = (viewerId: Viewer) => ask('gym', viewerId, { args: `gymUuid: "${GYM}"`, depth: 1 });
    await block();
    expect(await gym(BEN)).toMatchObject({ name: 'The Cave', ownerDisplayName: null, ownerAvatarUrl: null });
    expect(await gym(CARA)).toMatchObject({ ownerDisplayName: nameOf(ANNA) });
    expect(await gym(null)).toMatchObject({ ownerDisplayName: nameOf(ANNA) });
  });

  it('leaves the other out of the staff a visitor reads, but not out of what its owner runs', async () => {
    const staff = (viewerId: Viewer) => ask('gymMembers', viewerId, { args: `input: { gymUuid: "${GYM}" }` });
    await block();
    expect(mentions(await staff(BEN), ANNA)).toBe(false);
    expect(await staff(BEN)).toMatchObject({ totalCount: 1 });
    // Anna owns it: she has to see everyone who works there.
    expect(mentions(await staff(ANNA), BEN)).toBe(true);
    for (const reader of [CARA, null]) {
      expect(await staff(reader)).toMatchObject({ totalCount: 2 });
    }
  });
});

describe('a moderator somebody blocks', () => {
  const PROPOSAL = randomUUID();

  beforeAll(async () => {
    await db.insert(schema.communityRoles).values(PAIR.map((userId) => ({ userId, role: 'admin' as const })));
    const [gym] = await db.select({ id: schema.gyms.id }).from(schema.gyms).where(eq(schema.gyms.uuid, GYM));
    await db.insert(schema.gymClaims).values({ gymId: gym.id, claimantUserId: BEN, method: 'admin' });
    await db.insert(schema.climbProposals).values({
      uuid: PROPOSAL,
      climbUuid: CLIMB,
      boardType: 'kilter',
      proposerId: BEN,
      type: 'classic',
      proposedValue: 'true',
      currentValue: 'false',
    });
  });

  it('keeps every name in the admin queues, whoever blocked whom', async () => {
    for (const [blockerId, blockedId] of [PAIR, [BEN, ANNA]]) {
      await clearBlocks();
      await block(blockerId, blockedId);
      expect(mentions(await ask('adminBoards', ANNA, { args: 'input: { query: "Garage" }' }), nameOf(BEN))).toBe(true);
      expect(mentions(await ask('pendingGymClaims', ANNA), nameOf(BEN))).toBe(true);
      expect(mentions(await ask('communityRoles', ANNA), nameOf(BEN))).toBe(true);
    }
  });

  it('can still settle what they proposed', async () => {
    await block(BEN, ANNA);
    const { errors } = await runField('mutation', 'resolveProposal', ANNA, {
      args: `input: { proposalUuid: "${PROPOSAL}", status: rejected }`,
      depth: 1,
    });
    expect(errors).toEqual([]);
    const [proposal] = await db
      .select({ status: schema.climbProposals.status })
      .from(schema.climbProposals)
      .where(eq(schema.climbProposals.uuid, PROPOSAL));
    expect(proposal.status).toBe('rejected');
  });
});
