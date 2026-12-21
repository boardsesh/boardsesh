import { and, desc, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import type { LogbookImportState, LogbookImportStatus } from '@boardsesh/shared-schema/generated';
import { AURORA_BOARDS } from '@boardsesh/shared-schema';
import { notAuroraTwinDuplicateWithin } from '@boardsesh/db/queries';
import { MOONBOARD_MIGRATION_ATTENTION_REASONS } from '@boardsesh/db/moonboard';
import {
  BOARDSESH_TICK_ORIGINS,
  auroraCredentials,
  backgroundJobRuns,
  boardseshTicks,
  moonboardImportJobs,
  providerSyncControls,
  userBoardMappings,
  userLogbookImports,
} from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { parsePostgresUtcTimestamp } from '../../utils/postgres-timestamps';
import { IMPORTABLE_BOARD_TYPES, isImportableBoardType } from './brands';

/** One stored board login (Aurora boards and Kilter) and the sync it is waiting on. */
export type CredentialFacts = {
  syncStatus: string;
  lastSyncAt: Date | null;
  /** The queued interactive sync's run status, when one is pending. */
  pendingRunStatus: string | null;
  /** A worker holds the link right now. */
  activeLease: boolean;
};

/**
 * An Aurora or Kilter link's state. A link whose copy finished once stays DONE
 * through later routine syncs, so the Home card does not flip back to
 * "copying" every five minutes; only an expired login turns it to NEEDS_RELINK.
 */
export function credentialState(credential: CredentialFacts): LogbookImportState {
  if (credential.syncStatus === 'expired') {
    return 'NEEDS_RELINK';
  }
  if (credential.lastSyncAt) {
    return 'DONE';
  }
  if (credential.activeLease || credential.pendingRunStatus === 'running') {
    return 'COPYING';
  }
  if (credential.syncStatus === 'error' && !credential.pendingRunStatus) {
    return 'FAILED';
  }
  // Pending with or without a queued run: the interactive sync or the routine
  // cycle (every 5 minutes) picks it up.
  return 'QUEUED';
}

/** The latest MoonBoard import request's state, as `/api/moonboard-migration/status` reads it. */
export function moonBoardJobState(status: string, attentionReason: string | null): LogbookImportState {
  switch (status) {
    case 'complete':
      return 'DONE';
    case 'running':
      return 'COPYING';
    case 'pending':
    case 'retryable':
      return 'QUEUED';
    case 'needs-attention':
      return attentionReason ? 'NEEDS_RELINK' : 'FAILED';
    default:
      return 'NOT_LINKED';
  }
}

type ImportedTickTotals = { ticksAdded: number; sendsAdded: number; firstImportedAt: string | null };

/**
 * When an imported tick landed in Boardsesh, read from the tick. An Aurora
 * pull or JSON import copies the upstream log's `created_at` (often years
 * old), so its landing time is `aurora_synced_at`; Kilter and MoonBoard
 * imports leave `created_at` at its insert default and never set
 * `aurora_synced_at`. A sync rewrites `aurora_synced_at` whenever upstream
 * changes the row, so the minimum of this can move: it is only the fallback
 * for a brand whose `user_logbook_imports.first_imported_at` is not stored yet
 * (recordFirstImportedTick freezes it before any writer can move it).
 */
const importedTickLandedAt = sql`COALESCE(${boardseshTicks.auroraSyncedAt}, ${boardseshTicks.createdAt})`;

/**
 * Imported ticks per board type, Aurora's duplicate twins counted once (the
 * same rows the logbook shows). `firstImportedAt` is when the first of them
 * landed in Boardsesh: the stored, never-moving `first_imported_at`, else the
 * ticks' own minimum. `boardTypes` limits the read to those brands, through
 * (user_id, board_type); `boardsesh_ticks` has no index on `origin`, so an
 * unlimited read visits every tick the climber logged.
 */
export async function readImportedTickTotals(
  userId: string,
  boardTypes?: string | readonly string[],
): Promise<Map<string, ImportedTickTotals>> {
  const brands = typeof boardTypes === 'string' ? [boardTypes] : boardTypes;
  const scope = (ticks: typeof boardseshTicks) =>
    brands ? and(eq(ticks.userId, userId), inArray(ticks.boardType, [...brands]))! : eq(ticks.userId, userId);
  const [rows, stamps] = await Promise.all([
    db
      .select({
        boardType: boardseshTicks.boardType,
        ticksAdded: sql<number>`count(*)::int`,
        sendsAdded: sql<number>`(count(*) FILTER (WHERE ${boardseshTicks.status} IN ('flash', 'send')))::int`,
        firstImportedAt: sql<string | null>`min(${importedTickLandedAt})::text`,
      })
      .from(boardseshTicks)
      .where(
        and(
          scope(boardseshTicks),
          notInArray(boardseshTicks.origin, [...BOARDSESH_TICK_ORIGINS]),
          notAuroraTwinDuplicateWithin(boardseshTicks, scope),
        ),
      )
      .groupBy(boardseshTicks.boardType),
    db
      .select({ boardType: userLogbookImports.boardType, firstImportedAt: userLogbookImports.firstImportedAt })
      .from(userLogbookImports)
      .where(
        and(
          eq(userLogbookImports.userId, userId),
          brands ? inArray(userLogbookImports.boardType, [...brands]) : undefined,
          isNotNull(userLogbookImports.firstImportedAt),
        ),
      ),
  ]);
  const stampByBoard = new Map(stamps.map((stamp) => [stamp.boardType, stamp.firstImportedAt]));
  return new Map(
    rows.map((row) => [
      row.boardType,
      {
        ticksAdded: Number(row.ticksAdded),
        sendsAdded: Number(row.sendsAdded),
        firstImportedAt: iso(stampByBoard.get(row.boardType)) ?? parsePostgresUtcTimestamp(row.firstImportedAt),
      },
    ]),
  );
}

async function readCredentials(userId: string) {
  return db
    .select({
      boardType: auroraCredentials.boardType,
      syncStatus: auroraCredentials.syncStatus,
      lastSyncAt: auroraCredentials.lastSyncAt,
      createdAt: auroraCredentials.createdAt,
      pendingRunStatus: backgroundJobRuns.status,
      activeLease: sql<boolean>`COALESCE(${providerSyncControls.activeRunId} IS NOT NULL AND ${providerSyncControls.activeLeaseUntil} > now(), false)`,
    })
    .from(auroraCredentials)
    .leftJoin(
      providerSyncControls,
      and(
        eq(providerSyncControls.userId, auroraCredentials.userId),
        eq(providerSyncControls.boardType, auroraCredentials.boardType),
      ),
    )
    .leftJoin(backgroundJobRuns, eq(backgroundJobRuns.id, providerSyncControls.pendingRunId))
    .where(and(eq(auroraCredentials.userId, userId), inArray(auroraCredentials.boardType, [...AURORA_BOARDS])));
}

async function readLatestMoonBoardJob(userId: string) {
  const [job] = await db
    .select({
      status: moonboardImportJobs.status,
      requestedAt: moonboardImportJobs.requestedAt,
      completedAt: moonboardImportJobs.completedAt,
      // Decided in the database, as the MoonBoard status route does, so raw
      // error text is never selected.
      attentionReason: sql<string | null>`CASE WHEN ${and(
        eq(moonboardImportJobs.status, 'needs-attention'),
        inArray(moonboardImportJobs.lastError, [...MOONBOARD_MIGRATION_ATTENTION_REASONS]),
      )} THEN ${moonboardImportJobs.lastError} END`,
    })
    .from(moonboardImportJobs)
    .where(eq(moonboardImportJobs.userId, userId))
    .orderBy(desc(moonboardImportJobs.requestedAt))
    .limit(1);
  return job ?? null;
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

/**
 * One row per importable brand the climber linked (a stored board login, a
 * board account mapping) or asked to import (a MoonBoard request), in the
 * order of IMPORTABLE_BOARD_TYPES. A climber with none gets an empty list from
 * three small indexed reads; the imported-tick aggregate runs only for the
 * linked brands. A file import with no link is not listed: the climber watched
 * it finish in the app.
 *
 * `finishedAt` is when the brand's logbook first arrived: the MoonBoard import's
 * completion, else when the first imported tick of that brand landed (stored
 * once, so a later sync cannot move it), else (a finished copy of an empty
 * logbook) the link's latest sync.
 */
export async function getLogbookImports(userId: string): Promise<LogbookImportStatus[]> {
  const [credentials, mappings, moonBoardJob] = await Promise.all([
    readCredentials(userId),
    db
      .select({ boardType: userBoardMappings.boardType, linkedAt: userBoardMappings.linkedAt })
      .from(userBoardMappings)
      .where(eq(userBoardMappings.userId, userId)),
    readLatestMoonBoardJob(userId),
  ]);
  const credentialByBoard = new Map(credentials.map((credential) => [credential.boardType, credential]));
  const mappingByBoard = new Map(mappings.map((mapping) => [mapping.boardType, mapping]));
  const linkedBoards = IMPORTABLE_BOARD_TYPES.filter(
    (boardType) =>
      credentialByBoard.has(boardType) ||
      mappingByBoard.has(boardType) ||
      (boardType === 'moonboard' && moonBoardJob !== null),
  );
  if (linkedBoards.length === 0) {
    return [];
  }
  const [tickTotals, marks] = await Promise.all([
    readImportedTickTotals(userId, linkedBoards),
    db
      .select({ boardType: userLogbookImports.boardType, arrivalSeenAt: userLogbookImports.arrivalSeenAt })
      .from(userLogbookImports)
      .where(eq(userLogbookImports.userId, userId)),
  ]);
  const seenByBoard = new Map(marks.map((mark) => [mark.boardType, mark.arrivalSeenAt]));

  return linkedBoards.map((boardType): LogbookImportStatus => {
    const totals = tickTotals.get(boardType) ?? null;
    const ticksAdded = totals?.ticksAdded ?? 0;
    const mapping = mappingByBoard.get(boardType);
    const credential = credentialByBoard.get(boardType);
    let state: LogbookImportState;
    let startedAt: string | null = iso(mapping?.linkedAt);
    let finishedAt: string | null = totals?.firstImportedAt ?? null;
    if (boardType === 'moonboard' && moonBoardJob) {
      state = moonBoardJobState(moonBoardJob.status, moonBoardJob.attentionReason);
      startedAt = iso(moonBoardJob.requestedAt);
      finishedAt = iso(moonBoardJob.completedAt) ?? finishedAt;
    } else if (credential) {
      state = credentialState({
        syncStatus: credential.syncStatus,
        lastSyncAt: credential.lastSyncAt,
        pendingRunStatus: credential.pendingRunStatus,
        activeLease: credential.activeLease === true,
      });
      startedAt = iso(credential.createdAt);
      finishedAt = finishedAt ?? iso(credential.lastSyncAt);
    } else {
      // A mapping with no login to sync with: the login is gone.
      state = 'NOT_LINKED';
    }
    if (state === 'NOT_LINKED' && ticksAdded > 0) {
      state = 'DONE';
    }
    return {
      boardType,
      state,
      ticksAdded,
      startedAt,
      finishedAt: state === 'DONE' || state === 'NEEDS_RELINK' ? finishedAt : null,
      arrivalSeenAt: iso(seenByBoard.get(boardType)),
    };
  });
}

/** Store that the climber closed one brand's arrival replay. The first close is kept. */
export async function markLogbookArrivalSeen(userId: string, boardType: string, now: Date = new Date()): Promise<void> {
  if (!isImportableBoardType(boardType)) {
    return;
  }
  await db
    .insert(userLogbookImports)
    .values({ userId, boardType, arrivalSeenAt: now })
    .onConflictDoUpdate({
      target: [userLogbookImports.userId, userLogbookImports.boardType],
      set: {
        arrivalSeenAt: sql`COALESCE(${userLogbookImports.arrivalSeenAt}, ${now.toISOString()}::timestamptz)`,
        updatedAt: sql`now()`,
      },
    });
}
