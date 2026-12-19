import {
  invalidateBoardDirectories,
  invalidateBoardEdit,
  invalidateGymAndWallDirectories,
} from '../../../../lib/directory-revalidation';
import { and, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { BoardModerationActorRole, DirectoryReport, NewBoardModerationEvent } from '@boardsesh/db/schema';
import type { DirectoryReportOutcome, DirectoryReportResolverRole } from '@boardsesh/directory-moderation';
import { db } from '../../../../db/client';
import { afterCommit } from '../../../../db/after-commit';
import { captureBackendEvent } from '../../../../services/analytics/posthog';
import { viewerGymManagerRole, communityActorRole } from '../board-moderation-events';
import { getUserCommunityRoles } from '../roles';
import {
  analyticsActorFor,
  isSystemOwner,
  loadBoardFacts,
  loadGymFacts,
  resolverRoleForActor,
  WAITING_STATUSES,
  type DirectoryExecutor,
} from './core';
import { sendDirectoryNotices, type PendingDirectoryNotice } from './notices';

// ============================================
// Directory reports: closing them
// ============================================
//
// A report closes when someone acts on what it is about, in the same
// transaction as the action (docs/product/directory-reports.md, "Closing a
// report"):
//
// | Action                                             | Closes                          | As       |
// |----------------------------------------------------|---------------------------------|----------|
// | An edit that changes setup, name, place or angle   | `wrong_setup` on the board      | fixed    |
// | The board comes off a gym (staff or its creator)   | the board's reports at that gym | removed  |
// | The board is deleted                               | every report on the board       | deleted  |
// | Staff put a removed board back on their gym        | `relist_request` for that gym   | fixed    |
// | `updateGym` changes the name, address or contacts  | `wrong_details` on the gym      | fixed    |
// | `deleteGym` (its creator, or a global admin)       | every report on the gym         | deleted  |
// |                                                    | board reports filed at the gym  | removed  |
// | The merge tool folds the board into another        | every report on the board       | merged   |
// | `resolveDirectoryReport`                            | that report                     | its outcome |
//
// A timer-only edit (`updateBoard { boardUuid, timerName }`) changes no setup
// field, so it closes nothing. Every close tells the reporters, and every staff
// action on a climber's board tells its creator (notices.ts).
//
// Every caller uses `transactionWithAfterCommit` so both analytics and
// directory invalidation wait for a successful commit.

/** `updateBoard` fields whose change fixes a "set up wrong" report. */
export const REPORT_FIXING_BOARD_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'layoutId',
  'sizeId',
  'setIds',
  'angle',
  'isAngleAdjustable',
  'locationName',
  'latitude',
  'longitude',
]);

/**
 * `updateGym` fields whose change fixes a "wrong address or details" gym report:
 * name, address, coordinates, website, phone and opening hours.
 */
export const REPORT_FIXING_GYM_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'address',
  'latitude',
  'longitude',
  'website',
  'contactPhone',
  'hours',
]);

/** Spray wall mutations that are themselves a setup change: a new photo or hold set goes live. */
const REPORT_FIXING_MUTATIONS: ReadonlySet<string> = new Set(['commitSprayWallVersion', 'publishSprayWallVersion']);

export type ReportResolution = {
  outcome: DirectoryReportOutcome;
  /** The person who closed it; null for the system. */
  resolvedBy: string | null;
  role: DirectoryReportResolverRole;
  note?: string | null;
};

/**
 * Close every waiting report `where` selects, tell its reporters, and count it.
 * Reports already closed are left as they are, so every caller is idempotent.
 * The count waits for the commit: open the caller's transaction with
 * `transactionWithAfterCommit` (db/after-commit.ts).
 */
export async function resolveWaitingReports(
  executor: DirectoryExecutor,
  where: SQL,
  resolution: ReportResolution,
): Promise<DirectoryReport[]> {
  const now = new Date();
  const resolved = await executor
    .update(dbSchema.directoryReports)
    .set({
      status: resolution.outcome,
      resolvedAt: now,
      resolvedBy: resolution.resolvedBy,
      resolvedByRole: resolution.role,
      resolutionNote: resolution.note ?? null,
    })
    .where(and(where, inArray(dbSchema.directoryReports.status, [...WAITING_STATUSES])))
    .returning();
  if (resolved.length === 0) {
    return [];
  }

  // Counted once the close commits, so a rolled-back action counts nothing.
  afterCommit(executor, () => {
    for (const report of resolved) {
      captureBackendEvent('Board Report Resolved', {
        properties: {
          targetKind: report.targetKind,
          reason: report.reason,
          outcome: resolution.outcome,
          resolvedBy: resolution.role,
          hoursOpen: Math.round(((now.getTime() - report.createdAt.getTime()) / 3_600_000) * 10) / 10,
        },
      });
    }
  });
  await notifyReporters(executor, resolved, resolution.resolvedBy);
  return resolved;
}

async function notifyReporters(
  executor: DirectoryExecutor,
  reports: readonly DirectoryReport[],
  resolvedBy: string | null,
): Promise<void> {
  const reporters = await executor
    .select({
      reportId: dbSchema.directoryReportReporters.reportId,
      reporterId: dbSchema.directoryReportReporters.reporterId,
    })
    .from(dbSchema.directoryReportReporters)
    .where(
      inArray(
        dbSchema.directoryReportReporters.reportId,
        reports.map((report) => report.id),
      ),
    );
  if (reporters.length === 0) {
    return;
  }
  const [boards, gyms] = await Promise.all([
    loadBoardFacts(
      reports.flatMap((report) => (report.boardId != null ? [report.boardId] : [])),
      executor,
    ),
    loadGymFacts(
      reports.flatMap((report) => (report.gymId != null ? [report.gymId] : [])),
      executor,
    ),
  ]);
  const reportById = new Map(reports.map((report) => [report.id, report]));
  const notices: PendingDirectoryNotice[] = [];
  for (const { reportId, reporterId } of reporters) {
    const report = reportById.get(reportId);
    if (!report || !reporterId || reporterId === resolvedBy) {
      continue;
    }
    if (report.targetKind === 'board' && report.boardId != null) {
      const board = boards.get(report.boardId);
      if (!board) {
        continue;
      }
      notices.push({
        recipientId: reporterId,
        type: 'board_report_resolved',
        target: { kind: 'board', boardId: board.id, boardUuid: board.uuid, ownerId: board.ownerId },
        reportId: report.id,
        gymId: report.gymIdAtReport,
      });
    } else if (report.gymId != null) {
      const gym = gyms.get(report.gymId);
      if (!gym) {
        continue;
      }
      notices.push({
        recipientId: reporterId,
        type: 'gym_report_resolved',
        target: { kind: 'gym', gymId: gym.id, gymUuid: gym.uuid },
        reportId: report.id,
      });
    }
  }
  await sendDirectoryNotices(executor, notices);
}

/**
 * Resolve report authority as creator, gym staff or admin (including community leaders).
 */
async function boardActorResolverRole(
  executor: DirectoryExecutor,
  actorUserId: string,
  board: { ownerId: string; gymId: number | null; boardType: string },
  knownActorRole?: BoardModerationActorRole,
): Promise<DirectoryReportResolverRole> {
  if (board.ownerId === actorUserId) {
    return 'creator';
  }
  if (knownActorRole) {
    return resolverRoleForActor(knownActorRole);
  }
  if (board.gymId != null && (await viewerGymManagerRole(board.gymId, actorUserId, executor))) {
    return 'gym_staff';
  }
  const communityRole = communityActorRole(await getUserCommunityRoles(actorUserId, executor), [board.boardType]);
  return communityRole ? resolverRoleForActor(communityRole) : 'admin';
}

/**
 * An edit to a board, by its creator or anyone else (`recordStaffBoardEdit`
 * calls it before anything else). One that changes the setup, name, place or
 * angle closes the board's "set up wrong" reports as fixed. `fields` are the
 * fields that changed; without them, the mutation itself is the change.
 */
export async function onBoardEdited(
  executor: DirectoryExecutor,
  input: {
    actorUserId: string;
    board: { id: number; ownerId: string; gymId: number | null; boardType: string };
    mutation: string;
    fields?: readonly string[];
    actorRole?: BoardModerationActorRole;
  },
): Promise<void> {
  invalidateBoardEdit(executor, input);
  const fixes =
    input.fields === undefined
      ? REPORT_FIXING_MUTATIONS.has(input.mutation)
      : input.fields.some((field) => REPORT_FIXING_BOARD_FIELDS.has(field));
  if (!fixes) {
    return;
  }
  const waiting = await executor
    .select({ id: dbSchema.directoryReports.id })
    .from(dbSchema.directoryReports)
    .where(
      and(
        eq(dbSchema.directoryReports.boardId, input.board.id),
        eq(dbSchema.directoryReports.reason, 'wrong_setup'),
        inArray(dbSchema.directoryReports.status, [...WAITING_STATUSES]),
      ),
    )
    .limit(1);
  if (waiting.length === 0) {
    return;
  }
  await resolveWaitingReports(
    executor,
    and(eq(dbSchema.directoryReports.boardId, input.board.id), eq(dbSchema.directoryReports.reason, 'wrong_setup'))!,
    {
      outcome: 'fixed',
      resolvedBy: input.actorUserId,
      role: await boardActorResolverRole(executor, input.actorUserId, input.board, input.actorRole),
    },
  );
}

/**
 * An edit to a gym's details (`updateGym`), in its transaction. One that
 * changes a field in `REPORT_FIXING_GYM_FIELDS` closes the gym's "wrong address
 * or details" reports as fixed. `changedFields` are the fields whose value
 * actually changed; `actorRole` is the role the editor used
 * (`resolveGymEditActorRole`): staff close it as gym staff, a community or
 * global admin as admin.
 */
export async function onGymDetailsEdited(
  executor: DirectoryExecutor,
  input: {
    gymId: number;
    actorUserId: string;
    actorRole: BoardModerationActorRole;
    changedFields: readonly string[];
  },
): Promise<void> {
  if (!input.changedFields.some((field) => REPORT_FIXING_GYM_FIELDS.has(field))) {
    return;
  }
  await resolveWaitingReports(
    executor,
    and(
      eq(dbSchema.directoryReports.targetKind, 'gym'),
      eq(dbSchema.directoryReports.gymId, input.gymId),
      eq(dbSchema.directoryReports.reason, 'wrong_details'),
    )!,
    { outcome: 'fixed', resolvedBy: input.actorUserId, role: resolverRoleForActor(input.actorRole) },
  );
}

/**
 * A gym was soft-deleted (`deleteGym`), in the caller's transaction: every
 * waiting report on the gym closes as deleted, and its reporters are told.
 * `role` is `creator` for the climber who listed it, `admin` for a global
 * admin.
 *
 * Reports on the boards that came off it close first, through each board's
 * `removed_from_gym` event, which `deleteGym` records before calling this. Any
 * board report filed at the gym still waiting after that closes here as
 * removed: a `relist_request` for the gym, a report on a board that had
 * already left it, or one in the admin queue that the creator's own unlink
 * left open. The gym they name is gone, so no one can act on them.
 */
export async function onGymDeleted(
  executor: DirectoryExecutor,
  input: { gymId: number; actorUserId: string; role: Extract<DirectoryReportResolverRole, 'creator' | 'admin'> },
): Promise<void> {
  invalidateGymAndWallDirectories(executor);
  const resolution = { resolvedBy: input.actorUserId, role: input.role };
  await resolveWaitingReports(
    executor,
    and(eq(dbSchema.directoryReports.targetKind, 'gym'), eq(dbSchema.directoryReports.gymId, input.gymId))!,
    { ...resolution, outcome: 'deleted' },
  );
  await resolveWaitingReports(
    executor,
    and(eq(dbSchema.directoryReports.targetKind, 'board'), eq(dbSchema.directoryReports.gymIdAtReport, input.gymId))!,
    { ...resolution, outcome: 'removed' },
  );
}

/**
 * A board was soft-deleted, by its creator or anyone else, in the caller's
 * transaction. Closes every report on it as deleted, tells the creator when
 * someone else deleted it, and counts the delete.
 */
export async function onBoardDeleted(
  executor: DirectoryExecutor,
  input: {
    board: { id: number; uuid: string; ownerId: string; gymId: number | null; boardType: string };
    actorUserId: string;
    actorRole: BoardModerationActorRole;
  },
): Promise<void> {
  const { board, actorUserId, actorRole } = input;
  invalidateBoardDirectories(executor, board);
  afterCommit(executor, () =>
    captureBackendEvent('Board Deleted', { properties: { by: analyticsActorFor(actorRole) } }),
  );
  await resolveWaitingReports(executor, eq(dbSchema.directoryReports.boardId, board.id), {
    outcome: 'deleted',
    resolvedBy: actorUserId,
    role: resolverRoleForActor(actorRole),
  });
  if (actorRole !== 'board_owner' && !isSystemOwner(board.ownerId)) {
    await sendDirectoryNotices(executor, [
      {
        recipientId: board.ownerId,
        type: 'board_deleted_by_staff',
        target: { kind: 'board', boardId: board.id, boardUuid: board.uuid, ownerId: board.ownerId },
        gymId: board.gymId,
        actorRole,
      },
    ]);
  }
}

/** SQL twin of `isInAdminQueue` (read.ts), negated: waiting reports neither routed to nor escalated to the admin queue. */
export function notInAdminQueue(): SQL {
  return and(
    ne(dbSchema.directoryReports.status, 'escalated'),
    sql`NOT ('admin' = ANY(${dbSchema.directoryReports.routedTo}))`,
  )!;
}

/**
 * Every board moderation event, as it is recorded (`recordBoardModerationEvent`):
 *
 * - `removed_from_gym`: closes the board's reports filed while it was at that
 *   gym as removed, tells the creator when someone else removed it, and counts
 *   the removal. A creator's own unlink is recorded as an event by
 *   `board_owner`, so it closes them the same way, except reports in the admin
 *   queue, which wait for a global admin.
 * - `relinked`: closes the creator's request to be put back on that gym as fixed.
 * - `edited_by_staff`: tells the creator.
 * - `deleted`: nothing here; `onBoardDeleted` runs for every delete, the
 *   creator's own included, which records no event.
 */
export async function onBoardModerationEvent(
  executor: DirectoryExecutor,
  event: NewBoardModerationEvent,
): Promise<void> {
  if (event.action === 'deleted') {
    return;
  }
  const boards = await loadBoardFacts([event.boardId], executor);
  const board = boards.get(event.boardId);
  if (!board) {
    return;
  }
  if (event.action === 'removed_from_gym' || event.action === 'relinked') {
    invalidateBoardDirectories(executor, board, true);
  }
  const actorUserId = event.actorUserId ?? null;
  const isStaff = event.actorRole !== 'board_owner';
  const creatorHears = isStaff && !isSystemOwner(board.ownerId) && actorUserId !== board.ownerId;
  const target = { kind: 'board' as const, boardId: board.id, boardUuid: board.uuid, ownerId: board.ownerId };

  if (event.action === 'removed_from_gym') {
    afterCommit(executor, () =>
      captureBackendEvent('Board Removed From Gym', { properties: { by: analyticsActorFor(event.actorRole) } }),
    );
    if (event.gymId != null) {
      await resolveWaitingReports(
        executor,
        and(
          eq(dbSchema.directoryReports.boardId, board.id),
          eq(dbSchema.directoryReports.gymIdAtReport, event.gymId),
          ne(dbSchema.directoryReports.reason, 'relist_request'),
          // The creator taking their own board off the gym does not settle a
          // report in the admin queue: "wrong gym or place" can be a home
          // address, which an unlink leaves where it is.
          isStaff ? undefined : notInAdminQueue(),
        )!,
        { outcome: 'removed', resolvedBy: actorUserId, role: resolverRoleForActor(event.actorRole) },
      );
    }
    if (creatorHears) {
      await sendDirectoryNotices(executor, [
        {
          recipientId: board.ownerId,
          type: 'board_removed_from_gym',
          target,
          gymId: event.gymId ?? null,
          actorRole: event.actorRole,
        },
      ]);
    }
    return;
  }

  if (event.action === 'relinked') {
    if (event.gymId == null) {
      return;
    }
    await resolveWaitingReports(
      executor,
      and(
        eq(dbSchema.directoryReports.boardId, board.id),
        eq(dbSchema.directoryReports.gymIdAtReport, event.gymId),
        eq(dbSchema.directoryReports.reason, 'relist_request'),
      )!,
      { outcome: 'fixed', resolvedBy: actorUserId, role: resolverRoleForActor(event.actorRole) },
    );
    return;
  }

  if (event.action === 'edited_by_staff' && creatorHears) {
    await sendDirectoryNotices(executor, [
      {
        recipientId: board.ownerId,
        type: 'board_edited_by_staff',
        target,
        gymId: event.gymId ?? board.gymId,
        actorRole: event.actorRole,
      },
    ]);
  }
}

/**
 * The board merge tool's hand-off (docs/product/directory-reports.md, "Board
 * merge tool"). Call it in the merge's transaction once `boardId` has been
 * folded into `survivorBoardId`: every waiting report on the merged board, and
 * every "listed twice" report on the survivor that named the merged board,
 * closes as merged, and their reporters are told. Returns how many closed.
 * Open that transaction with `transactionWithAfterCommit`, so the closes are
 * counted once it commits.
 */
export async function resolveReportsForMergedBoard(
  boardId: number,
  survivorBoardId: number,
  executor: DirectoryExecutor = db,
): Promise<number> {
  const auto = { outcome: 'merged', resolvedBy: null, role: 'auto' } as const;
  const onMerged = await resolveWaitingReports(executor, eq(dbSchema.directoryReports.boardId, boardId), auto);
  const onSurvivor = await resolveWaitingReports(
    executor,
    and(
      eq(dbSchema.directoryReports.boardId, survivorBoardId),
      eq(dbSchema.directoryReports.reason, 'duplicate'),
      eq(dbSchema.directoryReports.duplicateOfBoardId, boardId),
    )!,
    auto,
  );
  return onMerged.length + onSurvivor.length;
}
