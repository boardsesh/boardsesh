import { eq, exists, sql } from 'drizzle-orm';
import type { LogbookImportAudience, LogbookImportOffer } from '@boardsesh/shared-schema/generated';
import {
  auroraCredentials,
  boardseshTicks,
  isImportedTickOrigin,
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
import {
  climbedOnAtLeastDays,
  factsFromRows,
  loggedOnOrBefore,
  mostFrequentBoardType,
  OFFER_TICK_PAGE,
  readBoardTypeCounts,
  readBoardTypes,
  readOldestTicks,
  type OfferTickRow,
} from './offer-tick-probes';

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

/** Which audience the facts fall in: the first rule that matches wins. Null for none. */
function audienceFor(facts: LogbookImportOfferFacts, now: Date): LogbookImportAudience | null {
  const firstLoggedMs = facts.firstLoggedAt ? Date.parse(facts.firstLoggedAt) : Number.NaN;
  if (
    !Number.isNaN(firstLoggedMs) &&
    now.getTime() - firstLoggedMs >= LOGBOOK_IMPORT_STARTED_FROM_ZERO_DAYS * DAY_MS &&
    facts.climbingDays >= LOGBOOK_IMPORT_STARTED_FROM_ZERO_CLIMBING_DAYS
  ) {
    return 'STARTED_FROM_ZERO';
  }
  if (now.getTime() - facts.accountCreatedAt.getTime() <= LOGBOOK_IMPORT_NEW_ACCOUNT_DAYS * DAY_MS) {
    return 'NEW_ACCOUNT';
  }
  return facts.tickCount <= LOGBOOK_IMPORT_FEW_TICKS_MAX ? 'FEW_TICKS' : null;
}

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
  const audience = audienceFor(facts, now);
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
 * The same rules before a new account's first board pick, when there is no
 * board to name a brand by. A climber with no ticks has no brand either and is
 * asked which app they logged on; one whose ticks are mostly on a board with
 * no import path gets nothing, as from `decideLogbookImportOffer`.
 */
export function decideLogbookImportOfferBeforeFirstBoard(
  facts: LogbookImportOfferFacts,
  now: Date,
): LogbookImportAudience | null {
  if (facts.mainBoardType !== null && !isImportableBoardType(facts.mainBoardType)) {
    return null;
  }
  return audienceFor(facts, now);
}

/**
 * The guards, in one row and cheapest first. The offer row and the account are
 * primary-key reads. Postgres evaluates CASE and OR lazily and runs each
 * EXISTS (an index probe of a small per-user table) only when it is reached,
 * so a climber who saw the offer reads none of them and a linked climber stops
 * at the first link found. Linked means any stored board login, any board
 * account mapping (MoonBoard's included) or any MoonBoard import request,
 * whatever its state.
 */
async function readOfferGuards(userId: string) {
  const linked = (table: typeof auroraCredentials | typeof userBoardMappings | typeof moonboardImportJobs) =>
    exists(
      db
        .select({ one: sql`1` })
        .from(table)
        .where(eq(table.userId, userId)),
    );
  const [guard] = await db
    .select({
      accountCreatedAt: users.createdAt,
      closed: sql<boolean>`CASE WHEN ${userLogbookImportOffers.shownAt} IS NOT NULL THEN true ELSE (${linked(auroraCredentials)} OR ${linked(userBoardMappings)} OR ${linked(moonboardImportJobs)}) END`,
    })
    .from(users)
    .leftJoin(userLogbookImportOffers, eq(userLogbookImportOffers.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);
  return guard ?? null;
}

/**
 * The whole logbook in one aggregate through (user_id, board_type): the only
 * read that touches every tick. It runs once the bounded probes say an offer
 * is likely; the app then records SHOWN, which closes the offer for good.
 */
async function readTickFacts(userId: string) {
  const [row] = await db
    .select({
      hasImportedTick: sql<boolean>`COALESCE(bool_or(${boardseshTicks.origin} NOT IN ('native', 'comp')), false)`,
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

/**
 * For a climber with more than a page of ticks: false when bounded reads prove
 * no offer, true when one is likely and the full read should decide. FEW_TICKS
 * is out at this size, so an older account needs STARTED_FROM_ZERO, and every
 * account needs a main board with an import path.
 */
async function mayOfferToLongLogbook(userId: string, accountCreatedAt: Date, oldest: OfferTickRow[], now: Date) {
  const isNewAccount = now.getTime() - accountCreatedAt.getTime() <= LOGBOOK_IMPORT_NEW_ACCOUNT_DAYS * DAY_MS;
  if (!isNewAccount) {
    const cutoff = new Date(now.getTime() - LOGBOOK_IMPORT_STARTED_FROM_ZERO_DAYS * DAY_MS);
    if (
      !(await climbedOnAtLeastDays(userId, oldest, LOGBOOK_IMPORT_STARTED_FROM_ZERO_CLIMBING_DAYS)) ||
      !(await loggedOnOrBefore(userId, oldest, cutoff))
    ) {
      return false;
    }
  }
  const boardTypes = await readBoardTypes(userId);
  const importable = boardTypes.filter((boardType) => isImportableBoardType(boardType));
  if (importable.length === 0) {
    return false;
  }
  if (importable.length < boardTypes.length) {
    return isImportableBoardType(mostFrequentBoardType(await readBoardTypeCounts(userId)));
  }
  return true;
}

/**
 * What the rules read about a signed-in climber, or null once a guard or a
 * bounded read already proves there is no offer.
 *
 * Cheapest test first, and every tick read is bounded until an offer is
 * likely: the guards row, then the oldest page of ticks (an imported tick in
 * it ends the offer; a short page is the whole logbook and decides it), then
 * probes for climbing days, the first log and the board types, and only then
 * the full aggregate the offer's numbers come from.
 */
async function readOfferFacts(userId: string, now: Date): Promise<LogbookImportOfferFacts | null> {
  const guard = await readOfferGuards(userId);
  if (!guard || guard.closed) {
    return null;
  }
  const oldest = await readOldestTicks(userId);
  if (oldest.some((row) => isImportedTickOrigin(row.origin))) {
    return null;
  }
  if (oldest.length < OFFER_TICK_PAGE) {
    return factsFromRows(oldest, guard.accountCreatedAt);
  }
  if (!(await mayOfferToLongLogbook(userId, guard.accountCreatedAt, oldest, now))) {
    return null;
  }
  const ticks = await readTickFacts(userId);
  if (!ticks || ticks.hasImportedTick) {
    return null;
  }
  return {
    accountCreatedAt: guard.accountCreatedAt,
    tickCount: Number(ticks.tickCount ?? 0),
    sendCount: Number(ticks.sendCount ?? 0),
    climbingDays: Number(ticks.climbingDays ?? 0),
    firstLoggedAt: parsePostgresUtcTimestamp(ticks.firstLoggedAt),
    firstClimbedAt: parsePostgresUtcTimestamp(ticks.firstClimbedAt),
    mainBoardType: ticks.mainBoardType ?? null,
  };
}

/** The offer for a signed-in climber, or null when there is none to show. */
export async function getLogbookImportOffer(
  userId: string,
  activeBoardType: string | null | undefined,
  now: Date = new Date(),
): Promise<LogbookImportOffer | null> {
  const facts = await readOfferFacts(userId, now);
  return facts ? decideLogbookImportOffer(facts, activeBoardType, now) : null;
}

/** The offer's audience for a new account before its first board pick, or null for none. */
export async function getLogbookImportOfferBeforeFirstBoard(
  userId: string,
  now: Date = new Date(),
): Promise<LogbookImportAudience | null> {
  const facts = await readOfferFacts(userId, now);
  return facts ? decideLogbookImportOfferBeforeFirstBoard(facts, now) : null;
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
