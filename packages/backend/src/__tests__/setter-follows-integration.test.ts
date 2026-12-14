import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { setterFollowMutations, setterFollowQueries } from '../graphql/resolvers/social/setter-follows';

const TEST_USER_ID = 'setter-follows-integration-user';
const CLIMB_PREFIX = 'setter-follows-integration-climb-';

async function insertUser(id: string) {
  await db.execute(sql`
    INSERT INTO "users" (id, email, name, created_at, updated_at)
    VALUES (${id}, ${id + '@test.com'}, ${'Test ' + id}, NOW(), NOW())
    ON CONFLICT (id) DO NOTHING
  `);
}

async function insertClimb(params: {
  uuid: string;
  boardType: string;
  /** Defaults to layout 1. */
  layoutId?: number;
  setterUsername: string | null;
  userId?: string | null;
  ascensionistCount: number;
  /** Community-moderation flag; defaults to visible. */
  isHidden?: boolean;
  /** Defaults to listed. */
  isListed?: boolean;
  /** Defaults to published. */
  isDraft?: boolean;
}) {
  await db.execute(sql`
    INSERT INTO "board_climbs" (
      uuid,
      board_type,
      layout_id,
      setter_username,
      name,
      frames,
      frames_count,
      is_draft,
      is_listed,
      is_hidden,
      edge_left,
      edge_right,
      edge_bottom,
      edge_top,
      created_at,
      user_id,
      characteristics
    )
    VALUES (
      ${params.uuid},
      ${params.boardType},
      ${params.layoutId ?? 1},
      ${params.setterUsername},
      ${params.uuid},
      'p1r1',
      1,
      ${params.isDraft ?? false},
      ${params.isListed ?? true},
      ${params.isHidden ?? false},
      0,
      100,
      0,
      150,
      '2026-01-01',
      ${params.userId ?? null},
      ${sql.raw("ARRAY['no_match']::text[]")}
    )
  `);

  await db.execute(sql`
    INSERT INTO "board_climb_stats" (
      board_type,
      climb_uuid,
      angle,
      display_difficulty,
      benchmark_difficulty,
      ascensionist_count,
      difficulty_average,
      quality_average
    )
    VALUES (
      ${params.boardType},
      ${params.uuid},
      40,
      20,
      NULL,
      ${params.ascensionistCount},
      20,
      3.5
    )
  `);
}

async function cleanup() {
  await db.execute(sql`DELETE FROM "user_board_mappings" WHERE "user_id" = ${TEST_USER_ID}`);
  await db.execute(sql`DELETE FROM "board_climb_stats" WHERE "climb_uuid" LIKE ${CLIMB_PREFIX + '%'}`);
  await db.execute(sql`DELETE FROM "board_climbs" WHERE "uuid" LIKE ${CLIMB_PREFIX + '%'}`);
}

describe('setterFollowQueries.userClimbs', () => {
  beforeAll(async () => {
    await insertUser(TEST_USER_ID);
  });

  afterEach(async () => {
    await cleanup();
  });

  it('matches linked setter usernames on board_type as well as username', async () => {
    await db.execute(sql`
      INSERT INTO "user_board_mappings" (
        "user_id",
        "board_type",
        "board_user_id",
        "board_username"
      )
      VALUES (${TEST_USER_ID}, 'kilter', 101, 'shared-setter')
    `);

    await insertClimb({
      uuid: `${CLIMB_PREFIX}direct`,
      boardType: 'tension',
      setterUsername: 'local-user',
      userId: TEST_USER_ID,
      ascensionistCount: 12,
    });
    await insertClimb({
      uuid: `${CLIMB_PREFIX}linked-kilter`,
      boardType: 'kilter',
      setterUsername: 'shared-setter',
      ascensionistCount: 30,
    });
    await insertClimb({
      uuid: `${CLIMB_PREFIX}wrong-board`,
      boardType: 'tension',
      setterUsername: 'shared-setter',
      ascensionistCount: 50,
    });

    const result = await setterFollowQueries.userClimbs(
      null,
      { input: { userId: TEST_USER_ID, sortBy: 'popular', limit: 10, offset: 0 } },
      {} as never,
    );

    expect(result.totalCount).toBe(2);
    expect(result.climbs.map((climb) => climb.uuid)).toEqual([`${CLIMB_PREFIX}linked-kilter`, `${CLIMB_PREFIX}direct`]);
  });

  // The mocked guard in resolver-climb-fields.test.ts can only read the SQL text
  // back; this proves the column actually survives the owned_climbs CTE and the
  // outer SELECT against a real Postgres, as a text[] and not a string (#5214).
  it('returns the stored characteristics array', async () => {
    await insertClimb({
      uuid: `${CLIMB_PREFIX}rules`,
      boardType: 'tension',
      setterUsername: 'local-user',
      userId: TEST_USER_ID,
      ascensionistCount: 3,
    });

    const result = await setterFollowQueries.userClimbs(
      null,
      { input: { userId: TEST_USER_ID, sortBy: 'popular', limit: 10, offset: 0 } },
      {} as never,
    );

    expect(result.climbs[0]?.characteristics).toEqual(['no_match']);
  });

  describe('visibility DRAFT', () => {
    const ownerCtx = { isAuthenticated: true, userId: TEST_USER_ID } as ConnectionContext;
    const otherCtx = { isAuthenticated: true, userId: 'setter-follows-integration-stranger' } as ConnectionContext;
    const anonymousCtx = { isAuthenticated: false } as ConnectionContext;

    async function seedDraftsAndPublished() {
      await db.execute(sql`
        INSERT INTO "user_board_mappings" ("user_id", "board_type", "board_user_id", "board_username")
        VALUES (${TEST_USER_ID}, 'kilter', 101, 'shared-setter')
      `);
      await insertClimb({
        uuid: `${CLIMB_PREFIX}published`,
        boardType: 'kilter',
        setterUsername: 'local-user',
        userId: TEST_USER_ID,
        ascensionistCount: 4,
      });
      await insertClimb({
        uuid: `${CLIMB_PREFIX}draft-kilter`,
        boardType: 'kilter',
        setterUsername: 'local-user',
        userId: TEST_USER_ID,
        ascensionistCount: 0,
        isDraft: true,
        isListed: false,
      });
      await insertClimb({
        uuid: `${CLIMB_PREFIX}draft-tension`,
        boardType: 'tension',
        setterUsername: 'local-user',
        userId: TEST_USER_ID,
        ascensionistCount: 0,
        isDraft: true,
        isListed: false,
      });
      // A draft under the owner's linked login with no Boardsesh owner opens
      // for nobody, so the drafts list leaves it out.
      await insertClimb({
        uuid: `${CLIMB_PREFIX}draft-linked-only`,
        boardType: 'kilter',
        setterUsername: 'shared-setter',
        ascensionistCount: 0,
        isDraft: true,
        isListed: false,
      });
    }

    function userClimbsInput(visibility?: 'PUBLISHED' | 'DRAFT') {
      return { input: { userId: TEST_USER_ID, sortBy: 'popular', limit: 10, offset: 0, visibility } };
    }

    it("counts the owner's drafts with the drafts list's own predicate, and refuses a signed-out caller", async () => {
      await seedDraftsAndPublished();

      const list = await setterFollowQueries.userClimbs(null, userClimbsInput('DRAFT'), ownerCtx);
      await expect(setterFollowQueries.myDraftClimbCount(null, undefined, ownerCtx)).resolves.toBe(list.totalCount);
      await expect(setterFollowQueries.myDraftClimbCount(null, undefined, otherCtx)).resolves.toBe(0);
      await expect(setterFollowQueries.myDraftClimbCount(null, undefined, anonymousCtx)).rejects.toThrow();
    });

    it('gives the owner their own drafts from every board, and no published climbs', async () => {
      await seedDraftsAndPublished();

      const result = await setterFollowQueries.userClimbs(null, userClimbsInput('DRAFT'), ownerCtx);

      expect(result.totalCount).toBe(2);
      expect(result.climbs.map((climb) => climb.uuid).sort()).toEqual([
        `${CLIMB_PREFIX}draft-kilter`,
        `${CLIMB_PREFIX}draft-tension`,
      ]);
    });

    it("keeps drafts out of the owner's published list", async () => {
      await seedDraftsAndPublished();

      const result = await setterFollowQueries.userClimbs(null, userClimbsInput(), ownerCtx);

      expect(result.climbs.map((climb) => climb.uuid)).toEqual([`${CLIMB_PREFIX}published`]);
    });

    it('never shows drafts to another signed-in climber', async () => {
      await seedDraftsAndPublished();

      const result = await setterFollowQueries.userClimbs(null, userClimbsInput('DRAFT'), otherCtx);

      expect(result).toEqual({ climbs: [], totalCount: 0, hasMore: false });
    });

    it('never shows drafts to a signed-out caller', async () => {
      await seedDraftsAndPublished();

      const result = await setterFollowQueries.userClimbs(null, userClimbsInput('DRAFT'), anonymousCtx);

      expect(result).toEqual({ climbs: [], totalCount: 0, hasMore: false });
    });

    it("keeps drafts off the owner's public profile for everyone else", async () => {
      await seedDraftsAndPublished();

      for (const ctx of [otherCtx, anonymousCtx]) {
        const result = await setterFollowQueries.userClimbs(null, userClimbsInput(), ctx);
        expect(result.climbs.map((climb) => climb.uuid)).toEqual([`${CLIMB_PREFIX}published`]);
      }
    });

    it('lists the draft edited last first, marked as a draft with its edit time and saved angle', async () => {
      await seedDraftsAndPublished();
      // Two statements: the row trigger stamps updated_at on any other change.
      await db.execute(sql`UPDATE "board_climbs" SET "angle" = 25 WHERE "uuid" = ${`${CLIMB_PREFIX}draft-kilter`}`);
      await db.execute(sql`
        UPDATE "board_climbs" SET "updated_at" = '2026-03-01T00:00:00Z'
        WHERE "uuid" = ${`${CLIMB_PREFIX}draft-kilter`}
      `);
      await db.execute(sql`
        UPDATE "board_climbs" SET "updated_at" = '2026-02-01T00:00:00Z'
        WHERE "uuid" = ${`${CLIMB_PREFIX}draft-tension`}
      `);
      // Drafts have no stats: the angle shown is the one the draft was saved at.
      await db.execute(sql`DELETE FROM "board_climb_stats" WHERE "climb_uuid" = ${`${CLIMB_PREFIX}draft-kilter`}`);

      const result = await setterFollowQueries.userClimbs(null, userClimbsInput('DRAFT'), ownerCtx);

      expect(result.climbs.map((climb) => climb.uuid)).toEqual([
        `${CLIMB_PREFIX}draft-kilter`,
        `${CLIMB_PREFIX}draft-tension`,
      ]);
      expect(result.climbs[0]).toMatchObject({
        is_draft: true,
        userId: TEST_USER_ID,
        updated_at: '2026-03-01T00:00:00.000Z',
        angle: 25,
      });
    });

    describe('on a spray wall', () => {
      const CREW_USER_ID = 'setter-follows-integration-crew';
      const WALL_UUID = 'setter-follows-integration-wall';
      const WALL_LAYOUT_ID = 990_870;

      beforeEach(async () => {
        await insertUser(CREW_USER_ID);
        await db.insert(dbSchema.userBoards).values({
          uuid: WALL_UUID,
          slug: WALL_UUID,
          ownerId: CREW_USER_ID,
          boardType: 'spray',
          layoutId: WALL_LAYOUT_ID,
          sizeId: WALL_LAYOUT_ID,
          setIds: '1',
          name: 'Crew wall',
          isPublic: true,
        });
        await db.insert(dbSchema.sprayWalls).values({ boardUuid: WALL_UUID, layoutId: WALL_LAYOUT_ID });
      });

      afterEach(async () => {
        await db.delete(dbSchema.sprayWalls).where(eq(dbSchema.sprayWalls.boardUuid, WALL_UUID));
        await db.delete(dbSchema.userBoards).where(eq(dbSchema.userBoards.uuid, WALL_UUID));
      });

      it("lists only the caller's own drafts, never the rest of the crew's", async () => {
        await insertClimb({
          uuid: `${CLIMB_PREFIX}spray-own-draft`,
          boardType: 'spray',
          layoutId: WALL_LAYOUT_ID,
          setterUsername: null,
          userId: TEST_USER_ID,
          ascensionistCount: 0,
          isDraft: true,
          isListed: false,
        });
        await insertClimb({
          uuid: `${CLIMB_PREFIX}spray-crew-draft`,
          boardType: 'spray',
          layoutId: WALL_LAYOUT_ID,
          setterUsername: null,
          userId: CREW_USER_ID,
          ascensionistCount: 0,
          isDraft: true,
          isListed: false,
        });

        const result = await setterFollowQueries.userClimbs(null, userClimbsInput('DRAFT'), ownerCtx);

        expect(result.climbs.map((climb) => climb.uuid)).toEqual([`${CLIMB_PREFIX}spray-own-draft`]);
      });
    });
  });
});

describe('setterFollowQueries.setterProfile', () => {
  const HIDDEN_SETTER = 'setter-follows-integration-hidden-setter';

  afterEach(async () => {
    await cleanup();
  });

  it('keeps the profile alive when every climb is hidden, and counts zero', async () => {
    // Moderation hides climbs, not people. If the existence check filtered on
    // is_hidden, this setter's public page would 404 the moment their last climb
    // was hidden — the failure this test exists to catch.
    await insertClimb({
      uuid: `${CLIMB_PREFIX}all-hidden`,
      boardType: 'kilter',
      setterUsername: HIDDEN_SETTER,
      ascensionistCount: 5,
      isHidden: true,
    });

    const profile = await setterFollowQueries.setterProfile(null, { input: { username: HIDDEN_SETTER } }, {} as never);

    expect(profile).not.toBeNull();
    expect(profile?.username).toBe(HIDDEN_SETTER);
    expect(profile?.boardTypes).toEqual(['kilter']);
    expect(profile?.climbCount).toBe(0);
  });

  it('counts only the climbs a visitor can browse to', async () => {
    await insertClimb({
      uuid: `${CLIMB_PREFIX}visible-1`,
      boardType: 'kilter',
      setterUsername: HIDDEN_SETTER,
      ascensionistCount: 5,
    });
    await insertClimb({
      uuid: `${CLIMB_PREFIX}visible-2`,
      boardType: 'kilter',
      setterUsername: HIDDEN_SETTER,
      ascensionistCount: 5,
    });
    await insertClimb({
      uuid: `${CLIMB_PREFIX}hidden-1`,
      boardType: 'kilter',
      setterUsername: HIDDEN_SETTER,
      ascensionistCount: 5,
      isHidden: true,
    });

    const profile = await setterFollowQueries.setterProfile(null, { input: { username: HIDDEN_SETTER } }, {} as never);

    expect(profile?.climbCount).toBe(2);
  });
});

// #6561: following or unfollowing a setter name also follows or unfollows the
// account behind it. That account is found the way `setterProfile` names it:
// first the account that set the name's listable climbs, then a login linked
// under the name on a board the name has climbs on, and a private account's
// linked login only for viewers who may already see its activity.
describe('setterFollowMutations: the account behind a setter name (real DB)', () => {
  // "x" in the issue: one login name that different accounts link on different boards.
  const SETTER_NAME = 'setter-follows-integration-x';
  const STRANGER = 'setter-follows-integration-stranger';
  /** A private account that linked the name. */
  const PRIVATE_LINK = 'setter-follows-integration-private-link';
  /** A public account that linked the name. */
  const PUBLIC_LINK = 'setter-follows-integration-public-link';
  /** The public account that set the Kilter climbs under the name. */
  const KILTER_AUTHOR = 'setter-follows-integration-kilter-author';
  const USERS = [STRANGER, PRIVATE_LINK, PUBLIC_LINK, KILTER_AUTHOR];

  const asStranger = { isAuthenticated: true, userId: STRANGER, connectionId: STRANGER } as ConnectionContext;
  const followName = () =>
    setterFollowMutations.followSetter(null, { input: { setterUsername: SETTER_NAME } }, asStranger);
  const unfollowName = () =>
    setterFollowMutations.unfollowSetter(null, { input: { setterUsername: SETTER_NAME } }, asStranger);

  async function linkLogin(userId: string, boardType: string) {
    await db.insert(dbSchema.userBoardMappings).values({ userId, boardType, boardUsername: SETTER_NAME });
  }

  /** A published Kilter climb under the name; `userId` null is a synced climb with no account on it. */
  async function kilterClimbUnderName(suffix: string, userId: string | null) {
    await insertClimb({
      uuid: `${CLIMB_PREFIX}x-${suffix}`,
      boardType: 'kilter',
      setterUsername: SETTER_NAME,
      userId,
      ascensionistCount: 1,
    });
  }

  async function strangerRequestsTo(recipientId: string) {
    return db
      .select()
      .from(dbSchema.userFollowRequests)
      .where(
        and(
          eq(dbSchema.userFollowRequests.requesterId, STRANGER),
          eq(dbSchema.userFollowRequests.recipientId, recipientId),
        ),
      );
  }

  async function strangerFollowsOf(followingId: string) {
    return db
      .select()
      .from(dbSchema.userFollows)
      .where(and(eq(dbSchema.userFollows.followerId, STRANGER), eq(dbSchema.userFollows.followingId, followingId)));
  }

  async function strangerSetterFollows() {
    return db
      .select()
      .from(dbSchema.setterFollows)
      .where(
        and(eq(dbSchema.setterFollows.followerId, STRANGER), eq(dbSchema.setterFollows.setterUsername, SETTER_NAME)),
      );
  }

  beforeEach(async () => {
    for (const id of USERS) {
      await insertUser(id);
    }
    await db.insert(dbSchema.userProfiles).values([
      { userId: PRIVATE_LINK, isPrivate: true },
      { userId: PUBLIC_LINK, isPrivate: false },
      { userId: KILTER_AUTHOR, isPrivate: false },
    ]);
  });

  afterEach(async () => {
    await cleanup();
    // Cascades to the mappings, profiles, follows, follow requests and setter follows.
    await db.delete(dbSchema.users).where(inArray(dbSchema.users.id, USERS));
  });

  it('sends no follow request to a private account that linked the name on another board', async () => {
    await linkLogin(PRIVATE_LINK, 'tension');
    await kilterClimbUnderName('by-author', KILTER_AUTHOR);

    await expect(followName()).resolves.toBe(true);

    expect(await strangerSetterFollows()).toHaveLength(1);
    expect(await strangerRequestsTo(PRIVATE_LINK)).toEqual([]);
    // The account that set the Kilter climbs is the one followed.
    expect(await strangerFollowsOf(KILTER_AUTHOR)).toHaveLength(1);
  });

  it('follows the name alone when its climbs carry no account and the login is on another board', async () => {
    await linkLogin(PRIVATE_LINK, 'tension');
    await kilterClimbUnderName('synced', null);

    await expect(followName()).resolves.toBe(true);

    expect(await strangerSetterFollows()).toHaveLength(1);
    expect(await strangerRequestsTo(PRIVATE_LINK)).toEqual([]);
  });

  it('sends no follow request to a private account by its linked login alone, on the same board', async () => {
    // No climb names the private account, so the name does not lead to it.
    await linkLogin(PRIVATE_LINK, 'kilter');
    await kilterClimbUnderName('synced', null);

    await expect(followName()).resolves.toBe(true);

    expect(await strangerSetterFollows()).toHaveLength(1);
    expect(await strangerRequestsTo(PRIVATE_LINK)).toEqual([]);
  });

  it('asks a private account that set the climbs, without following it', async () => {
    await kilterClimbUnderName('by-private', PRIVATE_LINK);

    await expect(followName()).resolves.toBe(true);

    expect(await strangerRequestsTo(PRIVATE_LINK)).toHaveLength(1);
    expect(await strangerFollowsOf(PRIVATE_LINK)).toEqual([]);
  });

  it('keeps a follow of a public account that linked the name on another board when unfollowing the name', async () => {
    await linkLogin(PUBLIC_LINK, 'tension');
    await kilterClimbUnderName('synced', null);
    // The stranger followed this account on its own, and the name separately.
    await db.insert(dbSchema.userFollows).values({ followerId: STRANGER, followingId: PUBLIC_LINK });
    await db.insert(dbSchema.setterFollows).values({ followerId: STRANGER, setterUsername: SETTER_NAME });

    await expect(unfollowName()).resolves.toBe(true);

    expect(await strangerSetterFollows()).toEqual([]);
    expect(await strangerFollowsOf(PUBLIC_LINK)).toHaveLength(1);
  });

  it('follows and unfollows a public account linked on the board the climbs are on', async () => {
    await linkLogin(PUBLIC_LINK, 'kilter');
    await kilterClimbUnderName('synced', null);

    await expect(followName()).resolves.toBe(true);
    expect(await strangerFollowsOf(PUBLIC_LINK)).toHaveLength(1);

    await expect(unfollowName()).resolves.toBe(true);
    expect(await strangerSetterFollows()).toEqual([]);
    expect(await strangerFollowsOf(PUBLIC_LINK)).toEqual([]);
  });
});

// The Discover setter row's faces. Every name resolves through the same
// `getSetterAccounts` rule `setterProfile` and the follow mutations read, on
// the board asked about, and only a name whose account has a photo answers.
describe('setterFollowQueries.setterAvatars (real DB)', () => {
  const NAME = (suffix: string) => `setter-avatars-${suffix}`;
  const photoOf = (userId: string) => `https://cdn.test/avatars/${userId}.jpg`;

  const STRANGER = 'setter-avatars-stranger';
  /** A public account with a photo that set the Kilter climbs under ten names. */
  const AUTHOR = 'setter-avatars-author';
  /** A private account with a photo that set the climbs under its name. */
  const PRIVATE_AUTHOR = 'setter-avatars-private-author';
  /** A public account with no photo at all. */
  const NO_PHOTO_AUTHOR = 'setter-avatars-no-photo-author';
  /** A public account whose only photo is its sign-in provider's picture. */
  const PROVIDER_PHOTO_AUTHOR = 'setter-avatars-provider-photo-author';
  /** A public account with a photo whose only climb under its name the community hid. */
  const HIDDEN_AUTHOR = 'setter-avatars-hidden-author';
  /** A public account with a photo whose only climb under its name is unlisted. */
  const UNLISTED_AUTHOR = 'setter-avatars-unlisted-author';
  /** A public account with a photo linked by its Kilter login. */
  const PUBLIC_LINK = 'setter-avatars-public-link';
  /** A private account with a photo linked by its Kilter login alone. */
  const PRIVATE_LINK = 'setter-avatars-private-link';
  /** An approved follower of PRIVATE_LINK. */
  const FOLLOWER = 'setter-avatars-follower';
  /** A public account with a photo linked on Tension, under a name with Kilter climbs only. */
  const OTHER_BOARD_LINK = 'setter-avatars-other-board-link';
  /** A public account with a photo linked on Kilter, under a name whose only Kilter climb is unlisted. */
  const UNLISTED_LINK = 'setter-avatars-unlisted-link';
  /** A public account with a photo linked on Kilter, under a name whose only Kilter climb is a draft. */
  const DRAFT_LINK = 'setter-avatars-draft-link';
  /** A public account with a photo linked on Tension, under a name with climbs on Kilter and Tension. */
  const CROSS_BOARD_LINK = 'setter-avatars-cross-board-link';
  const USERS = [
    STRANGER,
    AUTHOR,
    PRIVATE_AUTHOR,
    NO_PHOTO_AUTHOR,
    PROVIDER_PHOTO_AUTHOR,
    HIDDEN_AUTHOR,
    UNLISTED_AUTHOR,
    PUBLIC_LINK,
    PRIVATE_LINK,
    FOLLOWER,
    OTHER_BOARD_LINK,
    UNLISTED_LINK,
    DRAFT_LINK,
    CROSS_BOARD_LINK,
  ];
  const AUTHORED_NAMES = Array.from({ length: 10 }, (_, index) => NAME(`authored-${index}`));

  const ctxFor = (userId: string) => ({ isAuthenticated: true, userId, connectionId: userId }) as ConnectionContext;
  const anonymous = {
    isAuthenticated: false,
    userId: undefined,
    connectionId: 'setter-avatars-anon',
  } as ConnectionContext;
  const avatars = (usernames: string[], ctx: ConnectionContext = ctxFor(STRANGER), boardType = 'kilter') =>
    setterFollowQueries.setterAvatars(null, { boardType, usernames }, ctx);

  async function climbUnder(
    name: string,
    userId: string | null,
    extra: { boardType?: string; isHidden?: boolean; isListed?: boolean; isDraft?: boolean } = {},
  ) {
    await insertClimb({
      uuid: `${CLIMB_PREFIX}avatars-${name}-${userId ?? 'synced'}-${extra.boardType ?? 'kilter'}`,
      boardType: extra.boardType ?? 'kilter',
      setterUsername: name,
      userId,
      ascensionistCount: 1,
      isHidden: extra.isHidden,
      isListed: extra.isListed,
      isDraft: extra.isDraft,
    });
  }

  beforeEach(async () => {
    for (const id of USERS) {
      await insertUser(id);
    }
    await db
      .insert(dbSchema.userProfiles)
      .values([
        { userId: STRANGER },
        { userId: AUTHOR, avatarUrl: photoOf(AUTHOR) },
        { userId: PRIVATE_AUTHOR, isPrivate: true, avatarUrl: photoOf(PRIVATE_AUTHOR) },
        { userId: NO_PHOTO_AUTHOR },
        { userId: HIDDEN_AUTHOR, avatarUrl: photoOf(HIDDEN_AUTHOR) },
        { userId: UNLISTED_AUTHOR, avatarUrl: photoOf(UNLISTED_AUTHOR) },
        { userId: PUBLIC_LINK, avatarUrl: photoOf(PUBLIC_LINK) },
        { userId: PRIVATE_LINK, isPrivate: true, avatarUrl: photoOf(PRIVATE_LINK) },
        { userId: OTHER_BOARD_LINK, avatarUrl: photoOf(OTHER_BOARD_LINK) },
        { userId: UNLISTED_LINK, avatarUrl: photoOf(UNLISTED_LINK) },
        { userId: DRAFT_LINK, avatarUrl: photoOf(DRAFT_LINK) },
        { userId: CROSS_BOARD_LINK, avatarUrl: photoOf(CROSS_BOARD_LINK) },
      ]);
    await db
      .update(dbSchema.users)
      .set({ image: photoOf(PROVIDER_PHOTO_AUTHOR) })
      .where(eq(dbSchema.users.id, PROVIDER_PHOTO_AUTHOR));
    await db.insert(dbSchema.userFollows).values({ followerId: FOLLOWER, followingId: PRIVATE_LINK });
    await db.insert(dbSchema.userBoardMappings).values([
      { userId: PUBLIC_LINK, boardType: 'kilter', boardUsername: NAME('public-link') },
      { userId: PRIVATE_LINK, boardType: 'kilter', boardUsername: NAME('private-link') },
      { userId: OTHER_BOARD_LINK, boardType: 'tension', boardUsername: NAME('other-board') },
      { userId: UNLISTED_LINK, boardType: 'kilter', boardUsername: NAME('unlisted-link') },
      { userId: DRAFT_LINK, boardType: 'kilter', boardUsername: NAME('draft-link') },
      { userId: CROSS_BOARD_LINK, boardType: 'tension', boardUsername: NAME('cross-board') },
    ]);

    for (const name of AUTHORED_NAMES) {
      await climbUnder(name, AUTHOR);
    }
    await climbUnder(NAME('private-author'), PRIVATE_AUTHOR);
    await climbUnder(NAME('no-photo'), NO_PHOTO_AUTHOR);
    await climbUnder(NAME('provider-photo'), PROVIDER_PHOTO_AUTHOR);
    await climbUnder(NAME('hidden'), HIDDEN_AUTHOR, { isHidden: true });
    await climbUnder(NAME('unlisted'), UNLISTED_AUTHOR, { isListed: false });
    // Synced climbs carry no account; the linked logins are what name one.
    await climbUnder(NAME('public-link'), null);
    await climbUnder(NAME('private-link'), null);
    await climbUnder(NAME('other-board'), null);
    await climbUnder(NAME('unlisted-link'), null, { isListed: false });
    await climbUnder(NAME('draft-link'), null, { isDraft: true });
    await climbUnder(NAME('cross-board'), null);
    await climbUnder(NAME('cross-board'), null, { boardType: 'tension' });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await cleanup();
    // Cascades to the mappings, profiles and follows.
    await db.delete(dbSchema.users).where(inArray(dbSchema.users.id, USERS));
  });

  it('answers a page of names in at most two queries, in request order', async () => {
    const lookups = vi.spyOn(db, 'selectDistinctOn');
    const names = [NAME('public-link'), ...AUTHORED_NAMES, NAME('unknown')];

    const result = await avatars(names);

    expect(result).toEqual([
      { setterUsername: NAME('public-link'), userId: PUBLIC_LINK, avatarUrl: photoOf(PUBLIC_LINK) },
      ...AUTHORED_NAMES.map((name) => ({ setterUsername: name, userId: AUTHOR, avatarUrl: photoOf(AUTHOR) })),
    ]);
    // One for the twelve names' authors, one for the two names left over.
    expect(lookups).toHaveBeenCalledTimes(2);

    lookups.mockClear();
    await avatars(AUTHORED_NAMES);
    // Every name resolved from its climbs, so no linked-login query.
    expect(lookups).toHaveBeenCalledTimes(1);
  });

  it("keeps a private account's photo from a caller who may not see it, when only its linked login names it", async () => {
    for (const ctx of [ctxFor(STRANGER), anonymous]) {
      expect(await avatars([NAME('private-link')], ctx)).toEqual([]);
    }
    const shown = [{ setterUsername: NAME('private-link'), userId: PRIVATE_LINK, avatarUrl: photoOf(PRIVATE_LINK) }];
    expect(await avatars([NAME('private-link')], ctxFor(FOLLOWER))).toEqual(shown);
    expect(await avatars([NAME('private-link')], ctxFor(PRIVATE_LINK))).toEqual(shown);
  });

  it("shows a private account's photo when it set the name's published climbs, as setterProfile names it", async () => {
    for (const ctx of [ctxFor(STRANGER), anonymous]) {
      expect(await avatars([NAME('private-author')], ctx)).toEqual([
        { setterUsername: NAME('private-author'), userId: PRIVATE_AUTHOR, avatarUrl: photoOf(PRIVATE_AUTHOR) },
      ]);
    }
  });

  it('names no one behind a climb the community hid or an unlisted climb', async () => {
    expect(await avatars([NAME('hidden'), NAME('unlisted')])).toEqual([]);
    expect(await avatars([NAME('hidden'), NAME('unlisted')], ctxFor(HIDDEN_AUTHOR))).toEqual([]);
  });

  it('never names a login on a board the name has no visible climbs on', async () => {
    // Linked on Tension, but the name's climbs are on Kilter.
    expect(await avatars([NAME('other-board')], ctxFor(STRANGER), 'kilter')).toEqual([]);
    expect(await avatars([NAME('other-board')], ctxFor(STRANGER), 'tension')).toEqual([]);
  });

  it('never names a login by a name whose only climbs on the board are unlisted or drafts', async () => {
    // setterStats never lists these names, so a caller could only reach them by
    // guessing; the linked login must still need a published, listed climb.
    expect(await avatars([NAME('unlisted-link'), NAME('draft-link')])).toEqual([]);
  });

  it('only looks on the board asked about', async () => {
    expect(await avatars([AUTHORED_NAMES[0]], ctxFor(STRANGER), 'tension')).toEqual([]);
    // Linked on Tension, with climbs on both boards: only Tension names it.
    expect(await avatars([NAME('cross-board')], ctxFor(STRANGER), 'kilter')).toEqual([]);
    expect(await avatars([NAME('cross-board')], ctxFor(STRANGER), 'tension')).toEqual([
      { setterUsername: NAME('cross-board'), userId: CROSS_BOARD_LINK, avatarUrl: photoOf(CROSS_BOARD_LINK) },
    ]);
  });

  it('leaves out unknown names and accounts with no photo, and falls back to the sign-in picture', async () => {
    expect(await avatars([NAME('unknown'), NAME('no-photo'), NAME('provider-photo')])).toEqual([
      {
        setterUsername: NAME('provider-photo'),
        userId: PROVIDER_PHOTO_AUTHOR,
        avatarUrl: photoOf(PROVIDER_PHOTO_AUTHOR),
      },
    ]);
  });

  it('matches names case-sensitively, as setterProfile does, and answers a repeated name once', async () => {
    const shouted = AUTHORED_NAMES[0].toUpperCase();
    expect(await avatars([shouted])).toEqual([]);
    expect(
      await setterFollowQueries.setterProfile(null, { input: { username: shouted } }, ctxFor(STRANGER)),
    ).toBeNull();

    expect(await avatars([AUTHORED_NAMES[0], AUTHORED_NAMES[0]])).toEqual([
      { setterUsername: AUTHORED_NAMES[0], userId: AUTHOR, avatarUrl: photoOf(AUTHOR) },
    ]);
  });

  it('gives every name the photo setterProfile shows for it', async () => {
    const names = [
      AUTHORED_NAMES[0],
      NAME('private-author'),
      NAME('no-photo'),
      NAME('provider-photo'),
      NAME('hidden'),
      NAME('public-link'),
      NAME('private-link'),
      NAME('other-board'),
    ];
    for (const ctx of [ctxFor(STRANGER), ctxFor(FOLLOWER), anonymous]) {
      const byName = new Map((await avatars(names, ctx)).map((entry) => [entry.setterUsername, entry.avatarUrl]));
      for (const username of names) {
        const profile = await setterFollowQueries.setterProfile(null, { input: { username } }, ctx);
        expect(byName.get(username) ?? null).toBe(profile?.linkedUserAvatarUrl ?? null);
      }
    }
  });

  it('takes at most 24 names, and rejects a longer list rather than cutting it', async () => {
    const twentyFour = [...AUTHORED_NAMES, ...Array.from({ length: 14 }, (_, index) => NAME(`filler-${index}`))];
    await expect(avatars(twentyFour)).resolves.toHaveLength(AUTHORED_NAMES.length);
    await expect(avatars([...twentyFour, NAME('one-too-many')])).rejects.toThrow('At most 24 usernames');
  });

  it('rejects a board it does not know', async () => {
    await expect(avatars([AUTHORED_NAMES[0]], ctxFor(STRANGER), 'not-a-board')).rejects.toThrow('Board name must be');
  });
});
