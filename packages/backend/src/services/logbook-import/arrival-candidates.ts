import { and, count, desc, eq, gte, inArray, isNotNull, max, notExists, sql, type SQLWrapper } from 'drizzle-orm';
import { AURORA_BOARDS } from '@boardsesh/shared-schema';
import { auroraCredentials, moonboardImportJobs, userLogbookImports } from '@boardsesh/db/schema';
import { db } from '../../db/client';

/**
 * The brands that may have just arrived, for the arrival sweep (arrival-sweep.ts):
 * MoonBoard requests completed in the last FRESH_WINDOW, and Aurora and Kilter
 * links made in the last LINK_WINDOW that have synced once, neither pushed yet.
 *
 * Read newest first in keyset pages, MoonBoard before links, so one run can
 * walk the whole window. A candidate skipped for now (flag off, no sends yet)
 * stays a candidate until its window closes, so a single first page of those
 * would hide every older arrival behind it until that one aged out unpushed.
 * Both tables hold one row per link or request; the windows keep each page a
 * short scan.
 */

const FRESH_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
export const LINK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const CANDIDATE_PAGE_SIZE = 100;

export type ArrivalCandidate = { userId: string; boardType: string };

/**
 * A position in the sweep's reading order: the last candidate a run finished.
 * Timestamps are Postgres's own text, so a resumed page starts exactly after
 * it (a JavaScript Date would drop the microseconds and skip or repeat rows).
 */
export type ArrivalSweepCursor =
  | { source: 'moonboard'; completedAt: string; userId: string }
  | { source: 'linked'; createdAt: string; id: string };

type PositionedCandidate = { candidate: ArrivalCandidate; cursor: ArrivalSweepCursor };

const notYetNotified = (userId: SQLWrapper, boardType: SQLWrapper) =>
  notExists(
    db
      .select({ one: sql`1` })
      .from(userLogbookImports)
      .where(
        and(
          eq(userLogbookImports.userId, userId),
          eq(userLogbookImports.boardType, boardType),
          isNotNull(userLogbookImports.arrivalNotifiedAt),
        ),
      ),
  );

const lastCompletedAt = max(moonboardImportJobs.completedAt);

/** One row per climber, ordered by their latest completed request, then user id. */
function moonBoardCandidates(now: Date, after: Extract<ArrivalSweepCursor, { source: 'moonboard' }> | undefined) {
  const fresh = new Date(now.getTime() - FRESH_WINDOW_MS);
  return db
    .select({
      userId: moonboardImportJobs.userId,
      completedAt: sql<string>`${lastCompletedAt}::text`.as('completed_at'),
    })
    .from(moonboardImportJobs)
    .where(
      and(
        eq(moonboardImportJobs.status, 'complete'),
        gte(moonboardImportJobs.completedAt, fresh),
        notYetNotified(moonboardImportJobs.userId, sql`'moonboard'`),
      ),
    )
    .groupBy(moonboardImportJobs.userId)
    .having(
      after
        ? sql`(${lastCompletedAt}, ${moonboardImportJobs.userId}) < (${after.completedAt}::timestamptz, ${after.userId})`
        : undefined,
    );
}

/** One row per synced link, ordered by when it was made, then id. */
function linkedCandidates(now: Date, after: Extract<ArrivalSweepCursor, { source: 'linked' }> | undefined) {
  const linkWindow = new Date(now.getTime() - LINK_WINDOW_MS);
  return db
    .select({
      id: sql<string>`${auroraCredentials.id}::text`.as('id'),
      userId: auroraCredentials.userId,
      boardType: auroraCredentials.boardType,
      createdAt: sql<string>`${auroraCredentials.createdAt}::text`.as('created_at'),
    })
    .from(auroraCredentials)
    .where(
      and(
        inArray(auroraCredentials.boardType, [...AURORA_BOARDS]),
        gte(auroraCredentials.createdAt, linkWindow),
        isNotNull(auroraCredentials.lastSyncAt),
        notYetNotified(auroraCredentials.userId, auroraCredentials.boardType),
        after
          ? sql`(${auroraCredentials.createdAt}, ${auroraCredentials.id}) < (${after.createdAt}::timestamp, ${after.id}::bigint)`
          : undefined,
      ),
    );
}

/**
 * Every candidate after `resumeAfter` (from the newest when absent), a page at
 * a time. A run that stops early simply stops pulling.
 */
export async function* arrivalCandidates(
  now: Date,
  resumeAfter?: ArrivalSweepCursor,
): AsyncGenerator<PositionedCandidate> {
  if (resumeAfter?.source !== 'linked') {
    let after = resumeAfter;
    let page: { userId: string; completedAt: string }[];
    do {
      page = await moonBoardCandidates(now, after)
        .orderBy(desc(lastCompletedAt), desc(moonboardImportJobs.userId))
        .limit(CANDIDATE_PAGE_SIZE);
      for (const { userId, completedAt } of page) {
        after = { source: 'moonboard', completedAt, userId };
        yield { candidate: { userId, boardType: 'moonboard' }, cursor: after };
      }
    } while (page.length === CANDIDATE_PAGE_SIZE);
  }
  let after = resumeAfter?.source === 'linked' ? resumeAfter : undefined;
  let page: { id: string; userId: string; boardType: string; createdAt: string }[];
  do {
    page = await linkedCandidates(now, after)
      .orderBy(desc(auroraCredentials.createdAt), desc(auroraCredentials.id))
      .limit(CANDIDATE_PAGE_SIZE);
    for (const { id, userId, boardType, createdAt } of page) {
      after = { source: 'linked', createdAt, id };
      yield { candidate: { userId, boardType }, cursor: after };
    }
  } while (page.length === CANDIDATE_PAGE_SIZE);
}

/** How many candidates come after `after` in the same order: what a stopped run left over. */
export async function countArrivalCandidatesAfter(now: Date, after?: ArrivalSweepCursor): Promise<number> {
  const linkedAfter = after?.source === 'linked' ? after : undefined;
  const [linked] = await db.select({ total: count() }).from(linkedCandidates(now, linkedAfter).as('linked'));
  if (after?.source === 'linked') {
    return linked?.total ?? 0;
  }
  const [moonBoard] = await db.select({ total: count() }).from(moonBoardCandidates(now, after).as('moonboard'));
  return (moonBoard?.total ?? 0) + (linked?.total ?? 0);
}
