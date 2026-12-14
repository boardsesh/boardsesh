import { requestPrivacyFollow, removePrivacyFollow } from '../privacy';
import { countOwnDraftClimbs, fetchUserClimbs } from '../shared/user-climbs';
import { userActivityVisibilityCondition } from '../../../services/privacy';
import { eq, and, count, desc, sql, ilike, inArray, exists, isNotNull } from 'drizzle-orm';
import { isSizeScopedBoard } from '@boardsesh/board-config';
import { type ConnectionContext, type Climb, type BoardName, SUPPORTED_BOARDS } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import { getClimbStars, getGradeLabel, toConfidenceTier } from '@boardsesh/db/queries';
import { requireAuthenticated, applyRateLimit, validateInput } from '../shared/helpers';
import {
  FollowSetterInputSchema,
  SetterProfileInputSchema,
  SetterAvatarsInputSchema,
  SetterClimbsInputSchema,
  SetterClimbsFullInputSchema,
  SearchUsersInputSchema,
  UserClimbsInputSchema,
} from '../../../validation/schemas';
import { publishSocialEvent } from '../../../events/index';
import { UNIFIED_TABLES, isValidBoardName } from '../../../db/queries/util/table-select';
import { logger } from '../../../utils/logger';

/** Default angle fallback when no angle specified or no stats exist. 40 is the most common training angle. */
const DEFAULT_ANGLE = 40;

/**
 * A setter's *publicly visible* climbs.
 *
 * Every setter query below reads `board_climbs` filtered on `setter_username`
 * alone, which handed anyone who asked the setter's drafts and unlisted climbs
 * — `setterProfile.climbCount` counted them, and `setterClimbs` /
 * `setterClimbsFull` listed them. None of these resolvers is authenticated
 * against the setter, so there is no "it's your own draft" case to preserve:
 * the caller is always someone else looking at someone else's work.
 *
 * A published, listed climb is public whoever set it, so a private account's
 * climbs list here like anyone's. Who set it is public with it where the climb
 * names the account (`board_climbs.user_id`), so `setterProfile` names a
 * private account behind a setter name it set climbs under. A Kilter or
 * Tension login linked to a private account (`user_board_mappings`) is not on
 * any climb, and stays private to viewers who may not see its activity.
 */
function visibleSetterClimbConditions(username: string, viewerUserId: string | null | undefined) {
  return [eq(dbSchema.boardClimbs.setterUsername, username), ...publishedClimbConditions(viewerUserId)];
}

/** `visibleSetterClimbConditions` without the name: published, listed, and not on a spray wall the viewer can't read. */
function publishedClimbConditions(viewerUserId: string | null | undefined) {
  return [
    eq(dbSchema.boardClimbs.isListed, true),
    eq(dbSchema.boardClimbs.isDraft, false),
    // `visibleSetterClimbConditions` says `is_listed` IS the visibility rule, and spray is
    // the board that breaks that: a spray climb is stored listed, so without this a
    // caller could name a setter, filter `boardType: "spray"`, and read the climbs
    // they set on their own private home wall. A no-op on every other board type.
    sprayClimbVisibilityCondition(
      { boardType: dbSchema.boardClimbs.boardType, layoutId: dbSchema.boardClimbs.layoutId },
      viewerUserId,
    ),
  ];
}

/**
 * The subset of a setter's visible climbs that public LISTS and COUNTS may show.
 * Community moderation (`is_hidden`) removes a climb from browse surfaces but
 * not from the setter's existence: `visibleSetterClimbConditions` decides
 * whether the profile resolves, this decides what it lists. A setter whose
 * every climb has been hidden keeps their profile (with a zero count) so the
 * hide can be seen and appealed instead of the person 404ing off the site.
 */
function listableSetterClimbConditions(username: string, viewerUserId: string | null | undefined) {
  return [...visibleSetterClimbConditions(username, viewerUserId), eq(dbSchema.boardClimbs.isHidden, false)];
}

/** The account a setter name points to, with the fields that name it. */
type SetterAccount = {
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
  userName: string | null;
  userImage: string | null;
};

/** The photo a setter account shows: its Boardsesh avatar, else its sign-in provider's picture. */
function setterAccountAvatarUrl(account: SetterAccount | null | undefined): string | null {
  return account?.avatarUrl || account?.userImage || null;
}

/**
 * The Boardsesh account each setter name points to for this viewer, keyed by
 * the name exactly as stored (`setter_username` and `board_username` match
 * case-sensitively). A name with no such account is absent from the map.
 *
 * The one place the rule lives: `setterProfile` and the follow mutations
 * (through `getSetterAccount`) and `setterAvatars` all read it. At most two
 * queries, however many names: one for the accounts that set the names'
 * climbs, and one for the linked logins of the names that one left unresolved.
 *
 * `boardTypes` are the boards to look on. A linked login only counts on a board
 * type the name has visible climbs on, checked here per name, so a caller may
 * pass a board without first proving every name has climbs there.
 */
async function getSetterAccounts(
  boardTypes: readonly string[],
  usernames: readonly string[],
  viewerUserId: string | null | undefined,
): Promise<Map<string, SetterAccount>> {
  const names = [...new Set(usernames)];
  const accounts = new Map<string, SetterAccount>();
  if (names.length === 0 || boardTypes.length === 0) {
    return accounts;
  }

  // The Boardsesh account behind each name. First the account that set the
  // name's listable climbs: who set a published, listed climb is public with
  // it, a private account included, and a MoonBoard or other Boardsesh climb
  // has no linked login to find it by. A climb the community hid names no
  // one, as on every browse surface and the web hero. Most climbs first, then
  // the id, so two accounts sharing a name resolve the same way every time.
  const identityColumns = {
    displayName: dbSchema.userProfiles.displayName,
    avatarUrl: dbSchema.userProfiles.avatarUrl,
    userName: dbSchema.users.name,
    userImage: dbSchema.users.image,
  };
  const authors = await db
    .selectDistinctOn([dbSchema.boardClimbs.setterUsername], {
      setterUsername: dbSchema.boardClimbs.setterUsername,
      userId: dbSchema.users.id,
      ...identityColumns,
    })
    .from(dbSchema.boardClimbs)
    .innerJoin(dbSchema.users, eq(dbSchema.boardClimbs.userId, dbSchema.users.id))
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
    .where(
      and(
        inArray(dbSchema.boardClimbs.setterUsername, names),
        inArray(dbSchema.boardClimbs.boardType, [...boardTypes]),
        ...publishedClimbConditions(viewerUserId),
        eq(dbSchema.boardClimbs.isHidden, false),
        // Implied by the join. Spelled out so the planner may use the partial
        // `board_climbs_user_id_idx` rather than read every synced climb.
        isNotNull(dbSchema.boardClimbs.userId),
      ),
    )
    .groupBy(
      dbSchema.boardClimbs.setterUsername,
      dbSchema.users.id,
      dbSchema.userProfiles.displayName,
      dbSchema.userProfiles.avatarUrl,
      dbSchema.users.name,
      dbSchema.users.image,
    )
    .orderBy(dbSchema.boardClimbs.setterUsername, desc(count()), dbSchema.users.id);
  for (const { setterUsername, ...account } of authors) {
    if (setterUsername !== null) {
      accounts.set(setterUsername, account);
    }
  }

  // Otherwise a Kilter or Tension login linked under the name, on a board
  // type the name has visible climbs on. That login is on no climb, so a
  // private account's stays with the viewers who may see its activity.
  // Ordered as the web setter hero orders it.
  const unresolved = names.filter((name) => !accounts.has(name));
  if (unresolved.length === 0) {
    return accounts;
  }
  const linkedLogins = await db
    .selectDistinctOn([dbSchema.userBoardMappings.boardUsername], {
      setterUsername: dbSchema.userBoardMappings.boardUsername,
      userId: dbSchema.userBoardMappings.userId,
      ...identityColumns,
    })
    .from(dbSchema.userBoardMappings)
    .innerJoin(dbSchema.users, eq(dbSchema.userBoardMappings.userId, dbSchema.users.id))
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.userBoardMappings.userId, dbSchema.userProfiles.userId))
    .where(
      and(
        inArray(dbSchema.userBoardMappings.boardUsername, unresolved),
        inArray(dbSchema.userBoardMappings.boardType, [...boardTypes]),
        exists(
          db
            .select({ uuid: dbSchema.boardClimbs.uuid })
            .from(dbSchema.boardClimbs)
            .where(
              and(
                eq(dbSchema.boardClimbs.setterUsername, dbSchema.userBoardMappings.boardUsername),
                eq(dbSchema.boardClimbs.boardType, dbSchema.userBoardMappings.boardType),
                ...publishedClimbConditions(viewerUserId),
              ),
            ),
        ),
        userActivityVisibilityCondition(dbSchema.userBoardMappings.userId, viewerUserId),
      ),
    )
    .orderBy(
      dbSchema.userBoardMappings.boardUsername,
      sql`${dbSchema.userProfiles.userId} IS NULL`,
      dbSchema.userBoardMappings.userId,
    );
  for (const { setterUsername, ...account } of linkedLogins) {
    if (setterUsername !== null) {
      accounts.set(setterUsername, account);
    }
  }

  return accounts;
}

/**
 * The Boardsesh account a setter name points to for this viewer, or null.
 * `boardTypes` are the boards the name has visible climbs on.
 */
async function getSetterAccount(username: string, viewerUserId: string | null | undefined, boardTypes: string[]) {
  const accounts = await getSetterAccounts(boardTypes, [username], viewerUserId);
  return accounts.get(username) ?? null;
}

/**
 * Whether a stranger gets a setter profile at all. The same predicate `setterProfile`
 * answers null on, as one bounded row, so the share card can ask on every request
 * without counting a prolific setter's whole catalogue each time.
 */
export async function setterHasVisibleClimbs(username: string): Promise<boolean> {
  const [climb] = await db
    .select({ uuid: dbSchema.boardClimbs.uuid })
    .from(dbSchema.boardClimbs)
    .where(and(...visibleSetterClimbConditions(username, null)))
    .limit(1);
  return !!climb;
}

/** Whether this climb is still one a stranger may be shown as this setter's. */
export async function isSetterClimbListable(username: string, boardType: string, climbUuid: string): Promise<boolean> {
  const [climb] = await db
    .select({ uuid: dbSchema.boardClimbs.uuid })
    .from(dbSchema.boardClimbs)
    .where(
      and(
        ...listableSetterClimbConditions(username, null),
        eq(dbSchema.boardClimbs.boardType, boardType),
        eq(dbSchema.boardClimbs.uuid, climbUuid),
      ),
    )
    .limit(1);
  return !!climb;
}

/**
 * Sends across a setter's listable climbs. Stats are per angle, and the same
 * climber is on the rows for every angle they have sent, so the per-climb figure
 * is the most-ascended angle rather than the sum: that matches the count on the
 * climb's own row and cannot double-count someone who sent it at two angles.
 * Lazy, because only the share card reads it.
 */
export const setterProfileFieldResolvers = {
  totalAscents: async (parent: { username: string }, _: unknown, ctx: ConnectionContext): Promise<number> => {
    const perClimb = db
      .select({ best: sql<number>`MAX(${dbSchema.boardClimbStats.ascensionistCount})`.as('best') })
      .from(dbSchema.boardClimbs)
      .innerJoin(
        dbSchema.boardClimbStats,
        and(
          eq(dbSchema.boardClimbStats.boardType, dbSchema.boardClimbs.boardType),
          eq(dbSchema.boardClimbStats.climbUuid, dbSchema.boardClimbs.uuid),
        ),
      )
      .where(and(...listableSetterClimbConditions(parent.username, ctx.userId)))
      .groupBy(dbSchema.boardClimbs.boardType, dbSchema.boardClimbs.uuid)
      .as('per_climb');
    const [row] = await db.select({ total: sql<string>`COALESCE(SUM(${perClimb.best}), 0)::bigint` }).from(perClimb);
    return Number(row?.total ?? 0);
  },
};

export const setterFollowQueries = {
  /**
   * Get a setter profile by username
   */
  setterProfile: async (_: unknown, { input }: { input: { username: string } }, ctx: ConnectionContext) => {
    const validatedInput = validateInput(SetterProfileInputSchema, input, 'input');
    const username = validatedInput.username;

    // Get distinct board types and climb count
    const boardTypeResults = await db
      .select({
        boardType: dbSchema.boardClimbs.boardType,
        // Only the COUNT drops community-hidden climbs (FILTER), so the number a
        // visitor reads matches the list they can browse — zero, if that is what
        // is left — while the row set still decides that the setter exists.
        climbCount: sql<number>`count(*) FILTER (WHERE ${dbSchema.boardClimbs.isHidden} = false)::int`,
      })
      .from(dbSchema.boardClimbs)
      .where(and(...visibleSetterClimbConditions(username, ctx.userId)))
      .groupBy(dbSchema.boardClimbs.boardType);

    if (boardTypeResults.length === 0) {
      return null;
    }

    const boardTypes = boardTypeResults.map((r) => r.boardType);
    const totalClimbCount = boardTypeResults.reduce((sum, r) => sum + Number(r.climbCount), 0);

    // Count followers
    const [followerResult] = await db
      .select({ count: count() })
      .from(dbSchema.setterFollows)
      .where(eq(dbSchema.setterFollows.setterUsername, username));

    const followerCount = Number(followerResult?.count ?? 0);

    // Check isFollowedByMe
    let isFollowedByMe = false;
    if (ctx.isAuthenticated && ctx.userId) {
      const [followCheck] = await db
        .select({ count: count() })
        .from(dbSchema.setterFollows)
        .where(
          and(eq(dbSchema.setterFollows.followerId, ctx.userId), eq(dbSchema.setterFollows.setterUsername, username)),
        );
      isFollowedByMe = Number(followCheck?.count ?? 0) > 0;
    }

    const linkedUser = await getSetterAccount(username, ctx.isAuthenticated ? ctx.userId : null, boardTypes);

    return {
      username,
      climbCount: totalClimbCount,
      boardTypes,
      followerCount,
      isFollowedByMe,
      linkedUserId: linkedUser?.userId ?? null,
      linkedUserDisplayName: linkedUser?.displayName || linkedUser?.userName || null,
      linkedUserAvatarUrl: setterAccountAvatarUrl(linkedUser),
    };
  },

  /**
   * Photos for a page of setter names on one board: the Discover setter row.
   * A separate, network-only query because `setterStats` answers from the
   * device once a board is downloaded, so a photo on `SetterStat` would be
   * missing for exactly those climbers.
   *
   * Each name resolves to its account by `getSetterAccounts`, the rule
   * `setterProfile` names it by, on this board only. A name gets an entry only
   * when that account has a photo; every other name is left out, so the client
   * reads "no entry" as "draw the monogram". `userId` is on every entry, which
   * also lets the screenshot recorder recognise the photo as a person's.
   */
  setterAvatars: async (
    _: unknown,
    args: { boardType: string; usernames: string[] },
    ctx: ConnectionContext,
  ): Promise<Array<{ setterUsername: string; userId: string; avatarUrl: string }>> => {
    // A public read, budgeted like the other per-screen public queries.
    await applyRateLimit(ctx, 60, 'setterAvatars');
    const { boardType, usernames } = validateInput(SetterAvatarsInputSchema, args, 'setterAvatars');

    const accounts = await getSetterAccounts([boardType], usernames, ctx.isAuthenticated ? ctx.userId : null);
    return [...new Set(usernames)].flatMap((setterUsername) => {
      const account = accounts.get(setterUsername);
      const avatarUrl = setterAccountAvatarUrl(account);
      return account && avatarUrl ? [{ setterUsername, userId: account.userId, avatarUrl }] : [];
    });
  },

  /**
   * Get climbs created by a setter
   */
  setterClimbs: async (
    _: unknown,
    {
      input,
    }: {
      input: {
        username: string;
        boardType?: string;
        layoutId?: number;
        sortBy?: string;
        limit?: number;
        offset?: number;
      };
    },
    ctx: ConnectionContext,
  ) => {
    const validatedInput = validateInput(SetterClimbsInputSchema, input, 'input');
    const { username, boardType, layoutId, sortBy, limit, offset } = validatedInput;

    // Build conditions. Spread rather than mutating what the helper returned:
    // it hands back a fresh array today, so pushing into it works, but the
    // pattern only survives while that stays true — and `setterClimbsFull`
    // below already spreads.
    const conditions = [...listableSetterClimbConditions(username, ctx.userId)];
    if (boardType) {
      conditions.push(eq(dbSchema.boardClimbs.boardType, boardType));
    }
    if (layoutId != null) {
      conditions.push(eq(dbSchema.boardClimbs.layoutId, layoutId));
    }

    // Get total count
    const [countResult] = await db
      .select({ count: count() })
      .from(dbSchema.boardClimbs)
      .where(and(...conditions));

    const totalCount = Number(countResult?.count ?? 0);

    // Get climbs with stats at the most popular angle (most ascensionists)
    const climbs = await db
      .select({
        uuid: dbSchema.boardClimbs.uuid,
        name: dbSchema.boardClimbs.name,
        boardType: dbSchema.boardClimbs.boardType,
        layoutId: dbSchema.boardClimbs.layoutId,
        createdAt: dbSchema.boardClimbs.createdAt,
        statsAngle: dbSchema.boardClimbStats.angle,
        qualityAverage: dbSchema.boardClimbStats.qualityAverage,
        ascensionistCount: dbSchema.boardClimbStats.ascensionistCount,
        difficultyId: sql<number | null>`ROUND(${dbSchema.boardClimbStats.displayDifficulty}::numeric, 0)`,
      })
      .from(dbSchema.boardClimbs)
      .leftJoin(
        dbSchema.boardClimbStats,
        and(
          eq(dbSchema.boardClimbStats.boardType, dbSchema.boardClimbs.boardType),
          eq(dbSchema.boardClimbStats.climbUuid, dbSchema.boardClimbs.uuid),
          eq(
            dbSchema.boardClimbStats.angle,
            sql`(
            SELECT s.angle FROM board_climb_stats s
            WHERE s.board_type = ${dbSchema.boardClimbs.boardType}
              AND s.climb_uuid = ${dbSchema.boardClimbs.uuid}
            ORDER BY s.ascensionist_count DESC NULLS LAST
            LIMIT 1
          )`,
          ),
        ),
      )
      .where(and(...conditions))
      .orderBy(
        sortBy === 'popular'
          ? sql`COALESCE(${dbSchema.boardClimbStats.ascensionistCount}, 0) DESC`
          : sql`${dbSchema.boardClimbs.createdAt} DESC NULLS LAST`,
      )
      .limit(limit)
      .offset(offset);

    return {
      climbs: climbs.map((c) => ({
        uuid: c.uuid,
        name: c.name,
        boardType: c.boardType,
        layoutId: c.layoutId,
        angle: c.statsAngle ?? null,
        difficultyName: getGradeLabel(c.difficultyId, c.boardType),
        qualityAverage: c.qualityAverage ?? null,
        ascensionistCount: c.ascensionistCount ?? null,
        createdAt: c.createdAt ?? null,
      })),
      totalCount,
      hasMore: offset + climbs.length < totalCount,
    };
  },

  /**
   * Get climbs created by a setter with full Climb data (for thumbnails).
   * Supports multi-board mode when boardType is omitted.
   */
  setterClimbsFull: async (
    _: unknown,
    {
      input,
    }: {
      input: {
        username: string;
        boardType?: string;
        layoutId?: number;
        sizeId?: number;
        setIds?: string;
        angle?: number;
        sortBy?: string;
        limit?: number;
        offset?: number;
      };
    },
    ctx: ConnectionContext,
  ): Promise<{ climbs: Climb[]; totalCount: number; hasMore: boolean }> => {
    const validatedInput = validateInput(SetterClimbsFullInputSchema, input, 'input');
    const { username, boardType, sortBy, limit, offset } = validatedInput;

    if (boardType) {
      // === Specific board mode ===
      const boardName = boardType;
      if (!isValidBoardName(boardName)) {
        throw new Error(`Invalid board name: ${String(boardName)}. Must be one of: ${SUPPORTED_BOARDS.join(', ')}`);
      }

      const angle = validatedInput.angle ?? DEFAULT_ANGLE;
      const { layoutId, sizeId } = validatedInput;
      const tables = UNIFIED_TABLES;

      // Build WHERE conditions for board filter
      // `UNIFIED_TABLES.climbs` IS `dbSchema.boardClimbs`, so the shared
      // visibility helper applies here verbatim. Spelling the two predicates out
      // again is how the next one gets added to three call sites and missed on
      // the fourth.
      const filterConditions: ReturnType<typeof eq>[] = [
        ...listableSetterClimbConditions(username, ctx.userId),
        eq(tables.climbs.boardType, boardName),
      ];

      // Filter by layout if provided
      if (layoutId != null) {
        filterConditions.push(eq(tables.climbs.layoutId, layoutId));
      }

      // Filter by compatible size if sizeId is provided. MoonBoard climbs never
      // have compatible_size_ids populated (single fixed size), so a size filter
      // would drop every row: `1 = ANY(NULL)` is NULL.
      if (sizeId != null && isSizeScopedBoard(boardName)) {
        filterConditions.push(sql`${sizeId} = ANY(${tables.climbs.compatibleSizeIds})`);
      }

      // Get total count
      const [countResult] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(tables.climbs)
        .where(and(...filterConditions));

      const totalCount = Number(countResult?.count ?? 0);

      // Get climbs with stats at specified angle
      const results = await db
        .select({
          uuid: tables.climbs.uuid,
          layoutId: tables.climbs.layoutId,
          setter_username: tables.climbs.setterUsername,
          name: tables.climbs.name,
          description: tables.climbs.description,
          frames: tables.climbs.frames,
          frames_count: tables.climbs.framesCount,
          frames_pace: tables.climbs.framesPace,
          controller_route_uuid: tables.climbs.controllerRouteUuid,
          // The sizes this climb fits on; the client's size-compatibility check
          // needs it to tell Woods' two sizes apart (their hold ids overlap as
          // different holds).
          compatible_size_ids: tables.climbs.compatibleSizeIds,
          required_set_ids: tables.climbs.requiredSetIds,
          // How many of the climb's holds have come off the wall — see get-climb.ts.
          missing_hold_count: tables.climbs.missingHoldCount,
          revision_number: tables.climbs.revisionNumber,
          holds_revision_number: tables.climbs.holdsRevisionNumber,
          // Structured climb rules — see the note in hydrate-climbs.ts (#5214).
          characteristics: tables.climbs.characteristics,
          // The angle the stats row was joined at. Pinned to `angle` here, so it
          // only ever repeats that value or comes back NULL when the climb has no
          // stats at it — but the play drawer reads it on every Climb, so the
          // specific-board mode has to state it rather than leave it undefined.
          statsAngle: tables.climbStats.angle,
          ascensionist_count: tables.climbStats.ascensionistCount,
          difficulty_id: sql<number | null>`ROUND(${tables.climbStats.displayDifficulty}::numeric, 0)`,
          quality_average: sql<number>`ROUND(${tables.climbStats.qualityAverage}::numeric, 2)`,
          difficulty_error: sql<number>`ROUND(${tables.climbStats.difficultyAverage}::numeric - ${tables.climbStats.displayDifficulty}::numeric, 2)`,
          benchmark_difficulty: tables.climbStats.benchmarkDifficulty,
          boardsesh_difficulty: sql<
            number | null
          >`COALESCE(${dbSchema.boardClimbGrades.universalGrade}, ${dbSchema.boardClimbGrades.localGrade})`,
          boardsesh_confidence: dbSchema.boardClimbGrades.confidence,
        })
        .from(tables.climbs)
        .leftJoin(
          tables.climbStats,
          and(
            eq(tables.climbStats.climbUuid, tables.climbs.uuid),
            eq(tables.climbStats.boardType, boardName),
            eq(tables.climbStats.angle, angle),
          ),
        )
        // Boardsesh grade at the same fixed angle as the stats join.
        .leftJoin(
          dbSchema.boardClimbGrades,
          and(
            eq(dbSchema.boardClimbGrades.climbUuid, tables.climbs.uuid),
            eq(dbSchema.boardClimbGrades.boardType, boardName),
            eq(dbSchema.boardClimbGrades.angle, angle),
          ),
        )
        .where(and(...filterConditions))
        .orderBy(
          sortBy === 'popular'
            ? sql`COALESCE(${tables.climbStats.ascensionistCount}, 0) DESC`
            : sql`${tables.climbs.createdAt} DESC NULLS LAST`,
        )
        .limit(limit + 1)
        .offset(offset);

      const hasMore = results.length > limit;
      const trimmedResults = hasMore ? results.slice(0, limit) : results;

      const climbs: Climb[] = trimmedResults.map((result) => ({
        uuid: result.uuid,
        layoutId: result.layoutId,
        setter_username: result.setter_username || '',
        name: result.name || '',
        description: result.description || '',
        frames: result.frames || '',
        framesCount: result.frames_count ?? null,
        framesPace: result.frames_pace ?? null,
        controllerRouteUuid: result.controller_route_uuid ?? null,
        compatibleSizeIds: result.compatible_size_ids ?? null,
        requiredSetIds: result.required_set_ids ?? null,
        missingHoldCount: result.missing_hold_count ?? null,
        revisionNumber: result.revision_number ?? null,
        holdsRevisionNumber: result.holds_revision_number ?? null,
        characteristics: result.characteristics ?? null,
        angle,
        statsAngle: result.statsAngle ?? null,
        ascensionist_count: Number(result.ascensionist_count || 0),
        difficulty: getGradeLabel(result.difficulty_id, boardName),
        quality_average: result.quality_average?.toString() || '0',
        stars: getClimbStars(result.quality_average),
        difficulty_error: result.difficulty_error?.toString() || '0',
        benchmark_difficulty:
          result.benchmark_difficulty && result.benchmark_difficulty > 0
            ? result.benchmark_difficulty.toString()
            : null,
        boardType: boardName,
        boardseshDifficulty: result.boardsesh_difficulty == null ? null : Number(result.boardsesh_difficulty),
        boardseshConfidence: toConfidenceTier(result.boardsesh_confidence),
      }));

      return { climbs, totalCount, hasMore };
    } else {
      // === All boards mode ===
      // Get distinct board types for this setter
      const boardTypeResults = await db
        .select({
          boardType: dbSchema.boardClimbs.boardType,
        })
        .from(dbSchema.boardClimbs)
        .where(and(...listableSetterClimbConditions(username, ctx.userId)))
        .groupBy(dbSchema.boardClimbs.boardType);

      const setterBoardTypes = boardTypeResults
        .map((row) => row.boardType)
        .filter((boardType): boardType is string => boardType !== null && isValidBoardName(boardType));

      if (setterBoardTypes.length === 0) {
        return { climbs: [], totalCount: 0, hasMore: false };
      }

      // Get total count across all boards
      const [countResult] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(dbSchema.boardClimbs)
        .where(and(...listableSetterClimbConditions(username, ctx.userId)));

      const totalCount = Number(countResult?.count ?? 0);

      // Query climbs across all board types using most popular angle
      const tables = UNIFIED_TABLES;
      const results = await db
        .select({
          uuid: tables.climbs.uuid,
          layoutId: tables.climbs.layoutId,
          boardType: tables.climbs.boardType,
          setter_username: tables.climbs.setterUsername,
          name: tables.climbs.name,
          description: tables.climbs.description,
          frames: tables.climbs.frames,
          frames_count: tables.climbs.framesCount,
          frames_pace: tables.climbs.framesPace,
          controller_route_uuid: tables.climbs.controllerRouteUuid,
          compatible_size_ids: tables.climbs.compatibleSizeIds,
          required_set_ids: tables.climbs.requiredSetIds,
          // How many of the climb's holds have come off the wall — see get-climb.ts.
          missing_hold_count: tables.climbs.missingHoldCount,
          revision_number: tables.climbs.revisionNumber,
          holds_revision_number: tables.climbs.holdsRevisionNumber,
          // Structured climb rules — see the note in hydrate-climbs.ts (#5214).
          characteristics: tables.climbs.characteristics,
          statsAngle: tables.climbStats.angle,
          ascensionist_count: tables.climbStats.ascensionistCount,
          difficulty_id: sql<number | null>`ROUND(${tables.climbStats.displayDifficulty}::numeric, 0)`,
          quality_average: sql<number>`ROUND(${tables.climbStats.qualityAverage}::numeric, 2)`,
          difficulty_error: sql<number>`ROUND(${tables.climbStats.difficultyAverage}::numeric - ${tables.climbStats.displayDifficulty}::numeric, 2)`,
          benchmark_difficulty: tables.climbStats.benchmarkDifficulty,
          boardsesh_difficulty: sql<
            number | null
          >`COALESCE(${dbSchema.boardClimbGrades.universalGrade}, ${dbSchema.boardClimbGrades.localGrade})`,
          boardsesh_confidence: dbSchema.boardClimbGrades.confidence,
        })
        .from(tables.climbs)
        .leftJoin(
          tables.climbStats,
          and(
            eq(tables.climbStats.boardType, tables.climbs.boardType),
            eq(tables.climbStats.climbUuid, tables.climbs.uuid),
            eq(
              tables.climbStats.angle,
              sql`(
              SELECT s.angle FROM board_climb_stats s
              WHERE s.board_type = ${tables.climbs.boardType}
                AND s.climb_uuid = ${tables.climbs.uuid}
              ORDER BY s.ascensionist_count DESC NULLS LAST
              LIMIT 1
            )`,
            ),
          ),
        )
        // Grade at the same most-ascended angle the stats row resolved to
        // (climbStats.angle), so grade and shown difficulty agree.
        .leftJoin(
          dbSchema.boardClimbGrades,
          and(
            eq(dbSchema.boardClimbGrades.boardType, tables.climbs.boardType),
            eq(dbSchema.boardClimbGrades.climbUuid, tables.climbs.uuid),
            eq(dbSchema.boardClimbGrades.angle, tables.climbStats.angle),
          ),
        )
        .where(and(...listableSetterClimbConditions(username, ctx.userId)))
        .orderBy(
          sortBy === 'popular'
            ? sql`COALESCE(${tables.climbStats.ascensionistCount}, 0) DESC`
            : sql`${tables.climbs.createdAt} DESC NULLS LAST`,
        )
        .limit(limit + 1)
        .offset(offset);

      const hasMore = results.length > limit;
      const trimmedResults = hasMore ? results.slice(0, limit) : results;

      const climbs: Climb[] = trimmedResults.map((result) => {
        const boardName = (result.boardType || 'kilter') as BoardName;
        return {
          uuid: result.uuid,
          layoutId: result.layoutId,
          setter_username: result.setter_username || '',
          name: result.name || '',
          description: result.description || '',
          frames: result.frames || '',
          framesCount: result.frames_count ?? null,
          framesPace: result.frames_pace ?? null,
          controllerRouteUuid: result.controller_route_uuid ?? null,
          compatibleSizeIds: result.compatible_size_ids ?? null,
          requiredSetIds: result.required_set_ids ?? null,
          missingHoldCount: result.missing_hold_count ?? null,
          revisionNumber: result.revision_number ?? null,
          holdsRevisionNumber: result.holds_revision_number ?? null,
          characteristics: result.characteristics ?? null,
          angle: result.statsAngle ?? DEFAULT_ANGLE,
          statsAngle: result.statsAngle ?? null,
          ascensionist_count: Number(result.ascensionist_count || 0),
          difficulty: getGradeLabel(result.difficulty_id, boardName),
          quality_average: result.quality_average?.toString() || '0',
          stars: getClimbStars(result.quality_average),
          difficulty_error: result.difficulty_error?.toString() || '0',
          benchmark_difficulty:
            result.benchmark_difficulty && result.benchmark_difficulty > 0
              ? result.benchmark_difficulty.toString()
              : null,
          boardType: boardName,
          boardseshDifficulty: result.boardsesh_difficulty == null ? null : Number(result.boardsesh_difficulty),
          boardseshConfidence: toConfidenceTier(result.boardsesh_confidence),
        };
      });

      return { climbs, totalCount, hasMore };
    }
  },

  /**
   * Get all non-draft climbs created by a user.
   * Includes both directly created climbs and Aurora-imported climbs linked via board credentials.
   * With `visibility: DRAFT`, the caller's own drafts instead; empty for anyone else.
   */
  userClimbs: async (
    _: unknown,
    {
      input,
    }: {
      input: {
        userId: string;
        sortBy?: string;
        limit?: number;
        offset?: number;
        visibility?: 'PUBLISHED' | 'DRAFT' | null;
      };
    },
    ctx: ConnectionContext,
  ): Promise<{ climbs: Climb[]; totalCount: number; hasMore: boolean }> => {
    const validatedInput = validateInput(UserClimbsInputSchema, input, 'input');
    return fetchUserClimbs(validatedInput, ctx);
  },

  /**
   * The signed-in climber's drafts on every board. A single count, so the
   * Climbs menu's "My drafts (N)" row can ask on every visit without running
   * the library-card fan-out behind mySmartPlaylistCounts.
   */
  myDraftClimbCount: async (_: unknown, __: unknown, ctx: ConnectionContext): Promise<number> => {
    requireAuthenticated(ctx);
    return countOwnDraftClimbs(ctx.userId!);
  },

  /**
   * Unified search for users and setters
   */
  searchUsersAndSetters: async (
    _: unknown,
    { input }: { input: { query: string; boardType?: string; limit?: number; offset?: number } },
    ctx: ConnectionContext,
  ) => {
    await applyRateLimit(ctx, 20, 'searchUsersAndSetters');

    const validatedInput = validateInput(SearchUsersInputSchema, input, 'input');
    const query = validatedInput.query;
    const limit = validatedInput.limit ?? 20;
    const offset = validatedInput.offset ?? 0;

    const escapedQuery = query.replace(/[%_\\]/g, '\\$&');
    const searchPattern = `%${escapedQuery}%`;
    const prefixPattern = `${escapedQuery}%`;

    // 1. Search Boardsesh users (same as existing searchUsers)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const thirtyDaysAgoIso = thirtyDaysAgo.toISOString();

    const userResults = await db
      .select({
        id: dbSchema.users.id,
        name: dbSchema.users.name,
        image: dbSchema.users.image,
        displayName: dbSchema.userProfiles.displayName,
        avatarUrl: dbSchema.userProfiles.avatarUrl,
        followerCount: sql<number>`(select count(*)::int from user_follows where following_id = ${dbSchema.users.id})`,
        followingCount: sql<number>`(select count(*)::int from user_follows where follower_id = ${dbSchema.users.id})`,
        recentAscentCount: sql<number>`(select count(*)::int from boardsesh_ticks where user_id = ${dbSchema.users.id} and created_at > ${thirtyDaysAgoIso})`,
        isFollowedByMe:
          ctx.isAuthenticated && ctx.userId
            ? sql<boolean>`exists(select 1 from user_follows where follower_id = ${ctx.userId} and following_id = ${dbSchema.users.id})`
            : sql<boolean>`false`,
      })
      .from(dbSchema.users)
      .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
      .where(
        sql`(${dbSchema.userProfiles.displayName} ILIKE ${searchPattern} OR ${dbSchema.users.name} ILIKE ${searchPattern})`,
      )
      .orderBy(
        sql`case when ${dbSchema.userProfiles.displayName} ilike ${prefixPattern} or ${dbSchema.users.name} ilike ${prefixPattern} then 0 else 1 end`,
        sql`(select count(*)::int from boardsesh_ticks where user_id = ${dbSchema.users.id} and created_at > ${thirtyDaysAgoIso}) DESC`,
      )
      .limit(limit + offset);

    // 2. Search setters from board_climbs
    const setterResults = await db
      .select({
        setterUsername: dbSchema.boardClimbs.setterUsername,
        boardTypes: sql<string[]>`array_agg(DISTINCT ${dbSchema.boardClimbs.boardType})`,
        climbCount: sql<number>`count(DISTINCT ${dbSchema.boardClimbs.uuid})::int`,
      })
      .from(dbSchema.boardClimbs)
      .where(
        and(
          ilike(dbSchema.boardClimbs.setterUsername, searchPattern),
          sql`${dbSchema.boardClimbs.setterUsername} IS NOT NULL`,
          // Same visibility rule the profile answers on. Without it search
          // offers a setter whose whole catalogue is drafts, with a climb count
          // that includes them, and the tap lands on a 404.
          eq(dbSchema.boardClimbs.isListed, true),
          eq(dbSchema.boardClimbs.isDraft, false),
        ),
      )
      .groupBy(dbSchema.boardClimbs.setterUsername)
      .orderBy(sql`count(DISTINCT ${dbSchema.boardClimbs.uuid}) DESC`)
      .limit(limit + offset);

    // 3. Get linked usernames to de-duplicate
    const linkedUsernames = new Set<string>();
    if (userResults.length > 0) {
      const userIds = userResults.map((r) => r.id);
      const mappings = await db
        .select({
          userId: dbSchema.userBoardMappings.userId,
          boardUsername: dbSchema.userBoardMappings.boardUsername,
        })
        .from(dbSchema.userBoardMappings)
        .where(inArray(dbSchema.userBoardMappings.userId, userIds));

      for (const m of mappings) {
        if (m.boardUsername) {
          linkedUsernames.add(m.boardUsername);
        }
      }
    }

    // 4. Check isFollowedByMe for setter results
    let setterFollowedSet = new Set<string>();
    if (ctx.isAuthenticated && ctx.userId && setterResults.length > 0) {
      const setterUsernames = setterResults.map((r) => r.setterUsername).filter((u): u is string => u !== null);
      if (setterUsernames.length > 0) {
        const followedSetters = await db
          .select({ setterUsername: dbSchema.setterFollows.setterUsername })
          .from(dbSchema.setterFollows)
          .where(
            and(
              eq(dbSchema.setterFollows.followerId, ctx.userId),
              inArray(dbSchema.setterFollows.setterUsername, setterUsernames),
            ),
          );
        setterFollowedSet = new Set(followedSetters.map((f) => f.setterUsername));
      }
    }

    // 5. Build unified results
    const results: Array<{
      user?: {
        id: string;
        displayName?: string;
        avatarUrl?: string;
        followerCount: number;
        followingCount: number;
        isFollowedByMe: boolean;
      };
      setter?: {
        username: string;
        climbCount: number;
        boardTypes: string[];
        isFollowedByMe: boolean;
      };
      recentAscentCount: number;
      matchReason?: string;
    }> = [];

    // Add user results
    for (const row of userResults) {
      results.push({
        user: {
          id: row.id,
          displayName: row.displayName || row.name || undefined,
          avatarUrl: row.avatarUrl || row.image || undefined,
          followerCount: Number(row.followerCount ?? 0),
          followingCount: Number(row.followingCount ?? 0),
          isFollowedByMe: Boolean(row.isFollowedByMe),
        },
        recentAscentCount: Number(row.recentAscentCount ?? 0),
        matchReason: 'name match',
      });
    }

    // Add setter results (de-duplicated)
    for (const row of setterResults) {
      if (!row.setterUsername || linkedUsernames.has(row.setterUsername)) {
        continue;
      }
      results.push({
        setter: {
          username: row.setterUsername,
          climbCount: Number(row.climbCount),
          boardTypes: row.boardTypes || [],
          isFollowedByMe: setterFollowedSet.has(row.setterUsername),
        },
        recentAscentCount: 0,
        matchReason: 'setter match',
      });
    }

    // Sort: users first (by ascent count), then setters (by climb count)
    results.sort((a, b) => {
      if (a.user && !b.user) {
        return -1;
      }
      if (!a.user && b.user) {
        return 1;
      }
      if (a.user && b.user) {
        return b.recentAscentCount - a.recentAscentCount;
      }
      if (a.setter && b.setter) {
        return b.setter.climbCount - a.setter.climbCount;
      }
      return 0;
    });

    const paginatedResults = results.slice(offset, offset + limit);

    return {
      results: paginatedResults,
      totalCount: results.length,
      hasMore: offset + paginatedResults.length < results.length,
    };
  },
};

export const setterFollowMutations = {
  /**
   * Follow a setter (idempotent)
   */
  followSetter: async (
    _: unknown,
    { input }: { input: { setterUsername: string } },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 30, 'followSetter');

    const validatedInput = validateInput(FollowSetterInputSchema, input, 'input');
    const myUserId = ctx.userId!;
    const setterUsername = validatedInput.setterUsername;

    // Verify the setter exists AND is visible — the same rule the profile 404s
    // on, so you cannot follow a setter whose page does not resolve. The board
    // types it returns also limit which linked logins can name an account.
    const boardTypes = (
      await db
        .selectDistinct({ boardType: dbSchema.boardClimbs.boardType })
        .from(dbSchema.boardClimbs)
        .where(and(...visibleSetterClimbConditions(setterUsername, myUserId)))
    ).map((row) => row.boardType);

    if (boardTypes.length === 0) {
      throw new Error('Setter not found');
    }

    // Insert setter follow
    const result = await db
      .insert(dbSchema.setterFollows)
      .values({
        followerId: myUserId,
        setterUsername,
      })
      .onConflictDoNothing()
      .returning();

    // Check if setter has a linked Boardsesh account
    if (result.length > 0) {
      const linkedUser = await getSetterAccount(setterUsername, myUserId, boardTypes);

      // A private linked account only gets a follow request (and its inbox
      // notification). The setter follow itself is made either way: a setter's
      // published climbs are public, so the result stays true.
      if (linkedUser !== null && linkedUser.userId !== myUserId) {
        await requestPrivacyFollow(myUserId, linkedUser.userId);
      }

      publishSocialEvent({
        type: 'follow.created',
        actorId: myUserId,
        entityType: 'user',
        entityId: setterUsername,
        timestamp: Date.now(),
        metadata: { followedSetterUsername: setterUsername },
      }).catch((err) => logger.error('[SetterFollows] Failed to publish social event:', err));
    }

    return true;
  },

  /**
   * Unfollow a setter
   */
  unfollowSetter: async (
    _: unknown,
    { input }: { input: { setterUsername: string } },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 30, 'unfollowSetter');

    const validatedInput = validateInput(FollowSetterInputSchema, input, 'input');
    const myUserId = ctx.userId!;
    const setterUsername = validatedInput.setterUsername;

    const boardTypes = (
      await db
        .selectDistinct({ boardType: dbSchema.boardClimbs.boardType })
        .from(dbSchema.boardClimbs)
        .where(and(...visibleSetterClimbConditions(setterUsername, myUserId)))
    ).map((row) => row.boardType);

    await db
      .delete(dbSchema.setterFollows)
      .where(
        and(eq(dbSchema.setterFollows.followerId, myUserId), eq(dbSchema.setterFollows.setterUsername, setterUsername)),
      );

    // No visible climbs, so no account to unfollow; the setter follow is already gone
    if (boardTypes.length === 0) {
      return true;
    }

    // Also remove user_follows if linked
    const linkedUser = await getSetterAccount(setterUsername, myUserId, boardTypes);

    if (linkedUser !== null) {
      await removePrivacyFollow(myUserId, linkedUser.userId);
    }

    return true;
  },
};
