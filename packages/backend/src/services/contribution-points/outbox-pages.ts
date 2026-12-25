/**
 * The two outbox keys that can name more rows than one page may touch
 * (`science-alignment.md` 6.2-6.4). Each is worked one page at a time, and
 * where it got to is stored in the key's own `reason` (`cursor:<tick uuid>`):
 *
 * - `climb_state:<board>:<climb>` (a hide, an unlist, a draft flip) names
 *   every climber week with a fact on the climb. A page reads 10,000 facts by
 *   tick uuid and writes the bucket keys they name back to the outbox, where
 *   later pages replan them 500 at a time.
 * - `canon:<board>:<climb>` (an alias change) names every tick whose
 *   canonical climb may have moved: the facts and blockers stored on the
 *   climb, and every tick on a climb that resolves to it now. A page hands
 *   1,000 of their uuids to the page's fact sync. The key's first page also
 *   names the climb's `poster_climb` key: the beta reader resolves members
 *   when it plans, so beta on an alias with no tick of its own (an Aurora
 *   video on a Kilter duplicate) moves with the alias only through that key.
 *
 * A key with more to read is written again with the next cursor and a new
 * `seq`, so it goes to the back of the outbox. That write only lands where the
 * key still carries the `seq` this page read (`keepPagedKey`): a writer that
 * dirtied the climb again mid-page reset the reason, and its reset stands, so
 * the walk starts over, which is right: the new state may name other rows.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  boardseshTicks,
  contributionDirty,
  contributionSendBlockers,
  contributionTickFacts,
} from '@boardsesh/db/schema';
import {
  climbStateExpansion,
  posterClimbGroupKey,
  setterClimbGroupKey,
  type ClimbFact,
  type TickFact,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { climbMembers } from './canonical-climb';
import { climbKeyOf, unique, type ClimbRef, type FactReader } from './fact-reader';
import { afterUuid, inUuidOrder } from './fact-selection';

export const CLIMB_STATE_PAGE_SIZE = 10_000;
export const CANON_PAGE_SIZE = 1_000;
/** Paged keys of each type worked per page; the rest wait in the outbox for the next page. */
export const PAGED_KEYS_PER_PAGE = 2;

/** The page sizes, which tests shrink to walk a key across pages. */
export type ContributionPageSizes = {
  /** Facts a `climb_state:` page reads. */
  climbStateFacts: number;
  /** Tick uuids a `canon:` page re-syncs. */
  canonTicks: number;
  /** `canon:` keys, and separately `climb_state:` keys, one page works. */
  pagedKeys: number;
};

export const DEFAULT_CONTRIBUTION_PAGE_SIZES: ContributionPageSizes = {
  climbStateFacts: CLIMB_STATE_PAGE_SIZE,
  canonTicks: CANON_PAGE_SIZE,
  pagedKeys: PAGED_KEYS_PER_PAGE,
};

const CURSOR_PREFIX = 'cursor:';
const OUTBOX_INSERT_BATCH = 1_000;

export type PagedEntry = ClimbRef & { groupKey: string; seq: number; reason: string };

/** Where the walk got to, or null for a key not started yet. */
export function cursorOf(reason: string): string | null {
  return reason.startsWith(CURSOR_PREFIX) ? reason.slice(CURSOR_PREFIX.length) : null;
}

/**
 * Keep a key whose walk is not finished, with its next cursor and a `seq`
 * past this page's. The page's seq-matched clear has already deleted the key
 * when nobody touched it, so this inserts it again. When a writer bumped it
 * after the page read `readSeq` (committed, or committing while this waits on
 * its row lock), the key is left as the writer wrote it: its reset reason
 * restarts the walk.
 */
export async function keepPagedKey(
  transaction: FeedTransaction,
  groupKey: string,
  readSeq: number,
  cursor: string,
): Promise<void> {
  const reason = `${CURSOR_PREFIX}${cursor}`;
  await transaction
    .insert(contributionDirty)
    .values({ groupKey, reason })
    .onConflictDoUpdate({
      target: contributionDirty.groupKey,
      set: { seq: sql`nextval(pg_get_serial_sequence('contribution_dirty', 'seq'))`, reason },
      setWhere: eq(contributionDirty.seq, readSeq),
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
 * A climb with no catalogue row (deleted, or never synced) fails the climb
 * filter, so every row on it goes, ratings and beta included. Its setter is
 * unknown: the `setter_climb` key reaches the live setting rows on it anyway.
 */
function missingClimbKeys(entry: PagedEntry, ticks: readonly TickFact[]): string[] {
  const missing: ClimbFact = {
    boardType: entry.boardType,
    climbUuid: entry.climbUuid,
    setterId: null,
    isDraft: null,
    isListed: false,
    isHidden: null,
  };
  return unique([...climbStateExpansion(missing, ticks), setterClimbGroupKey(entry.boardType, entry.climbUuid)]);
}

/**
 * One page of a `climb_state` key: the bucket keys of the next 10,000 facts go
 * to the outbox, with the setter's and posters' expansion keys. Returns how
 * many keys it wrote and the next cursor, null once every fact is read.
 */
export async function expandClimbStatePage(
  transaction: FeedTransaction,
  reader: FactReader,
  entry: PagedEntry,
  pageSize: number = CLIMB_STATE_PAGE_SIZE,
): Promise<ClimbStatePage> {
  const ticks = await reader.ticksOnClimbPage(entry, cursorOf(entry.reason), pageSize);
  const climb = (await reader.climbs([entry])).get(climbKeyOf(entry));
  const groupKeys = climb ? climbStateExpansion(climb, ticks) : missingClimbKeys(entry, ticks);
  await enqueueGroupKeys(transaction, groupKeys, 'climb_state');
  const nextCursor = ticks.length === pageSize ? (ticks.at(-1)?.tickUuid ?? null) : null;
  return { enqueued: groupKeys.length, nextCursor };
}

export type CanonPage = { tickUuids: string[]; groupKeys: string[]; nextCursor: string | null };

/**
 * One page of a `canon` key: the next 1,000 tick uuids, in uuid order, among
 * the facts and blockers stored on the climb and the ticks on its members.
 * Each source is read sorted and capped at the page size, so the first 1,000
 * of their union are exact.
 *
 * The first page (no cursor yet) also returns the climb's `poster_climb` key.
 * The trigger writes `canon:` for the alias, its old canonical and its new
 * one, so that key covers the beta rows before the move (the live ledger rows
 * on the old canonical) and after it (the beta on the new one's members).
 */
export async function readCanonPage(
  transaction: FeedTransaction,
  entry: PagedEntry,
  pageSize: number = CANON_PAGE_SIZE,
): Promise<CanonPage> {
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
      .limit(pageSize),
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
      .limit(pageSize),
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
      .limit(pageSize),
  ]);
  const merged = unique([...factRows, ...blockerRows, ...tickRows].map((row) => row.uuid)).sort();
  const tickUuids = merged.slice(0, pageSize);
  const full = tickUuids.length === pageSize;
  const groupKeys = after === null ? [posterClimbGroupKey(entry.boardType, entry.climbUuid)] : [];
  return { tickUuids, groupKeys, nextCursor: full ? (tickUuids.at(-1) ?? null) : null };
}
