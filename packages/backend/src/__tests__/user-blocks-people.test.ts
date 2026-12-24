/**
 * Blocking (#9075, docs/product/blocking.md): the person themself. Their
 * profile, the lists they show in, and following. Real Postgres, and every
 * answer read whole: see helpers/block-world.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import {
  ANNA,
  BEN,
  CARA,
  ask,
  block,
  clearBlocks,
  expectHiddenBetween,
  follow,
  mentions,
  nameOf,
  other,
  runField,
  seedClimbers,
} from './helpers/block-world';

const LAYOUT_ID = 90_750;

beforeAll(async () => {
  vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
  await seedClimbers();
  // Everyone follows Cara and Cara follows everyone, so her lists hold both.
  for (const userId of [ANNA, BEN]) {
    await follow(userId, CARA);
    await follow(CARA, userId);
  }
  await db.insert(schema.boardClimbs).values(
    [ANNA, BEN].map((userId) => ({
      uuid: `climb-by-${userId}`,
      boardType: 'kilter',
      layoutId: LAYOUT_ID,
      userId,
      setterUsername: `setter ${userId.toUpperCase()}`,
      name: `Line ${userId === ANNA ? 'one' : 'two'}`,
      frames: 'p1r12',
      framesCount: 1,
      isDraft: false,
      isListed: true,
      createdAt: '2026-12-01T10:00:00.000Z',
      publishedAt: '2026-12-01T10:00:00.000Z',
    })),
  );
});
beforeEach(clearBlocks);
afterAll(() => vi.unstubAllEnvs());

describe('a profile opened by its id', () => {
  it('is missing to the person who is blocked, like an account that does not exist', async () => {
    await block();
    expect(await ask('publicProfile', BEN, { args: `userId: "${ANNA}"` })).toBeNull();
    expect(await ask('publicProfile', BEN, { args: 'userId: "blk-nobody"' })).toBeNull();
    const refused = await runField('query', 'privacyRelationship', BEN, { args: `userId: "${ANNA}"` });
    const missing = await runField('query', 'privacyRelationship', BEN, { args: 'userId: "blk-nobody"' });
    expect(refused.errors.map(({ message, extensions }) => ({ message, extensions }))).toEqual(
      missing.errors.map(({ message, extensions }) => ({ message, extensions })),
    );
    expect(refused.errors).toHaveLength(1);
  });

  it('shows the person who blocks a name and a way back, and nothing else', async () => {
    await follow(CARA, BEN);
    await block();
    expect(await ask('publicProfile', ANNA, { args: `userId: "${BEN}"` })).toMatchObject({
      id: BEN,
      displayName: nameOf(BEN),
      isBlockedByMe: true,
      isFollowedByMe: false,
      canViewActivity: false,
      followerCount: 0,
      followingCount: 0,
    });
  });

  it('is unchanged for everyone else, who are not told of the block', async () => {
    const before = await Promise.all(
      [CARA, null].map((reader) => ask('publicProfile', reader, { args: `userId: "${ANNA}"` })),
    );
    await block();
    const after = await Promise.all(
      [CARA, null].map((reader) => ask('publicProfile', reader, { args: `userId: "${ANNA}"` })),
    );
    expect(after).toEqual(before);
    expect(after).toEqual([
      expect.objectContaining({ id: ANNA, isBlockedByMe: false }),
      expect.objectContaining({ id: ANNA, isBlockedByMe: false }),
    ]);
  });
});

describe('lists of people', () => {
  it('leaves each out of the other’s view of a follower list, and out of its count', async () => {
    await expectHiddenBetween((viewerId) => ask('followers', viewerId, { args: `input: { userId: "${CARA}" }` }));
    expect(await ask('followers', ANNA, { args: `input: { userId: "${CARA}" }` })).toMatchObject({ totalCount: 1 });
    expect(await ask('followers', null, { args: `input: { userId: "${CARA}" }` })).toMatchObject({ totalCount: 2 });
  });

  it('leaves each out of the other’s view of a following list, and out of its count', async () => {
    await expectHiddenBetween((viewerId) => ask('following', viewerId, { args: `input: { userId: "${CARA}" }` }));
    expect(await ask('following', BEN, { args: `input: { userId: "${CARA}" }` })).toMatchObject({ totalCount: 1 });
    expect(await ask('following', null, { args: `input: { userId: "${CARA}" }` })).toMatchObject({ totalCount: 2 });
  });

  it('answers for the other’s own lists as it does for a missing account', async () => {
    await block();
    for (const field of ['followers', 'following']) {
      for (const [viewerId, userId] of [
        [ANNA, BEN],
        [BEN, ANNA],
      ]) {
        const refused = await runField('query', field, viewerId, { args: `input: { userId: "${userId}" }` });
        const missing = await runField('query', field, viewerId, { args: 'input: { userId: "blk-nobody" }' });
        expect(mentions(refused.answer, CARA)).toBe(false);
        expect(refused.answer).toEqual(missing.answer);
        expect(refused.errors.map((error) => error.message)).toEqual(missing.errors.map((error) => error.message));
      }
    }
  });

  it('leaves each out of the other’s search for people', async () => {
    await expectHiddenBetween((viewerId) => ask('searchUsers', viewerId, { args: 'input: { query: "blk-" }' }), {
      signedOut: false,
    });
  });

  it('leaves each and their setter name out of the other’s search for people and setters', async () => {
    const search = (viewerId: string | null) =>
      ask('searchUsersAndSetters', viewerId, { args: 'input: { query: "blk-" }' });
    await expectHiddenBetween(search, { signedOut: false });
    expect(mentions(await search(ANNA), 'setter BLK-BEN')).toBe(false);
    expect(mentions(await search(BEN), 'setter BLK-ANNA')).toBe(false);
    expect(mentions(await search(CARA), 'setter BLK-ANNA')).toBe(true);
  });
});

describe('the climbs somebody set', () => {
  it('stay in the catalogue with the setter’s name, and link to no account', async () => {
    const climb = (viewerId: string | null, userId: string) =>
      ask('climb', viewerId, {
        args: `boardName: "kilter", layoutId: ${LAYOUT_ID}, sizeId: 10, setIds: "1", angle: 40, climbUuid: "climb-by-${userId}"`,
        depth: 1,
      });
    expect(await climb(ANNA, BEN)).toMatchObject({ userId: BEN });
    await block();
    for (const viewerId of [ANNA, BEN]) {
      expect(await climb(viewerId, other(viewerId))).toMatchObject({
        userId: null,
        setter_username: `setter ${other(viewerId).toUpperCase()}`,
      });
      expect(await climb(viewerId, viewerId)).toMatchObject({ userId: viewerId });
    }
    for (const reader of [CARA, null]) {
      expect(await climb(reader, ANNA)).toMatchObject({ userId: ANNA });
    }
  });

  it('answer a list by account as for an account that does not exist', async () => {
    const climbsOf = (viewerId: string | null, userId: string) =>
      ask('userClimbs', viewerId, { args: `input: { userId: "${userId}" }`, depth: 2 });
    const missing = await climbsOf(CARA, 'blk-nobody');
    expect(missing).toMatchObject({ climbs: [], totalCount: 0, hasMore: false });
    for (const viewerId of [ANNA, BEN]) {
      expect(await climbsOf(viewerId, other(viewerId))).toMatchObject({ totalCount: 1 });
    }
    await block();
    for (const viewerId of [ANNA, BEN]) {
      expect(await climbsOf(viewerId, other(viewerId))).toEqual(missing);
      expect(await climbsOf(viewerId, viewerId)).toMatchObject({ totalCount: 1 });
      for (const reader of [CARA, null]) {
        expect(await climbsOf(reader, viewerId)).toMatchObject({ totalCount: 1 });
      }
    }
  });

  it('name no account on the setter page or beside the setter’s avatar', async () => {
    await expectHiddenBetween((viewerId, userId) =>
      ask('setterProfile', viewerId, { args: `input: { username: "setter ${userId.toUpperCase()}" }` }),
    );
    await expectHiddenBetween((viewerId, userId) =>
      ask('setterAvatars', viewerId, { args: `boardType: "kilter", usernames: ["setter ${userId.toUpperCase()}"]` }),
    );
  });
});

describe('following', () => {
  it('is refused both ways as if the account did not exist', async () => {
    await block();
    for (const field of ['followUser', 'requestFollow']) {
      const argsFor = (userId: string) =>
        field === 'followUser' ? `input: { userId: "${userId}" }` : `userId: "${userId}"`;
      for (const viewerId of [ANNA, BEN]) {
        const refused = await runField('mutation', field, viewerId, { args: argsFor(other(viewerId)) });
        const missing = await runField('mutation', field, viewerId, { args: argsFor('blk-nobody') });
        expect(refused.errors).toHaveLength(1);
        expect(refused.errors.map(({ message, extensions }) => ({ message, extensions }))).toEqual(
          missing.errors.map(({ message, extensions }) => ({ message, extensions })),
        );
      }
    }
    expect(await db.select().from(schema.userFollows)).toHaveLength(4);
  });

  it('is open to everyone else', async () => {
    await block();
    expect((await runField('mutation', 'followUser', CARA, { args: `input: { userId: "${ANNA}" }` })).errors).toEqual(
      [],
    );
  });
});
