/**
 * Reads the facts the contribution planners take (`@boardsesh/contribution-points`)
 * from Postgres, one narrow query at a time, inside the worker's page
 * transaction. Which facts each planner needs is decided in closures.ts; this
 * file only knows how to read them.
 *
 * Every time comes back as an instant: the facts table stores timestamptz, and
 * the naive `users.created_at` is read `AT TIME ZONE 'UTC'`, never by an
 * implicit cast that would use the session TimeZone.
 */
import { and, eq, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  boardBetaLinks,
  boardClimbs,
  boardseshTicks,
  contentPrivacy,
  contributionOverrides,
  contributionTickFacts,
  users,
} from '@boardsesh/db/schema';
import { betaLinkIdentity } from '@boardsesh/shared-schema';
import {
  climbAngleSourceId,
  climbSourceId,
  isContributionKind,
  type AccountFact,
  type BetaFact,
  type ClimbFact,
  type ContentAudience,
  type ContributionOverride,
  type TickFact,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';

export type ClimbRef = { boardType: string; climbUuid: string };
export type ClimbAngleRef = ClimbRef & { angle: number };

const facts = contributionTickFacts;
const tickPrivacy = alias(contentPrivacy, 'contribution_tick_privacy');
const betaPrivacy = alias(contentPrivacy, 'contribution_beta_privacy');
const betaTick = alias(boardseshTicks, 'contribution_beta_tick');
const betaTickPrivacy = alias(contentPrivacy, 'contribution_beta_tick_privacy');

function unique<Value>(values: Iterable<Value>): Value[] {
  return [...new Set(values)];
}

export function climbKeyOf(ref: ClimbRef): string {
  return climbSourceId(ref.boardType, ref.climbUuid);
}

export function climbAngleKeyOf(ref: ClimbAngleRef): string {
  return climbAngleSourceId(ref.boardType, ref.climbUuid, ref.angle);
}

/** A row with no privacy row, or one owned by someone else, reads as `public`. */
function ownedAudience(
  privacyOwnerId: string | null,
  audience: ContentAudience | null,
  ownerId: string | null,
): ContentAudience {
  if (ownerId === null) {
    // `contentVisibilityCondition`: an ownerless item with any privacy row is a deny tombstone.
    return audience === null ? 'public' : 'only_me';
  }
  return privacyOwnerId === ownerId && audience !== null ? audience : 'public';
}

export function createFactReader(transaction: FeedTransaction) {
  const climbCache = new Map<string, ClimbFact | null>();
  const accountCache = new Map<string, AccountFact | null>();
  let overrideCache: ContributionOverride[] | null = null;

  async function readTicks(where: SQL | undefined): Promise<TickFact[]> {
    const rows = await transaction
      .select({
        tickUuid: facts.tickUuid,
        userId: facts.userId,
        boardType: facts.boardType,
        climbUuid: facts.climbUuid,
        layoutId: facts.layoutId,
        boardId: facts.boardId,
        gymId: facts.gymId,
        angle: facts.angle,
        status: facts.status,
        quality: facts.quality,
        createdAt: facts.createdAt,
        climbedAt: facts.climbedAt,
        precision: facts.timePrecision,
        privacyOwnerId: tickPrivacy.ownerId,
        audience: tickPrivacy.audience,
      })
      .from(facts)
      .leftJoin(tickPrivacy, and(eq(tickPrivacy.entityType, 'tick'), eq(tickPrivacy.entityId, facts.tickUuid)))
      .where(where);
    return rows.map(({ privacyOwnerId, audience, precision, ...tick }) => ({
      ...tick,
      origin: 'native',
      precision: precision ?? null,
      audience: ownedAudience(privacyOwnerId, audience, tick.userId),
    }));
  }

  /** Facts on the climbs. Board type and uuid are matched separately for the index, then exactly. */
  async function ticksOnClimbs(refs: readonly ClimbRef[]): Promise<TickFact[]> {
    if (refs.length === 0) {
      return [];
    }
    const wanted = new Set(refs.map(climbKeyOf));
    const ticks = await readTicks(
      and(
        inArray(facts.boardType, unique(refs.map((ref) => ref.boardType))),
        inArray(facts.climbUuid, unique(refs.map((ref) => ref.climbUuid))),
      ),
    );
    return ticks.filter((tick) => wanted.has(climbKeyOf(tick)));
  }

  /** Rated facts (stars given) at the climb-angles: all the rating planner's scarcity count reads. */
  async function ratedTicksAtClimbAngles(refs: readonly ClimbAngleRef[]): Promise<TickFact[]> {
    if (refs.length === 0) {
      return [];
    }
    const wanted = new Set(refs.map(climbAngleKeyOf));
    const ticks = await readTicks(
      and(
        inArray(facts.boardType, unique(refs.map((ref) => ref.boardType))),
        inArray(facts.climbUuid, unique(refs.map((ref) => ref.climbUuid))),
        inArray(facts.angle, unique(refs.map((ref) => ref.angle))),
        isNotNull(facts.quality),
      ),
    );
    return ticks.filter((tick) => wanted.has(climbAngleKeyOf(tick)));
  }

  async function ticksOfUsers(userIds: readonly string[], ratedOnly = false): Promise<TickFact[]> {
    if (userIds.length === 0) {
      return [];
    }
    return readTicks(and(inArray(facts.userId, unique(userIds)), ratedOnly ? isNotNull(facts.quality) : undefined));
  }

  async function ticksByUuid(tickUuids: readonly string[]): Promise<TickFact[]> {
    return tickUuids.length === 0 ? [] : readTicks(inArray(facts.tickUuid, unique(tickUuids)));
  }

  /** `board_climbs` rows by key, read once per page. A missing climb is absent from the map. */
  async function climbs(refs: Iterable<ClimbRef>): Promise<Map<string, ClimbFact>> {
    const wanted = new Map<string, ClimbRef>();
    for (const ref of refs) {
      wanted.set(climbKeyOf(ref), ref);
    }
    const missing = [...wanted].filter(([key]) => !climbCache.has(key));
    if (missing.length > 0) {
      const rows = await transaction
        .select({
          boardType: boardClimbs.boardType,
          climbUuid: boardClimbs.uuid,
          setterId: boardClimbs.userId,
          isDraft: boardClimbs.isDraft,
          isListed: boardClimbs.isListed,
          isHidden: boardClimbs.isHidden,
        })
        .from(boardClimbs)
        .where(inArray(boardClimbs.uuid, unique(missing.map(([, ref]) => ref.climbUuid))));
      for (const [key] of missing) {
        climbCache.set(key, null);
      }
      for (const climb of rows) {
        if (wanted.has(climbKeyOf(climb))) {
          climbCache.set(climbKeyOf(climb), climb);
        }
      }
    }
    const found = new Map<string, ClimbFact>();
    for (const key of wanted.keys()) {
      const climb = climbCache.get(key);
      if (climb) {
        found.set(key, climb);
      }
    }
    return found;
  }

  /** Live accounts. A deleted account is simply absent, which fails every guard that needs it. */
  async function accounts(userIds: Iterable<string>): Promise<AccountFact[]> {
    const wanted = unique(userIds);
    const missing = wanted.filter((userId) => !accountCache.has(userId));
    if (missing.length > 0) {
      const rows = await transaction
        .select({
          userId: users.id,
          createdAt: sql<Date>`${users.createdAt} AT TIME ZONE 'UTC'`.mapWith(facts.createdAt),
        })
        .from(users)
        .where(inArray(users.id, missing));
      for (const userId of missing) {
        accountCache.set(userId, null);
      }
      for (const account of rows) {
        accountCache.set(account.userId, account);
      }
    }
    return wanted.flatMap((userId) => accountCache.get(userId) ?? []);
  }

  /** Every admin veto. The table holds a handful of rows, so one read per page is cheaper than a filter. */
  async function overrides(): Promise<ContributionOverride[]> {
    if (!overrideCache) {
      const rows = await transaction
        .select({
          userId: contributionOverrides.userId,
          kind: contributionOverrides.kind,
          sourceId: contributionOverrides.sourceId,
        })
        .from(contributionOverrides);
      overrideCache = rows.flatMap(({ userId, kind, sourceId }) =>
        isContributionKind(kind) ? [{ userId, kind, sourceId }] : [],
      );
    }
    return overrideCache;
  }

  /** Every beta row on the climbs, with the audience of the row and of its attached tick. */
  async function betasOnClimbs(refs: readonly ClimbRef[]): Promise<BetaFact[]> {
    if (refs.length === 0) {
      return [];
    }
    const wanted = new Set(refs.map(climbKeyOf));
    const rows = await transaction
      .select({
        boardType: boardBetaLinks.boardType,
        climbUuid: boardBetaLinks.climbUuid,
        link: boardBetaLinks.link,
        createdAt: boardBetaLinks.createdAt,
        createdByUserId: boardBetaLinks.createdByUserId,
        tickUuid: boardBetaLinks.tickUuid,
        thumbnail: boardBetaLinks.thumbnail,
        foreignUsername: boardBetaLinks.foreignUsername,
        privacyOwnerId: betaPrivacy.ownerId,
        audience: betaPrivacy.audience,
        tickUserId: betaTick.userId,
        tickPrivacyOwnerId: betaTickPrivacy.ownerId,
        tickAudience: betaTickPrivacy.audience,
      })
      .from(boardBetaLinks)
      .leftJoin(
        betaPrivacy,
        and(
          eq(betaPrivacy.entityType, 'beta'),
          eq(
            betaPrivacy.entityId,
            sql`${boardBetaLinks.boardType} || ':' || ${boardBetaLinks.climbUuid} || ':' || ${boardBetaLinks.link}`,
          ),
        ),
      )
      .leftJoin(betaTick, eq(betaTick.uuid, boardBetaLinks.tickUuid))
      .leftJoin(
        betaTickPrivacy,
        and(eq(betaTickPrivacy.entityType, 'tick'), eq(betaTickPrivacy.entityId, boardBetaLinks.tickUuid)),
      )
      .where(
        and(
          inArray(boardBetaLinks.boardType, unique(refs.map((ref) => ref.boardType))),
          inArray(boardBetaLinks.climbUuid, unique(refs.map((ref) => ref.climbUuid))),
        ),
      );
    return rows
      .filter((row) => wanted.has(climbKeyOf(row)))
      .map((row) => ({
        boardType: row.boardType,
        climbUuid: row.climbUuid,
        link: row.link,
        origin: row.createdByUserId ? 'user' : 'aurora',
        createdAt: row.createdAt,
        createdByUserId: row.createdByUserId,
        tickUuid: row.tickUuid,
        videoIdentity: betaLinkIdentity(row.link),
        thumbnail: row.thumbnail,
        foreignUsername: row.foreignUsername,
        audience: ownedAudience(row.privacyOwnerId, row.audience, row.createdByUserId),
        tickAudience: row.tickUserId ? ownedAudience(row.tickPrivacyOwnerId, row.tickAudience, row.tickUserId) : null,
      }));
  }

  /** The climbs where these climbers posted beta: the first-beta daily cap spans them. */
  async function betaClimbsOfPosters(posterIds: readonly string[]): Promise<ClimbRef[]> {
    if (posterIds.length === 0) {
      return [];
    }
    return transaction
      .selectDistinct({ boardType: boardBetaLinks.boardType, climbUuid: boardBetaLinks.climbUuid })
      .from(boardBetaLinks)
      .where(inArray(boardBetaLinks.createdByUserId, unique(posterIds)));
  }

  return {
    ticksOnClimbs,
    ratedTicksAtClimbAngles,
    ticksOfUsers,
    ticksByUuid,
    climbs,
    accounts,
    overrides,
    betasOnClimbs,
    betaClimbsOfPosters,
  };
}

export type FactReader = ReturnType<typeof createFactReader>;
