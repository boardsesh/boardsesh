/**
 * The two outbox keys that can name more rows than one page may touch
 * (`science-alignment.md` 6.2, 7.2). Each is worked one page at a time, and
 * where it got to is stored in the key's own `reason` (`cursor:<tick uuid>`):
 *
 * - `climb_state:<board>:<climb>` (a hide, an unlist, a draft flip) names
 *   every climber week with a fact on the climb. A page reads 10,000 facts by
 *   tick uuid and writes the bucket keys they name back to the outbox, where
 *   later pages replan them 500 at a time.
 * - `canon:<board>:<climb>` (an alias change) names every tick whose
 *   canonical climb may have moved: the facts and blockers stored on the
 *   climb, and every tick on a climb that resolves to it now. A page hands
 *   1,000 of their uuids to the page's fact sync.
 *
 * A key with more to read is upserted again with the next cursor and a new
 * `seq`, so the page's seq-matched clear leaves it and it goes to the back of
 * the outbox. A writer that dirties the climb again resets the reason, so the
 * walk starts over, which is right: the new state may name other rows.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  boardseshTicks,
  contributionDirty,
  contributionSendBlockers,
  contributionTickFacts,
} from '@boardsesh/db/schema';
import { climbStateExpansion, climberWeekGroupKey, isoWeek } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { climbMembers } from './canonical-climb';
import { climbKeyOf, unique, type ClimbRef, type FactReader } from './fact-reader';
import { afterUuid, inUuidOrder } from './fact-selection';

export const CLIMB_STATE_PAGE_SIZE = 10_000;
export const CANON_PAGE_SIZE = 1_000;
/** Paged keys worked per page; the rest wait in the outbox for the next page. */
export const PAGED_KEYS_PER_PAGE = 2;

const CURSOR_PREFIX = 'cursor:';
const OUTBOX_INSERT_BATCH = 1_000;

export type PagedEntry = ClimbRef & { groupKey: string; reason: string };

/** Where the walk got to, or null for a key not started yet. */
export function cursorOf(reason: string): string | null {
  return reason.startsWith(CURSOR_PREFIX) ? reason.slice(CURSOR_PREFIX.length) : null;
}

/** Keep a key whose walk is not finished, with its next cursor and a `seq` past this page's. */
export async function keepPagedKey(transaction: FeedTransaction, groupKey: string, cursor: string): Promise<void> {
  const reason = `${CURSOR_PREFIX}${cursor}`;
  await transaction
    .insert(contributionDirty)
    .values({ groupKey, reason })
    .onConflictDoUpdate({
      target: contributionDirty.groupKey,
      set: { seq: sql`nextval(pg_get_serial_sequence('contribution_dirty', 'seq'))`, reason },
    });
}

/** Add keys to the outbox. A key already waiting keeps its place and reason. */
async function enqueueGroupKeys(transaction: FeedTransaction, groupKeys: readonly string[], reason: string) {
  for (let start = 0; start < groupKeys.length; start += OUTBOX_INSERT_BATCH) {
    await transaction
      .insert(contributionDirty)
      .values(groupKeys.slice(start, start + OUTBOX_INSERT_BATCH).map((groupKey) => ({ groupKey, reason })))
      .onConflictDoNothing();
  }
}

export type ClimbStatePage = { enqueued: number; nextCursor: string | null };

/**
 * One page of a `climb_state` key: the bucket keys of the next 10,000 facts go
 * to the outbox, with the setter's and posters' expansion keys. Returns how
 * many keys it wrote and the next cursor, null once every fact is read.
 */
export async function expandClimbStatePage(
  transaction: FeedTransaction,
  reader: FactReader,
  entry: PagedEntry,
): Promise<ClimbStatePage> {
  const ticks = await reader.ticksOnClimbPage(entry, cursorOf(entry.reason), CLIMB_STATE_PAGE_SIZE);
  const climb = (await reader.climbs([entry])).get(climbKeyOf(entry));
  // A climb with no catalogue row has no setter or flags; its climbers' weeks still change.
  const groupKeys = climb
    ? climbStateExpansion(climb, ticks)
    : unique(ticks.map((tick) => climberWeekGroupKey(tick.userId, isoWeek(tick.createdAt))));
  await enqueueGroupKeys(transaction, groupKeys, 'climb_state');
  const nextCursor = ticks.length === CLIMB_STATE_PAGE_SIZE ? (ticks.at(-1)?.tickUuid ?? null) : null;
  return { enqueued: groupKeys.length, nextCursor };
}

export type CanonPage = { tickUuids: string[]; nextCursor: string | null };

/**
 * One page of a `canon` key: the next 1,000 tick uuids, in uuid order, among
 * the facts and blockers stored on the climb and the ticks on its members.
 * Each source is read sorted and capped at the page size, so the first 1,000
 * of their union are exact.
 */
export async function readCanonPage(transaction: FeedTransaction, entry: PagedEntry): Promise<CanonPage> {
  const after = cursorOf(entry.reason);
  const facts = contributionTickFacts;
  const blockers = contributionSendBlockers;
  const members = (await climbMembers(transaction, [entry])).get(climbKeyOf(entry)) ?? [entry.climbUuid];
  const [factRows, blockerRows, tickRows] = await Promise.all([
    transaction
      .select({ uuid: facts.tickUuid })
      .from(facts)
      .where(
        and(
          eq(facts.boardType, entry.boardType),
          eq(facts.canonicalClimbUuid, entry.climbUuid),
          afterUuid(facts.tickUuid, after),
        ),
      )
      .orderBy(inUuidOrder(facts.tickUuid))
      .limit(CANON_PAGE_SIZE),
    transaction
      .select({ uuid: blockers.tickUuid })
      .from(blockers)
      .where(
        and(
          eq(blockers.boardType, entry.boardType),
          eq(blockers.canonicalClimbUuid, entry.climbUuid),
          afterUuid(blockers.tickUuid, after),
        ),
      )
      .orderBy(inUuidOrder(blockers.tickUuid))
      .limit(CANON_PAGE_SIZE),
    transaction
      .select({ uuid: boardseshTicks.uuid })
      .from(boardseshTicks)
      .where(
        and(
          eq(boardseshTicks.boardType, entry.boardType),
          inArray(boardseshTicks.climbUuid, members),
          afterUuid(boardseshTicks.uuid, after),
        ),
      )
      .orderBy(inUuidOrder(boardseshTicks.uuid))
      .limit(CANON_PAGE_SIZE),
  ]);
  const merged = unique([...factRows, ...blockerRows, ...tickRows].map((row) => row.uuid)).sort();
  const tickUuids = merged.slice(0, CANON_PAGE_SIZE);
  const full = tickUuids.length === CANON_PAGE_SIZE;
  return { tickUuids, nextCursor: full ? (tickUuids.at(-1) ?? null) : null };
}
