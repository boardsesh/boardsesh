/**
 * Blocking (#9075, docs/product/blocking.md): the number beside a comment
 * thread. A count above what the thread shows tells a climber that somebody hid
 * something from them, so each one has to match its thread for both sides of a
 * block. Real Postgres: see helpers/block-world.ts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { inArray } from 'drizzle-orm';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { resolveNotificationActor } from '../events/notification-worker';
import { canReadSocialEntity } from '../graphql/resolvers/shared/activity-privacy';
import {
  ANNA,
  BEN,
  CARA,
  CLIMBERS,
  ask,
  block,
  clearBlocks,
  follow,
  other,
  runField,
  seedClimbers,
  type Viewer,
} from './helpers/block-world';

const CLIMB = 'blocks-counted-climb';
const GYM = randomUUID();
const PROPOSAL = randomUUID();
const PAIR = [ANNA, BEN];
const tickOf = (userId: string) => `${userId}-counted-tick`;

type Item = { entityType: SocialEntityType; entityId: string };
const logOf = (userId: string): Item => ({ entityType: 'tick', entityId: tickOf(userId) });
const theGym: Item = { entityType: 'gym', entityId: GYM };
const theProposal: Item = { entityType: 'proposal', entityId: PROPOSAL };

beforeAll(async () => {
  vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
  await seedClimbers();
  for (const [followerId, followingId] of [ANNA, BEN].map((userId) => [userId, CARA])) {
    await follow(followerId, followingId);
  }
  await db.insert(schema.boardClimbs).values({
    uuid: CLIMB,
    boardType: 'kilter',
    layoutId: 90_755,
    name: 'Counted line',
    setterUsername: 'house setter',
    frames: 'p1r12',
    framesCount: 1,
    isDraft: false,
    isListed: true,
  });
  await db.insert(schema.boardseshTicks).values(
    CLIMBERS.map((userId) => ({
      uuid: tickOf(userId),
      userId,
      climbUuid: CLIMB,
      boardType: 'kilter',
      angle: 40,
      status: 'send' as const,
      climbedAt: '2026-12-01T10:00:00Z',
    })),
  );
  await db
    .insert(schema.gyms)
    .values({ uuid: GYM, slug: `blocks-counted-${GYM}`, name: 'The Cave', ownerId: CARA, isPublic: true });
  await db.insert(schema.climbProposals).values({
    uuid: PROPOSAL,
    climbUuid: CLIMB,
    boardType: 'kilter',
    angle: 40,
    proposerId: CARA,
    type: 'grade',
    proposedValue: '21',
    currentValue: '20',
  });
});
beforeEach(async () => {
  await clearBlocks();
  await db.delete(schema.comments).where(inArray(schema.comments.userId, [...CLIMBERS]));
});
afterAll(() => vi.unstubAllEnvs());

async function comment(userId: string, item: Item, parentCommentId?: number): Promise<{ id: number; uuid: string }> {
  const [created] = await db
    .insert(schema.comments)
    .values({ ...item, uuid: randomUUID(), userId, body: `${userId} writes`, parentCommentId })
    .returning({ id: schema.comments.id, uuid: schema.comments.uuid });
  return created;
}

const report = (commentUuid: string, reporterId: string) =>
  db.insert(schema.commentReports).values({
    commentUuid,
    reporterId,
    authorId: BEN,
    entityType: 'climb',
    entityId: CLIMB,
    reason: 'ABUSE',
    seenBody: 'Rude',
  });

type Counted = { uuid?: string; commentCount: number };
const countOn = (rows: Counted[], uuid: string) => rows.find((row) => row.uuid === uuid)?.commentCount;
const onClimb = `input: { boardType: "kilter", climbUuid: "${CLIMB}" }`;

async function threadTotal(viewerId: Viewer, { entityType, entityId }: Item): Promise<number> {
  const thread = await ask('comments', viewerId, {
    args: `input: { entityType: ${entityType}, entityId: "${entityId}" }`,
  });
  return (thread as { totalCount: number }).totalCount;
}

const ownLogCount = async (viewerId: string) =>
  countOn((await ask('ticks', viewerId, { args: 'input: { boardType: "kilter" }' })) as Counted[], tickOf(viewerId));

/** Every number shown beside a thread on something of Cara's, and the item it counts. */
const COUNTS_ON_CARAS: [string, Item, (viewerId: string) => Promise<number | undefined>][] = [
  [
    'followingClimbAscents',
    logOf(CARA),
    async (viewerId) =>
      countOn(
        ((await ask('followingClimbAscents', viewerId, { args: onClimb })) as { items: Counted[] }).items,
        tickOf(CARA),
      ),
  ],
  [
    'climbLogs',
    logOf(CARA),
    async (viewerId) =>
      countOn(((await ask('climbLogs', viewerId, { args: onClimb })) as { items: Counted[] }).items, tickOf(CARA)),
  ],
  [
    'gym',
    theGym,
    async (viewerId) => ((await ask('gym', viewerId, { args: `gymUuid: "${GYM}"`, depth: 1 })) as Counted).commentCount,
  ],
  [
    'climbProposals',
    theProposal,
    async (viewerId) =>
      countOn(
        ((await ask('climbProposals', viewerId, { args: onClimb })) as { proposals: Counted[] }).proposals,
        PROPOSAL,
      ),
  ],
];

describe('the number of comments', () => {
  it('on your own log matches the thread it opens, for both sides', async () => {
    for (const viewerId of PAIR) {
      await comment(other(viewerId), logOf(viewerId));
      await comment(CARA, logOf(viewerId));
      expect(await ownLogCount(viewerId)).toBe(2);
    }
    await block();
    for (const viewerId of PAIR) {
      expect(await ownLogCount(viewerId)).toBe(1);
      expect(await threadTotal(viewerId, logOf(viewerId))).toBe(1);
    }
  });

  it.each(COUNTS_ON_CARAS)('in %s matches the thread, and stays whole for everyone else', async (_name, item, read) => {
    for (const userId of PAIR) {
      await comment(userId, item);
    }
    const seenBy = async (viewerId: string) => ({
      count: await read(viewerId),
      thread: await threadTotal(viewerId, item),
    });
    for (const viewerId of PAIR) {
      expect(await seenBy(viewerId)).toEqual({ count: 2, thread: 2 });
    }
    await block();
    for (const viewerId of PAIR) {
      expect(await seenBy(viewerId)).toEqual({ count: 1, thread: 1 });
    }
    expect(await threadTotal(CARA, item)).toBe(2);
    expect(await threadTotal(null, item)).toBe(2);
  });

  // The same rule holds for a comment that the viewer reported (docs/product/comment-reports.md).
  it.each(COUNTS_ON_CARAS)('in %s leaves out what the viewer reported', async (_name, item, read) => {
    const [, bens] = [await comment(ANNA, item), await comment(BEN, item)];
    await comment(CARA, item, bens.id);
    await report(bens.uuid, ANNA);
    expect([await read(ANNA), await threadTotal(ANNA, item)]).toEqual([1, 1]);
    // The thread counts its first level, and the number beside it the answers too.
    expect([await read(BEN), await threadTotal(BEN, item)]).toEqual([3, 2]);
  });

  it('on your own log leaves out what you reported', async () => {
    const [, bens] = [await comment(CARA, logOf(ANNA)), await comment(BEN, logOf(ANNA))];
    await report(bens.uuid, ANNA);
    expect([await ownLogCount(ANNA), await threadTotal(ANNA, logOf(ANNA))]).toEqual([1, 1]);
    expect(await threadTotal(CARA, logOf(ANNA))).toBe(2);
  });

  it('on one proposal a vote answers with matches the thread too', async () => {
    for (const userId of PAIR) {
      await comment(userId, theProposal);
    }
    await block();
    const { answer, errors } = await runField('mutation', 'voteOnProposal', ANNA, {
      args: `input: { proposalUuid: "${PROPOSAL}", value: 1 }`,
      depth: 1,
    });
    expect(errors).toEqual([]);
    expect(answer).toMatchObject({ commentCount: 1 });
  });
});

describe('what was answered under a hidden comment', () => {
  /** On `owner`'s log: the other writes, then a third climber and the owner answer them. */
  async function conversationOn(owner: string) {
    const parent = await comment(other(owner), logOf(owner));
    return {
      fromCara: await comment(CARA, logOf(owner), parent.id),
      own: await comment(owner, logOf(owner), parent.id),
    };
  }
  const feedUuids = async (viewerId: Viewer) => {
    const feed = await ask('globalCommentFeed', viewerId, { args: 'input: { limit: 50 }' });
    return (feed as { comments: { uuid: string }[] }).comments.map((row) => row.uuid);
  };

  it('goes with it on your own log: out of the count, the feed and the reach of a link', async () => {
    for (const owner of PAIR) {
      const { fromCara, own } = await conversationOn(owner);
      expect(await ownLogCount(owner)).toBe(3);
      expect(await feedUuids(owner)).toEqual(expect.arrayContaining([fromCara.uuid, own.uuid]));

      await block();
      expect(await threadTotal(owner, logOf(owner))).toBe(0);
      expect(await ownLogCount(owner)).toBe(0);
      const listed = await feedUuids(owner);
      for (const { uuid } of [fromCara, own]) {
        expect(listed).not.toContain(uuid);
        expect(await canReadSocialEntity('comment', uuid, owner, 'listed')).toBe(false);
      }
      expect(await feedUuids(CARA)).toEqual(expect.arrayContaining([fromCara.uuid, own.uuid]));
      expect(await feedUuids(null)).toEqual(expect.arrayContaining([fromCara.uuid, own.uuid]));

      await clearBlocks();
      expect(await ownLogCount(owner)).toBe(3);
    }
  });

  it('does not notify the owner of the log of an answer they cannot open', async () => {
    const { fromCara } = await conversationOn(ANNA);
    const notice = () => resolveNotificationActor(ANNA, CARA, 'comment_on_tick', 'tick', tickOf(ANNA), fromCara.uuid);
    expect(await notice()).toMatchObject({ send: true });
    await block();
    expect(await notice()).toMatchObject({ send: false });
  });
});
