import { and, eq, exists, ne, sql } from 'drizzle-orm';
import type { LogbookImportAudience, LogbookImportOffer } from '@boardsesh/shared-schema/generated';
import {
  auroraCredentials,
  boardseshTicks,
  moonboardImportJobs,
  userBoardMappings,
  userLogbookImportOffers,
  users,
} from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { parsePostgresUtcTimestamp } from '../../utils/postgres-timestamps';
import {
  isImportableBoardType,
  LOGBOOK_IMPORT_FEW_TICKS_MAX,
  LOGBOOK_IMPORT_NEW_ACCOUNT_DAYS,
  LOGBOOK_IMPORT_STARTED_FROM_ZERO_CLIMBING_DAYS,
  LOGBOOK_IMPORT_STARTED_FROM_ZERO_DAYS,
} from './brands';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What the offer rules read about one climber whose ticks are all native. */
export type LogbookImportOfferFacts = {
  accountCreatedAt: Date;
  tickCount: number;
  sendCount: number;
  climbingDays: number;
  /** ISO 8601. When the first tick was logged (created), not when it says it was climbed. */
  firstLoggedAt: string | null;
  /** ISO 8601. The earliest climbed_at. */
  firstClimbedAt: string | null;
  /** The board type with the most ticks, null with none. */
  mainBoardType: string | null;
};

/**
 * The offer rules, once the guards (signed in, nothing imported, nothing
 * linked, never shown) have passed. The first rule that matches wins.
 */
export function decideLogbookImportOffer(
  facts: LogbookImportOfferFacts,
  activeBoardType: string | null | undefined,
  now: Date,
): LogbookImportOffer | null {
  const boardType = facts.mainBoardType ?? activeBoardType ?? null;
  if (!isImportableBoardType(boardType)) {
    return null;
  }
  const firstLoggedMs = facts.firstLoggedAt ? Date.parse(facts.firstLoggedAt) : Number.NaN;
  let audience: LogbookImportAudience | null = null;
  if (
    !Number.isNaN(firstLoggedMs) &&
    now.getTime() - firstLoggedMs >= LOGBOOK_IMPORT_STARTED_FROM_ZERO_DAYS * DAY_MS &&
    facts.climbingDays >= LOGBOOK_IMPORT_STARTED_FROM_ZERO_CLIMBING_DAYS
  ) {
    audience = 'STARTED_FROM_ZERO';
  } else if (now.getTime() - facts.accountCreatedAt.getTime() <= LOGBOOK_IMPORT_NEW_ACCOUNT_DAYS * DAY_MS) {
    audience = 'NEW_ACCOUNT';
  } else if (facts.tickCount <= LOGBOOK_IMPORT_FEW_TICKS_MAX) {
    audience = 'FEW_TICKS';
  }
  if (!audience) {
    return null;
  }
  return {
    audience,
    boardType,
    tickCount: facts.tickCount,
    sendCount: facts.sendCount,
    firstClimbedAt: facts.firstClimbedAt,
  };
}

/**
 * The guards: one row of primary-key and user-indexed lookups. Linked means
 * any stored board login, any board account mapping (MoonBoard's included) or
 * any MoonBoard import request, whatever its state. The imported probe stops
 * at the first non-native tick it meets.
 */
async function readOfferGuards(userId: string) {
  const [guard] = await db
    .select({
      accountCreatedAt: users.createdAt,
      shownAt: userLogbookImportOffers.shownAt,
      hasCredential: exists(
        db
          .select({ one: sql`1` })
          .from(auroraCredentials)
          .where(eq(auroraCredentials.userId, userId)),
      ),
      hasMapping: exists(
        db
          .select({ one: sql`1` })
          .from(userBoardMappings)
          .where(eq(userBoardMappings.userId, userId)),
      ),
      hasMoonBoardRequest: exists(
        db
          .select({ one: sql`1` })
          .from(moonboardImportJobs)
          .where(eq(moonboardImportJobs.userId, userId)),
      ),
      hasImportedTick: exists(
        db
          .select({ one: sql`1` })
          .from(boardseshTicks)
          .where(and(eq(boardseshTicks.userId, userId), ne(boardseshTicks.origin, 'native'))),
      ),
    })
    .from(users)
    .leftJoin(userLogbookImportOffers, eq(userLogbookImportOffers.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);
  return guard ?? null;
}

/** One aggregate over the climber's ticks, through the (user_id, board_type) index. */
async function readTickFacts(userId: string) {
  const [row] = await db
    .select({
      tickCount: sql<number>`count(*)::int`,
      sendCount: sql<number>`(count(*) FILTER (WHERE ${boardseshTicks.status} IN ('flash', 'send')))::int`,
      climbingDays: sql<number>`count(DISTINCT (${boardseshTicks.climbedAt})::date)::int`,
      firstLoggedAt: sql<string | null>`min(${boardseshTicks.createdAt})::text`,
      firstClimbedAt: sql<string | null>`min(${boardseshTicks.climbedAt})::text`,
      mainBoardType: sql<string | null>`mode() WITHIN GROUP (ORDER BY ${boardseshTicks.boardType})`,
    })
    .from(boardseshTicks)
    .where(eq(boardseshTicks.userId, userId));
  return row;
}

/** The offer for a signed-in climber, or null when there is none to show. */
export async function getLogbookImportOffer(
  userId: string,
  activeBoardType: string | null | undefined,
  now: Date = new Date(),
): Promise<LogbookImportOffer | null> {
  const guard = await readOfferGuards(userId);
  if (
    !guard ||
    guard.shownAt !== null ||
    guard.hasCredential ||
    guard.hasMapping ||
    guard.hasMoonBoardRequest ||
    guard.hasImportedTick
  ) {
    return null;
  }
  const ticks = await readTickFacts(userId);
  return decideLogbookImportOffer(
    {
      accountCreatedAt: guard.accountCreatedAt,
      tickCount: Number(ticks?.tickCount ?? 0),
      sendCount: Number(ticks?.sendCount ?? 0),
      climbingDays: Number(ticks?.climbingDays ?? 0),
      firstLoggedAt: parsePostgresUtcTimestamp(ticks?.firstLoggedAt),
      firstClimbedAt: parsePostgresUtcTimestamp(ticks?.firstClimbedAt),
      mainBoardType: ticks?.mainBoardType ?? null,
    },
    activeBoardType,
    now,
  );
}

/**
 * SHOWN stamps the shown time once (the first write wins); STARTED and DECLINED
 * record the climber's answer. Creates the climber's offer row when there is none.
 */
export async function recordLogbookImportOfferEvent(
  userId: string,
  event: 'SHOWN' | 'STARTED' | 'DECLINED',
  now: Date = new Date(),
): Promise<void> {
  if (event === 'SHOWN') {
    await db
      .insert(userLogbookImportOffers)
      .values({ userId, shownAt: now })
      .onConflictDoUpdate({
        target: userLogbookImportOffers.userId,
        set: {
          shownAt: sql`COALESCE(${userLogbookImportOffers.shownAt}, ${now.toISOString()}::timestamptz)`,
          updatedAt: sql`now()`,
        },
      });
    return;
  }
  const outcome = event === 'STARTED' ? 'started' : 'declined';
  await db
    .insert(userLogbookImportOffers)
    .values({ userId, outcome })
    .onConflictDoUpdate({ target: userLogbookImportOffers.userId, set: { outcome, updatedAt: sql`now()` } });
}
