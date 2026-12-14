import { boardGymListedCondition } from '@boardsesh/db/queries';
import { z } from 'zod';
import { BoardNameSchema, normalizeSerial } from '../../../validation/schemas/primitives';
import { commentPrivacyCondition, tickPrivacyCondition } from '../shared/activity-privacy';
import {
  canAccessBoard,
  canAccessResource,
  canAccessResourceWithoutLink,
  effectiveBoardAudience,
  legacyResourceAudience,
  legacyLocationAudience,
  canViewActivityIdentity,
  canViewResourceLocation,
  resourceAccessCondition,
  resourceLocationCondition,
  visibleActivityUserIds,
} from '../../../services/privacy';
import { v4 as uuidv4 } from 'uuid';
import { eq, ne, and, count, isNull, isNotNull, sql, ilike, or, asc, desc, inArray, like, type SQL } from 'drizzle-orm';
import { GraphQLError, type GraphQLResolveInfo } from 'graphql';
import type { ConnectionContext, SerialBoardRequestCard } from '@boardsesh/shared-schema';
import { normaliseSetIds } from '@boardsesh/board-config';
import { rowsFromResult } from '@boardsesh/db/client';
import { readSprayWallImportProgress } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { requireAuthenticated, applyRateLimit, validateInput } from '../shared/helpers';
import { resolveBoardLinkBySlug } from '../shared/board-lookup';
import { logSlowRead } from '../shared/slow-read-log';
import { consensusDifficultyExpr } from '../shared/sql-expressions';
import {
  CreateBoardInputSchema,
  UpdateBoardInputSchema,
  BoardLeaderboardInputSchema,
  MyBoardsInputSchema,
  FollowBoardInputSchema,
  PinBoardInputSchema,
  RecordBoardOpenedInputSchema,
  SearchBoardsInputSchema,
  PublicSprayWallsInputSchema,
  PopularBoardConfigsInputSchema,
  SerialNumberLookupSchema,
  RecordBoardSerialInputSchema,
  boardAngleInputSchemaFor,
  UUIDSchema,
  BOARD_ANGLE_VALIDATION_MESSAGE,
  isBoardAngleSupported,
} from '../../../validation/schemas';
import { generateUniqueGymSlug, requireBoardGymLinkAccess, resolveCanonicalGymByUuid, userCanEditGym } from './gyms';
import { resolveAutoGymForBoard } from './gym-matching';
import {
  loadProjectionGym,
  loadProjectionGyms,
  projectBoardLocation,
  type ProjectionGym,
} from '../../../services/board-location-projection';
import { findBlockingDuplicate, type BoardLocation } from './board-duplicates';
import { assertNoExistingWalls, collectWallScope, type WallScope } from './existing-wall-check';
import { assertBoardCapNotReached } from './board-limits';
import { syncLocationGeography } from './location-geography';
import { getUserCommunityRoles, rolesGrantAdminOrLeader, requireAdmin, type CommunityRoleScope } from './roles';
import { rolesGrantAdmin } from '@boardsesh/community-roles';
import { gymClaimProbationEndsAt, gymClaimProbationError, loadGymClaimProbations } from './gym-claim-guardrails';
import { lockLiveGymForBoardLink } from './gym-delete';
import type { BoardModerationActorRole, BoardModerationEventDetails } from '@boardsesh/db/schema';
import {
  recordBoardModerationEvent,
  recordStaffBoardEdit,
  viewerGymManagerRole,
  type ModerationExecutor,
} from './board-moderation-events';
import { onBoardDeleted } from './directory-reports/lifecycle';
import { transactionWithAfterCommit, type DbTransaction } from '../../../db/after-commit';
import { loadBoardReportFlags } from './directory-reports/read';
import {
  SYSTEM_BOARD_OWNER_ID,
  followBoardMergeChain,
  isRowAnonReadable,
  requireAnonReadableBoard,
} from '../board-presence/shared';
import { assertKnownBoardConfig } from '../board-presence/board-catalog';
import { isSprayBoardType, sprayBoardRowIsReadable } from '../climbs/spray-read-access';
import { publishBoardQueuePreviewTombstoneForBoard } from '../../../services/board-queue-preview';
import { logger } from '../../../utils/logger';
import { serialBoardRequestCards } from './serial-board-reveal';
import { isFieldSelected, selectedFieldNames } from '../shared/selected-fields';
import { isUniqueViolation } from '../../../utils/postgres-errors';
import { getPopularConfigs } from '../../../services/popular-board-configs';
import { lockAndAssertBoardSerialAvailable } from '../board-serial-write-lock';
import { listableSprayWallCondition, ownedUnfinishedSprayWallCondition } from '../board/spray-wall-listing';
import { myBoardsMembershipCondition } from './my-boards-membership';

// ============================================
// Helpers
// ============================================

function throwIfBoardSerialConflict(error: unknown): void {
  if (isUniqueViolation(error, 'user_boards_unique_owner_serial')) {
    throw new GraphQLError('You already have another board linked to that serial', {
      extensions: { code: 'BOARD_SERIAL_ALREADY_LINKED' },
    });
  }
}

/**
 * Generate a unique slug from a board name.
 * Uses a single query to fetch all existing slugs that share the same prefix,
 * then picks the next available suffix in-memory — no sequential DB loop.
 */
export async function generateUniqueSlug(name: string): Promise<string> {
  const baseSlug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 100) || 'board';

  // Fetch the base slug and all numeric-suffix variants in one query.
  // e.g. for "my-board" we match "my-board" and "my-board-2", "my-board-10", etc.
  const existing = await db
    .select({ slug: dbSchema.userBoards.slug })
    .from(dbSchema.userBoards)
    .where(
      and(
        or(eq(dbSchema.userBoards.slug, baseSlug), like(dbSchema.userBoards.slug, `${baseSlug}-%`)),
        isNull(dbSchema.userBoards.deletedAt),
      ),
    );

  if (existing.length === 0) {
    return baseSlug;
  }

  const taken = new Set(existing.map((r) => r.slug));

  if (!taken.has(baseSlug)) {
    return baseSlug;
  }

  for (let i = 2; i <= 100; i++) {
    const candidate = `${baseSlug}-${i}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }

  // Fallback: append UUID fragment
  return `${baseSlug}-${uuidv4().slice(0, 8)}`;
}

type DuplicateBoardCandidate = {
  uuid: string;
  slug: string;
  name: string;
  setIds: string;
  angle: number;
  latitude: number | null;
  longitude: number | null;
  locationName: string | null;
};

/**
 * The owner's other live board that a create/edit would collide with, or
 * undefined.
 *
 * SQL narrows to owner + type + layout + size only; set-id equality and the
 * place comparison are settled in JS by `findBlockingDuplicate`, because the
 * stored set-id order is whatever the board was created with ('25,26,27,24' and
 * '24,25,26,27' are the same wall but not the same string).
 *
 * `excludeBoardId` is the row being edited — a board must never block itself.
 */
export async function findOwnedBlockingDuplicate(
  opts: {
    ownerId: string;
    boardType: string;
    layoutId: number;
    sizeId: number;
    incoming: BoardLocation & { setIds: string };
    excludeBoardId?: number;
  },
  executor: Pick<typeof db, 'select'> = db,
): Promise<DuplicateBoardCandidate | undefined> {
  const ownedWithConfig = await executor
    .select({
      uuid: dbSchema.userBoards.uuid,
      slug: dbSchema.userBoards.slug,
      name: dbSchema.userBoards.name,
      setIds: dbSchema.userBoards.setIds,
      angle: dbSchema.userBoards.angle,
      latitude: dbSchema.userBoards.latitude,
      longitude: dbSchema.userBoards.longitude,
      locationName: dbSchema.userBoards.locationName,
    })
    .from(dbSchema.userBoards)
    .where(
      and(
        eq(dbSchema.userBoards.ownerId, opts.ownerId),
        eq(dbSchema.userBoards.boardType, opts.boardType),
        eq(dbSchema.userBoards.layoutId, opts.layoutId),
        eq(dbSchema.userBoards.sizeId, opts.sizeId),
        isNull(dbSchema.userBoards.deletedAt),
        opts.excludeBoardId != null ? ne(dbSchema.userBoards.id, opts.excludeBoardId) : undefined,
      ),
    )
    // Already narrowed to one owner's boards of one exact type/layout/size,
    // so this is a handful of rows; the cap is just a safety net against a
    // pathological account.
    .limit(100);

  return findBlockingDuplicate(ownedWithConfig, opts.incoming);
}

/**
 * The rejection both createBoard and updateBoard raise when the owner already
 * has this wall at this place. The existing board travels with the error so the
 * client can offer "use that one" without scanning its paginated myBoards cache
 * — which defaults to 20 and so can't find a match for a user with more boards.
 *
 * `includeIdentity` is false whenever the caller is not the board's owner. The
 * probe keys on the OWNER's boards, but updateBoard is reachable by gym admins
 * and community moderators, so attaching the colliding board's name, slug and
 * location would hand a non-owner the identity of a board they may not be able
 * to see at all — a private home wall, or one whose location `enrichBoard`
 * masks behind `hideLocation`. Same leak class as the private-gym probe finding
 * in the #4174 round: an error's extensions are a read channel, and they have
 * to respect the same visibility rules the read resolvers do.
 */
function duplicateBoardConfigError(
  existing: DuplicateBoardCandidate,
  { includeIdentity }: { includeIdentity: boolean },
): GraphQLError {
  return new GraphQLError('You already have this board at this location', {
    extensions: includeIdentity
      ? {
          code: 'BOARD_DUPLICATE_CONFIG',
          existingBoardUuid: existing.uuid,
          existingBoardSlug: existing.slug,
          existingBoardName: existing.name,
          existingBoardLocationName: existing.locationName,
          // Web's "go to your board" links to /b/<slug>/<angle>; without the
          // board's own angle it would land on the board type's default.
          existingBoardAngle: existing.angle,
        }
      : { code: 'BOARD_DUPLICATE_CONFIG' },
  });
}

/**
 * Resolve a board ID from user + board config. Used by tick logging on the
 * legacy `/[board_name]/[layout_id]/...` route, which names a configuration
 * rather than a board entity.
 *
 * Set-id equality is settled in JS, not SQL. The stored value keeps the order
 * the board was created with, so a SQL `eq()` called '25,26,27,24' and
 * '24,25,26,27' different boards and the tick was recorded with no board at all.
 *
 * Since #4174 an owner may hold several boards of one configuration, so the pick
 * has to be stable: `asc(id)` means the same tick always lands on the same
 * board, and a climber's history for that wall doesn't split across siblings.
 * Preferring the board the user most recently ticked was considered and left
 * out — it can flip the moment they tick a sibling through the boardUuid route,
 * which is less stable, not more. The session rung in saveTick is the signal
 * that actually knows which wall the climber is on.
 */
export async function resolveBoardFromPath(
  userId: string,
  boardType: string,
  layoutId: number,
  sizeId: number,
  setIds: string,
): Promise<number | null> {
  const candidates = await db
    .select({ id: dbSchema.userBoards.id, setIds: dbSchema.userBoards.setIds })
    .from(dbSchema.userBoards)
    .where(
      and(
        eq(dbSchema.userBoards.ownerId, userId),
        eq(dbSchema.userBoards.boardType, boardType),
        eq(dbSchema.userBoards.layoutId, layoutId),
        eq(dbSchema.userBoards.sizeId, sizeId),
        isNull(dbSchema.userBoards.deletedAt),
      ),
    )
    .orderBy(asc(dbSchema.userBoards.id))
    // One owner's boards of one exact type/layout/size — a handful of rows; the
    // cap is a safety net against a pathological account.
    .limit(100);

  const targetSetIds = normaliseSetIds(setIds);
  return candidates.find((candidate) => normaliseSetIds(candidate.setIds) === targetSetIds)?.id ?? null;
}

type BoardEditExecutor = ModerationExecutor;

/**
 * Whether a user owns or is an admin member of a live gym. Used to authorize
 * editing a board through its linked gym (gym owners/admins may fix the gym's
 * boards) and, on SYSTEM boards only, deleting it.
 */
async function viewerCanAdminGym(gymId: number, userId: string, executor: BoardEditExecutor = db): Promise<boolean> {
  return (await viewerGymManagerRole(gymId, userId, executor)) !== null;
}

/**
 * Who may delete a board (docs/product/gym-board-governance.md, decision 1):
 * - its creator;
 * - the owner or an admin of its live linked gym, on a SYSTEM (synced) board
 *   only. A climber's board at the gym is theirs: staff take it off the
 *   listing with `detachBoardFromGym` instead. Not while the gym is in its
 *   14-day claim probation (docs/product/gym-claims.md): that refusal carries
 *   `GYM_CLAIM_PROBATION`;
 * - a global admin, on any board, probation or not.
 *
 * A non-owner must also be able to read the board: gym management and admin
 * status never reveal a private board by UUID. Returns the role used, which
 * the caller records on a non-owner delete. Callers run it again inside the
 * delete's transaction, against the locked row, so authority revoked while the
 * delete waited is not used.
 *
 * `viewerMayDeleteBoard` is the same rule over pre-loaded authority, for
 * `UserBoard.canDelete`. Change both together.
 * A matching receipt may skip visibility for an already-deleted row only;
 * its current actor authority and claim probation still apply.
 */
export async function requireBoardDeleteAccess(
  userId: string,
  board: Pick<typeof dbSchema.userBoards.$inferSelect, 'uuid' | 'ownerId' | 'gymId'> & { deletedAt?: Date | null },
  executor: BoardEditExecutor = db,
  options: { deletedReceiptReplay?: boolean } = {},
): Promise<BoardModerationActorRole> {
  if (board.ownerId === userId) {
    return 'board_owner';
  }
  const actorRole = await boardDeleteAuthority(userId, board, executor);
  if (!actorRole) {
    throw new Error('Not authorized to delete this board');
  }
  if (
    !(options.deletedReceiptReplay && board.deletedAt != null) &&
    !(await canAccessResource('board', board.uuid, userId, executor))
  ) {
    throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
  }
  return actorRole;
}

async function boardDeleteAuthority(
  userId: string,
  board: Pick<typeof dbSchema.userBoards.$inferSelect, 'ownerId' | 'gymId'>,
  executor: BoardEditExecutor,
): Promise<BoardModerationActorRole | null> {
  if (board.ownerId === SYSTEM_BOARD_OWNER_ID && board.gymId != null) {
    const gymRole = await viewerGymManagerRole(board.gymId, userId, executor);
    if (gymRole) {
      const probationEndsAt = await gymClaimProbationEndsAt(board.gymId, executor);
      if (probationEndsAt === null) {
        return gymRole;
      }
      if (rolesGrantAdmin(await getUserCommunityRoles(userId, executor), null)) {
        return 'global_admin';
      }
      throw gymClaimProbationError(probationEndsAt);
    }
  }
  if (rolesGrantAdmin(await getUserCommunityRoles(userId, executor), null)) {
    return 'global_admin';
  }
  return null;
}

type BoardPermissionFacts = Pick<typeof dbSchema.userBoards.$inferSelect, 'ownerId' | 'gymId' | 'deletedAt'>;

/** `requireBoardDeleteAccess`'s rule for a board the viewer can already read. */
function viewerMayDeleteBoard(
  board: BoardPermissionFacts,
  viewerId: string,
  authority: ViewerGymAuthority,
  viewerRoles: readonly CommunityRoleScope[],
): boolean {
  if (board.deletedAt != null) {
    return false;
  }
  if (board.ownerId === viewerId) {
    return true;
  }
  if (
    board.ownerId === SYSTEM_BOARD_OWNER_ID &&
    board.gymId != null &&
    authority.managedGymIds.has(board.gymId) &&
    !authority.probationGymIds.has(board.gymId)
  ) {
    return true;
  }
  return rolesGrantAdmin(viewerRoles, null);
}

/**
 * Whether the viewer can take this board off its gym's listing: its creator
 * (with `linkBoardToGym`, gym null) or anyone who passes `requireGymEditAccess`
 * for the board's gym (with `detachBoardFromGym`). A synced (SYSTEM) board is
 * deleted, not removed, so only a global admin may remove one; the rule
 * `detachBoardFromGym` enforces.
 */
function viewerMayRemoveBoardFromGym(
  board: BoardPermissionFacts,
  viewerId: string,
  authority: ViewerGymAuthority,
  viewerRoles: readonly CommunityRoleScope[],
): boolean {
  if (board.deletedAt != null || board.gymId == null) {
    return false;
  }
  if (board.ownerId === viewerId) {
    return true;
  }
  if (!authority.editableGymIds.has(board.gymId)) {
    return false;
  }
  return board.ownerId !== SYSTEM_BOARD_OWNER_ID || rolesGrantAdmin(viewerRoles, null);
}

/** The viewer's relationship to each live gym among a set of board links. */
type ViewerGymRow = { id: number; ownerId: string; memberRole: string | null };

type ViewerGymAuthority = {
  /** Live gyms the viewer owns or admins: board edit, and delete of SYSTEM boards. */
  managedGymIds: Set<number>;
  /** Live gyms that pass `requireGymEditAccess` for the viewer: detach. */
  editableGymIds: Set<number>;
  /** Of the managed gyms, those in claim probation: no delete of SYSTEM boards there. */
  probationGymIds: Set<number>;
};

const NO_GYM_AUTHORITY = (): ViewerGymAuthority => ({
  managedGymIds: new Set<number>(),
  editableGymIds: new Set<number>(),
  probationGymIds: new Set<number>(),
});

/** One query: the viewer's ownership and membership role at each live gym. */
async function loadViewerGymRows(
  gymIds: readonly number[],
  viewerId: string,
  executor: BoardEditExecutor = db,
): Promise<ViewerGymRow[]> {
  if (gymIds.length === 0) {
    return [];
  }
  return executor
    .select({ id: dbSchema.gyms.id, ownerId: dbSchema.gyms.ownerId, memberRole: dbSchema.gymMembers.role })
    .from(dbSchema.gyms)
    .leftJoin(
      dbSchema.gymMembers,
      and(eq(dbSchema.gymMembers.gymId, dbSchema.gyms.id), eq(dbSchema.gymMembers.userId, viewerId)),
    )
    .where(and(inArray(dbSchema.gyms.id, [...gymIds]), isNull(dbSchema.gyms.deletedAt)));
}

/**
 * Gym authority for a whole list of boards without a query per row. Mirrors
 * `requireGymEditAccess`: owner, gym admin or editor, or a community admin or
 * leader whose role is global or scoped to a board type live at the gym. The
 * covering-role read runs only for a viewer holding a scoped role.
 */
async function resolveViewerGymAuthority(
  gymRows: readonly ViewerGymRow[],
  viewerId: string,
  viewerRoles: readonly CommunityRoleScope[],
  executor: BoardEditExecutor = db,
): Promise<ViewerGymAuthority> {
  const managedGymIds = new Set<number>();
  const editableGymIds = new Set<number>();
  const liveGymIds = [...new Set(gymRows.map((row) => row.id))];
  for (const row of gymRows) {
    const isOwner = row.ownerId === viewerId;
    if (isOwner || row.memberRole === 'admin') {
      managedGymIds.add(row.id);
    }
    if (isOwner || row.memberRole === 'admin' || row.memberRole === 'editor') {
      editableGymIds.add(row.id);
    }
  }
  // One read for every managed gym, only when the viewer manages any.
  const probationGymIds = new Set((await loadGymClaimProbations([...managedGymIds], executor)).keys());
  if (liveGymIds.length === 0) {
    return { managedGymIds, editableGymIds, probationGymIds };
  }

  if (rolesGrantAdminOrLeader([...viewerRoles], null)) {
    for (const gymId of liveGymIds) {
      editableGymIds.add(gymId);
    }
    return { managedGymIds, editableGymIds, probationGymIds };
  }
  const scopedBoardTypes = [
    ...new Set(
      viewerRoles.flatMap((role) =>
        role.boardType !== null && rolesGrantAdminOrLeader([role], role.boardType) ? [role.boardType] : [],
      ),
    ),
  ];
  if (scopedBoardTypes.length > 0) {
    const coveredGyms = await executor
      .selectDistinct({ gymId: dbSchema.userBoards.gymId })
      .from(dbSchema.userBoards)
      .where(
        and(
          inArray(dbSchema.userBoards.gymId, liveGymIds),
          inArray(dbSchema.userBoards.boardType, scopedBoardTypes),
          isNull(dbSchema.userBoards.deletedAt),
        ),
      );
    for (const { gymId } of coveredGyms) {
      if (gymId != null) {
        editableGymIds.add(gymId);
      }
    }
  }
  return { managedGymIds, editableGymIds, probationGymIds };
}

/**
 * A community admin/leader's edit reach covers public listings and the seeded
 * system catalog — the boards this moderation exists to fix. A stranger's
 * PRIVATE board stays owner-only (and gym-admin-only), so a role can't rewrite
 * someone's private location/serial or flip their privacy flags.
 */
function boardIsRoleEditable(board: { isPublic: boolean; ownerId: string }): boolean {
  return board.isPublic || board.ownerId === SYSTEM_BOARD_OWNER_ID;
}

/**
 * Whether this user may edit a board: the board owner, a community admin/leader
 * for the board's type (public/catalog boards only), or the owner/admin of the
 * board's linked gym.
 *
 * The rule itself, non-throwing. `requireBoardEditAccess` is this plus a throw,
 * so the two cannot drift. `updateClimb` reads it to decide whether somebody who
 * is not a spray climb's setter may still edit it (#5955).
 */
export async function canEditBoard(
  userId: string,
  board: Pick<typeof dbSchema.userBoards.$inferSelect, 'ownerId' | 'isPublic' | 'boardType' | 'gymId'>,
  executor: BoardEditExecutor = db,
): Promise<boolean> {
  if (board.ownerId === userId) {
    return true;
  }
  if (
    boardIsRoleEditable(board) &&
    rolesGrantAdminOrLeader(await getUserCommunityRoles(userId, executor), board.boardType)
  ) {
    return true;
  }
  if (board.gymId != null && (await viewerCanAdminGym(board.gymId, userId, executor))) {
    return true;
  }
  return false;
}

/**
 * Authorize editing a board, by `canEditBoard`'s rule. Throws when it refuses.
 *
 * Exported so the spray wall API uses this rule UNCHANGED rather than growing a
 * second one (epic decision 2026-09-14: ownership grants editing a wall, with no
 * gym-`editor` extension — a gym editor can edit the gym's page and not a wall's
 * holds). Keep it that way: a wall-specific relaxation here would widen every
 * board's edit gate at the same time.
 */
export async function requireBoardEditAccess(
  ctx: ConnectionContext,
  board: typeof dbSchema.userBoards.$inferSelect,
  executor: BoardEditExecutor = db,
): Promise<void> {
  if (await canEditBoard(ctx.userId!, board, executor)) {
    return;
  }
  throw new Error('Not authorized to update this board');
}

/** Batch edit gate for progress polling; missing/revoked boards are omitted. */
export async function filterEditableBoards(
  boards: Array<typeof dbSchema.userBoards.$inferSelect>,
  userId: string,
): Promise<Array<typeof dbSchema.userBoards.$inferSelect>> {
  const nonOwnedBoards = boards.filter((board) => board.ownerId !== userId);
  if (nonOwnedBoards.length === 0) {
    return boards;
  }
  const gymIds = [...new Set(nonOwnedBoards.flatMap((board) => (board.gymId !== null ? [board.gymId] : [])))];
  const [roles, editableGyms] = await Promise.all([
    getUserCommunityRoles(userId),
    gymIds.length > 0
      ? db
          .selectDistinct({ id: dbSchema.gyms.id })
          .from(dbSchema.gyms)
          .leftJoin(
            dbSchema.gymMembers,
            and(
              eq(dbSchema.gymMembers.gymId, dbSchema.gyms.id),
              eq(dbSchema.gymMembers.userId, userId),
              eq(dbSchema.gymMembers.role, 'admin'),
            ),
          )
          .where(
            and(
              inArray(dbSchema.gyms.id, gymIds),
              isNull(dbSchema.gyms.deletedAt),
              or(eq(dbSchema.gyms.ownerId, userId), isNotNull(dbSchema.gymMembers.id)),
            ),
          )
      : Promise.resolve([]),
  ]);
  const editableGymIds = new Set(editableGyms.map((gym) => gym.id));
  return boards.filter(
    (board) =>
      board.ownerId === userId ||
      (boardIsRoleEditable(board) && rolesGrantAdminOrLeader(roles, board.boardType)) ||
      (board.gymId !== null && editableGymIds.has(board.gymId)),
  );
}

/**
 * The single gate for exposing a board's numeric presence-channel id
 * (userBoards.id, the `UserBoard.boardId` field feeding boardNowPlaying). Every
 * surface returning a UserBoard MUST use this.
 *
 * The id is a sequential bigserial, so it opens nothing by itself: each
 * presence read keyed on it takes the no-link reading unless the caller also
 * presents the board's uuid. Exposing it to a viewer who may read the board is
 * what lets that viewer's client reach the board's presence at all, so a board
 * a viewer reached by its link (an Unlisted board saved with `is_public =
 * false` included) exposes it to them. `viewerMayRead` is true on every path
 * that already passed `canAccessResource` for this viewer.
 */
function boardPresenceChannelId(board: { id: number }, viewerMayRead: boolean, canEdit: boolean): number | null {
  return viewerMayRead || canEdit ? board.id : null;
}

/**
 * Follow a merge tombstone to the surviving canonical board.
 *
 * The serial-board dedupe soft-deletes duplicate rows for the same physical
 * wall, stamping the loser's `mergedIntoBoardUuid` with the survivor's uuid.
 * When a lookup lands on such a loser we chase that pointer (≤3 hops, bounded
 * so a cyclic or broken chain can't spin) to the first ACTIVE board and return
 * it, so stale links/bindings resolve to the survivor.
 *
 * An active row is returned unchanged. A plain soft-delete (tombstone null)
 * returns null — ordinary deletions must NOT be resurrected.
 */
async function resolveBoardFollowingMerges(
  boardRow: typeof dbSchema.userBoards.$inferSelect,
): Promise<typeof dbSchema.userBoards.$inferSelect | null> {
  if (!boardRow.deletedAt) {
    return boardRow;
  }
  if (!boardRow.mergedIntoBoardUuid) {
    return null;
  }
  return (await followBoardMergeChain(boardRow.mergedIntoBoardUuid)) ?? null;
}

type BoardRow = typeof dbSchema.userBoards.$inferSelect;

function boardRouteFields(board: BoardRow, gym: ProjectionGym | null, showOwner: boolean, locationName: string | null) {
  return {
    uuid: board.uuid,
    slug: board.slug,
    ownerId: showOwner ? board.ownerId : null,
    boardType: board.boardType,
    layoutId: Number(board.layoutId),
    sizeId: Number(board.sizeId),
    setIds: board.setIds,
    name: board.name,
    description: board.description,
    locationName,
    isPublic: board.isPublic,
    isUnlisted: board.isUnlisted,
    gymIsListed: gym?.isListed ?? null,
    isOwned: board.isOwned,
    angle: Number(board.angle),
    isAngleAdjustable: board.isAngleAdjustable,
  };
}

// Keep richer or unfamiliar selections on full enrichment. GraphQL's resolve
// info supplies schema field names through aliases and fragments.
const BOARD_ROUTE_FIELDS = new Set<string>([
  'uuid',
  'slug',
  'ownerId',
  'boardType',
  'layoutId',
  'sizeId',
  'setIds',
  'name',
  'description',
  'locationName',
  'isPublic',
  'isUnlisted',
  'gymIsListed',
  'isOwned',
  'angle',
  'isAngleAdjustable',
  '__typename',
] satisfies Array<keyof ReturnType<typeof boardRouteFields> | '__typename'>);

async function projectBoardRoute(board: BoardRow, viewerId: string | undefined, selected: ReadonlySet<string>) {
  const wantsLocation = selected.has('locationName');
  const [gym, showLocation, showOwner] = await Promise.all([
    wantsLocation || selected.has('gymIsListed') ? loadProjectionGym(board.gymId) : null,
    wantsLocation && canViewResourceLocation(board.uuid, viewerId),
    selected.has('ownerId') && canViewActivityIdentity(board.ownerId, viewerId),
  ]);
  const locationName = wantsLocation ? projectBoardLocation(board, gym, showLocation).locationName : null;
  return boardRouteFields(board, gym, showOwner, locationName);
}

/**
 * Enrich a board row with computed fields (counts, names, follow status). The
 * caller has already checked the viewer may read the board.
 */
export async function enrichBoard(
  board: typeof dbSchema.userBoards.$inferSelect,
  authenticatedUserId?: string,
  distanceMeters?: number | null,
) {
  // Run all independent queries in parallel to avoid N+1 per board
  const [
    ownerResult,
    tickStatsResult,
    followerStatsResult,
    commentStatsResult,
    followCheckResult,
    gymInfoResult,
    viewerRoles,
    viewerGymRows,
    pinResult,
  ] = await Promise.all([
    // Get owner profile
    db
      .select({
        name: dbSchema.users.name,
        image: dbSchema.users.image,
        displayName: dbSchema.userProfiles.displayName,
        avatarUrl: dbSchema.userProfiles.avatarUrl,
      })
      .from(dbSchema.users)
      .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
      .where(eq(dbSchema.users.id, board.ownerId))
      .limit(1),

    // Count total ascents and unique climbers
    db
      .select({
        totalAscents: count(),
        uniqueClimbers: sql<number>`COUNT(DISTINCT ${dbSchema.boardseshTicks.userId})`,
      })
      .from(dbSchema.boardseshTicks)
      .where(
        and(
          eq(dbSchema.boardseshTicks.boardId, board.id),
          or(eq(dbSchema.boardseshTicks.status, 'flash'), eq(dbSchema.boardseshTicks.status, 'send')),
        ),
      ),

    // Count followers
    db.select({ count: count() }).from(dbSchema.boardFollows).where(eq(dbSchema.boardFollows.boardUuid, board.uuid)),

    // Count comments
    db
      .select({ count: count() })
      .from(dbSchema.comments)
      .where(
        and(
          eq(dbSchema.comments.entityType, 'board'),
          eq(dbSchema.comments.entityId, board.uuid),
          isNull(dbSchema.comments.deletedAt),
          commentPrivacyCondition(authenticatedUserId),
        ),
      ),

    // Check if authenticated user follows this board
    authenticatedUserId
      ? db
          .select({ count: count() })
          .from(dbSchema.boardFollows)
          .where(
            and(eq(dbSchema.boardFollows.userId, authenticatedUserId), eq(dbSchema.boardFollows.boardUuid, board.uuid)),
          )
      : Promise.resolve([]),

    // The board's gym: its link, and the place a viewer the board's own
    // location is hidden from sees instead when the gym is public.
    loadProjectionGym(board.gymId),

    // The viewer's community roles (edit, delete and covering-role checks)
    authenticatedUserId ? getUserCommunityRoles(authenticatedUserId) : Promise.resolve([]),

    // The viewer's standing at the board's linked gym
    authenticatedUserId && board.gymId != null
      ? loadViewerGymRows([board.gymId], authenticatedUserId)
      : Promise.resolve([]),

    // Whether the viewer pinned this board.
    authenticatedUserId
      ? db
          .select({ id: dbSchema.userBoardActivity.id })
          .from(dbSchema.userBoardActivity)
          .where(
            and(
              eq(dbSchema.userBoardActivity.boardUuid, board.uuid),
              eq(dbSchema.userBoardActivity.userId, authenticatedUserId),
              isNotNull(dbSchema.userBoardActivity.pinnedAt),
            ),
          )
          .limit(1)
      : Promise.resolve([]),
  ]);

  const [showLocation, showOwner] = await Promise.all([
    canViewResourceLocation(board.uuid, authenticatedUserId),
    canViewActivityIdentity(board.ownerId, authenticatedUserId),
  ]);
  const ownerInfo = ownerResult[0];
  const tickStats = tickStatsResult[0];
  const followerStats = followerStatsResult[0];
  const commentStats = commentStatsResult[0];
  const isFollowedByMe = Number(followCheckResult[0]?.count || 0) > 0;
  const location = projectBoardLocation(board, gymInfoResult, showLocation);
  const gymAuthority = authenticatedUserId
    ? await resolveViewerGymAuthority(viewerGymRows, authenticatedUserId, viewerRoles)
    : NO_GYM_AUTHORITY();
  const canEdit = authenticatedUserId
    ? board.ownerId === authenticatedUserId ||
      (rolesGrantAdminOrLeader(viewerRoles, board.boardType) && boardIsRoleEditable(board)) ||
      (board.gymId != null && gymAuthority.managedGymIds.has(board.gymId))
    : false;
  // The delete gate's read check is `canAccessResource`. Callers let this
  // viewer read the row through `canAccessBoard`, which also admits a member of
  // a live session on a home wall, so a non-owner the rule admits (gym staff on
  // a synced board, a global admin) takes that check too: one query, only then.
  const canDelete =
    authenticatedUserId != null &&
    viewerMayDeleteBoard(board, authenticatedUserId, gymAuthority, viewerRoles) &&
    (board.ownerId === authenticatedUserId || (await canAccessResource('board', board.uuid, authenticatedUserId)));
  const canRemoveFromGym = authenticatedUserId
    ? viewerMayRemoveBoardFromGym(board, authenticatedUserId, gymAuthority, viewerRoles)
    : false;

  const sprayImport =
    canEdit && isSprayBoardType(board.boardType)
      ? ((await readSprayWallImportProgress(db, [board.uuid]))[0] ?? null)
      : null;
  // Waiting reports the viewer can act on, and whether they reported it
  // (docs/product/directory-reports.md).
  const reportFlags = (await loadBoardReportFlags([board], authenticatedUserId, viewerRoles)).get(board.id);

  return {
    sprayImport,
    ...boardRouteFields(board, gymInfoResult, showOwner, location.locationName),
    ownerDisplayName: showOwner ? ownerInfo?.displayName || ownerInfo?.name || undefined : undefined,
    ownerAvatarUrl: showOwner ? ownerInfo?.avatarUrl || ownerInfo?.image || undefined : undefined,
    latitude: location.latitude,
    longitude: location.longitude,
    hideLocation: board.hideLocation,
    hasLeds: board.hasLeds,
    litByWallDevice: board.litByWallDevice,
    createdAt: board.createdAt.toISOString(),
    // Computed name fields (TODO: resolve from board-specific layout/size/set tables if needed)
    layoutName: null,
    sizeName: null,
    sizeDescription: null,
    setNames: null,
    totalAscents: Number(tickStats?.totalAscents || 0),
    uniqueClimbers: Number(tickStats?.uniqueClimbers || 0),
    followerCount: Number(followerStats?.count || 0),
    commentCount: Number(commentStats?.count || 0),
    isFollowedByMe,
    gymId: location.gymId,
    // Every caller gated this row on `canAccessResource` before enriching it.
    boardId: boardPresenceChannelId(board, true, canEdit),
    gymUuid: location.gymUuid,
    gymName: location.gymName,
    // A distance is measured from the board's own coordinates, so it goes only
    // where those may.
    distanceMeters: location.source === 'own' ? (distanceMeters ?? null) : null,
    serialNumber: board.serialNumber ?? null,
    timerName: board.timerName ?? null,
    canEdit,
    canDelete,
    canRemoveFromGym,
    isPinnedByMe: pinResult.length > 0,
    openReportCount: reportFlags?.openReportCount ?? null,
    viewerHasOpenReport: reportFlags?.viewerHasOpenReport ?? null,
  };
}

/**
 * Batch-enrich multiple boards with computed fields using 6 total queries
 * instead of 6 per board. Used by list endpoints to avoid N+1. Exported so the
 * kiosk resolver resolves slot boards through the exact same `boardId` gate as
 * every other board read (public or viewer-can-edit → id, else null).
 */
export async function enrichBoards(
  boards: Array<{ board: typeof dbSchema.userBoards.$inferSelect; distanceMeters?: number | null }>,
  authenticatedUserId?: string,
  options: {
    allowUnlistedLink?: boolean;
    /**
     * Who the ACCESS filter reads as, when that differs from the viewer: a wall
     * device's key reads its owner's private board (`readViewerIdForBoard`), yet
     * every viewer-projected field below (canEdit, follows, pins, location,
     * owner identity, spray import) stays on `authenticatedUserId`. Defaults to
     * `authenticatedUserId`.
     */
    accessUserId?: string;
  } = {},
) {
  const checkAccess = options.allowUnlistedLink === false ? canAccessResourceWithoutLink : canAccessResource;
  const accessUserId = options.accessUserId ?? authenticatedUserId;
  const access = await Promise.all(boards.map(({ board }) => checkAccess('board', board.uuid, accessUserId)));
  boards = boards.filter((_, index) => access[index]);
  if (boards.length === 0) {
    return [];
  }

  const boardIds = boards.map((b) => b.board.id);
  const boardUuids = boards.map((b) => b.board.uuid);
  const ownerIds = [...new Set(boards.map((b) => b.board.ownerId))];
  const gymIds = [...new Set(boards.map((b) => b.board.gymId).filter((id): id is number => id != null))];

  const [ownerRows, tickRows, followerRows, commentRows, followRows, gymRows, viewerRoles, viewerGymRows, pinRows] =
    await Promise.all([
      // Batch owner profiles
      db
        .select({
          userId: dbSchema.users.id,
          name: dbSchema.users.name,
          image: dbSchema.users.image,
          displayName: dbSchema.userProfiles.displayName,
          avatarUrl: dbSchema.userProfiles.avatarUrl,
        })
        .from(dbSchema.users)
        .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
        .where(inArray(dbSchema.users.id, ownerIds)),

      // Batch tick stats per board
      db
        .select({
          boardId: dbSchema.boardseshTicks.boardId,
          totalAscents: count(),
          uniqueClimbers: sql<number>`COUNT(DISTINCT ${dbSchema.boardseshTicks.userId})`,
        })
        .from(dbSchema.boardseshTicks)
        .where(
          and(
            inArray(dbSchema.boardseshTicks.boardId, boardIds),
            or(eq(dbSchema.boardseshTicks.status, 'flash'), eq(dbSchema.boardseshTicks.status, 'send')),
          ),
        )
        .groupBy(dbSchema.boardseshTicks.boardId),

      // Batch follower counts per board
      db
        .select({
          boardUuid: dbSchema.boardFollows.boardUuid,
          count: count(),
        })
        .from(dbSchema.boardFollows)
        .where(inArray(dbSchema.boardFollows.boardUuid, boardUuids))
        .groupBy(dbSchema.boardFollows.boardUuid),

      // Batch comment counts per board
      db
        .select({
          entityId: dbSchema.comments.entityId,
          count: count(),
        })
        .from(dbSchema.comments)
        .where(
          and(
            eq(dbSchema.comments.entityType, 'board'),
            inArray(dbSchema.comments.entityId, boardUuids),
            isNull(dbSchema.comments.deletedAt),
            commentPrivacyCondition(authenticatedUserId),
          ),
        )
        .groupBy(dbSchema.comments.entityId),

      // Batch follow status for authenticated user
      authenticatedUserId
        ? db
            .select({ boardUuid: dbSchema.boardFollows.boardUuid })
            .from(dbSchema.boardFollows)
            .where(
              and(
                eq(dbSchema.boardFollows.userId, authenticatedUserId),
                inArray(dbSchema.boardFollows.boardUuid, boardUuids),
              ),
            )
        : Promise.resolve([]),

      // Batch gym info: the link, and the place shown instead of a hidden one.
      loadProjectionGyms(gymIds),

      // Viewer's community roles — fetched once, applied per board by board type
      authenticatedUserId ? getUserCommunityRoles(authenticatedUserId) : Promise.resolve([]),

      // The viewer's standing at every referenced live gym: one query.
      authenticatedUserId ? loadViewerGymRows(gymIds, authenticatedUserId) : Promise.resolve([]),

      // Boards the viewer has pinned. Kept here rather than joined into each
      // caller's query so every surface that returns a UserBoard reports the
      // pin, not just myBoards.
      authenticatedUserId
        ? db
            .select({ boardUuid: dbSchema.userBoardActivity.boardUuid })
            .from(dbSchema.userBoardActivity)
            .where(
              and(
                inArray(dbSchema.userBoardActivity.boardUuid, boardUuids),
                eq(dbSchema.userBoardActivity.userId, authenticatedUserId),
                isNotNull(dbSchema.userBoardActivity.pinnedAt),
              ),
            )
        : Promise.resolve([]),
    ]);

  // Index results for O(1) lookups
  const ownerMap = new Map(ownerRows.map((r) => [r.userId, r]));
  const tickMap = new Map(tickRows.map((r) => [r.boardId, r]));
  const followerMap = new Map(followerRows.map((r) => [r.boardUuid, Number(r.count)]));
  const commentMap = new Map(commentRows.map((r) => [r.entityId, Number(r.count)]));
  const followedSet = new Set(followRows.map((r) => r.boardUuid));
  const pinnedSet = new Set(pinRows.map((r) => r.boardUuid));
  const gymMap = gymRows;
  // Managed gyms grant board edit (and delete of SYSTEM boards); editable gyms
  // grant removing a board from the listing.
  const gymAuthority = authenticatedUserId
    ? await resolveViewerGymAuthority(viewerGymRows, authenticatedUserId, viewerRoles)
    : NO_GYM_AUTHORITY();
  const boardEditGymIds = gymAuthority.managedGymIds;

  const editableSprayWallUuids = authenticatedUserId
    ? boards
        .filter(
          ({ board }) =>
            isSprayBoardType(board.boardType) &&
            (board.ownerId === authenticatedUserId ||
              (rolesGrantAdminOrLeader(viewerRoles, board.boardType) && boardIsRoleEditable(board)) ||
              (board.gymId != null && boardEditGymIds.has(board.gymId))),
        )
        .map(({ board }) => board.uuid)
    : [];
  const sprayImportByWall = new Map(
    (await readSprayWallImportProgress(db, editableSprayWallUuids)).map((progress) => [progress.wallUuid, progress]),
  );
  // Waiting reports the viewer can act on, for every board in two reads.
  const reportFlagsByBoard = await loadBoardReportFlags(
    boards.map(({ board }) => board),
    authenticatedUserId,
    viewerRoles,
  );

  return Promise.all(
    boards.map(async ({ board, distanceMeters }) => {
      const [showLocation, showOwner] = await Promise.all([
        canViewResourceLocation(board.uuid, authenticatedUserId),
        canViewActivityIdentity(board.ownerId, authenticatedUserId),
      ]);
      const owner = ownerMap.get(board.ownerId);
      const ticks = tickMap.get(board.id);
      const location = projectBoardLocation(board, board.gymId ? gymMap.get(board.gymId) : null, showLocation);
      const canEdit = authenticatedUserId
        ? board.ownerId === authenticatedUserId ||
          (rolesGrantAdminOrLeader(viewerRoles, board.boardType) && boardIsRoleEditable(board)) ||
          (board.gymId != null && boardEditGymIds.has(board.gymId))
        : false;
      // `boards` passed the access filter above, so the delete gate's read
      // check holds already, unless that filter read as someone else (a wall
      // device's owner): then only the viewer's own board counts.
      const canDelete =
        authenticatedUserId && (accessUserId === authenticatedUserId || board.ownerId === authenticatedUserId)
          ? viewerMayDeleteBoard(board, authenticatedUserId, gymAuthority, viewerRoles)
          : false;
      const canRemoveFromGym = authenticatedUserId
        ? viewerMayRemoveBoardFromGym(board, authenticatedUserId, gymAuthority, viewerRoles)
        : false;

      return {
        sprayImport: canEdit ? (sprayImportByWall.get(board.uuid) ?? null) : null,
        uuid: board.uuid,
        slug: board.slug,
        ownerId: showOwner ? board.ownerId : null,
        ownerDisplayName: showOwner ? owner?.displayName || owner?.name || undefined : undefined,
        ownerAvatarUrl: showOwner ? owner?.avatarUrl || owner?.image || undefined : undefined,
        boardType: board.boardType,
        layoutId: Number(board.layoutId),
        sizeId: Number(board.sizeId),
        setIds: board.setIds,
        name: board.name,
        description: board.description,
        locationName: location.locationName,
        latitude: location.latitude,
        longitude: location.longitude,
        isPublic: board.isPublic,
        isUnlisted: board.isUnlisted,
        hideLocation: board.hideLocation,
        isOwned: board.isOwned,
        angle: Number(board.angle),
        isAngleAdjustable: board.isAngleAdjustable,
        hasLeds: board.hasLeds,
        litByWallDevice: board.litByWallDevice,
        createdAt: board.createdAt.toISOString(),
        layoutName: null,
        sizeName: null,
        sizeDescription: null,
        setNames: null,
        totalAscents: Number(ticks?.totalAscents || 0),
        uniqueClimbers: Number(ticks?.uniqueClimbers || 0),
        followerCount: followerMap.get(board.uuid) || 0,
        commentCount: commentMap.get(board.uuid) || 0,
        isFollowedByMe: followedSet.has(board.uuid),
        gymId: location.gymId,
        // `boards` was filtered on `canAccessResource` at the top of this function.
        boardId: boardPresenceChannelId(board, true, canEdit),
        gymUuid: location.gymUuid,
        gymName: location.gymName,
        gymIsListed: board.gymId ? (gymMap.get(board.gymId)?.isListed ?? null) : null,
        // Measured from the board's own coordinates: only where those may go.
        distanceMeters: location.source === 'own' ? (distanceMeters ?? null) : null,
        serialNumber: board.serialNumber ?? null,
        timerName: board.timerName ?? null,
        canEdit,
        canDelete,
        canRemoveFromGym,
        isPinnedByMe: pinnedSet.has(board.uuid),
        openReportCount: reportFlagsByBoard.get(board.id)?.openReportCount ?? null,
        viewerHasOpenReport: reportFlagsByBoard.get(board.id)?.viewerHasOpenReport ?? null,
      };
    }),
  );
}

/** The serial is observed hardware, not a capability to hidden board metadata. */
async function projectAnonymousSerialBoards(boards: Array<typeof dbSchema.userBoards.$inferSelect>) {
  const nameable = await Promise.all(boards.map((board) => canAccessResourceWithoutLink('board', board.uuid, null)));
  const locationVisible = await Promise.all(
    boards.map(async (board, boardIndex) => (nameable[boardIndex] ? canViewResourceLocation(board.uuid, null) : false)),
  );
  const projectionGyms = await loadProjectionGyms(boards.map((board) => board.gymId));
  return boards.map((board, boardIndex) => {
    const canName = nameable[boardIndex];
    return {
      // A controller serial is geometry, never an Unlisted link capability.
      uuid: canName ? board.uuid : '',
      slug: canName ? board.slug : '',
      ownerId: '',
      ownerDisplayName: null,
      ownerAvatarUrl: null,
      boardType: board.boardType,
      layoutId: Number(board.layoutId),
      sizeId: Number(board.sizeId),
      setIds: board.setIds,
      name: canName ? board.name : board.boardType,
      description: canName ? board.description : null,
      // The board's own name when its location is shown, else a public gym's.
      locationName: canName
        ? projectBoardLocation(board, board.gymId ? projectionGyms.get(board.gymId) : null, locationVisible[boardIndex])
            .locationName
        : null,
      latitude: null,
      longitude: null,
      isPublic: board.isPublic,
      isUnlisted: board.isUnlisted,
      hideLocation: board.hideLocation,
      isOwned: false,
      angle: Number(board.angle),
      isAngleAdjustable: board.isAngleAdjustable,
      hasLeds: board.hasLeds,
      litByWallDevice: board.litByWallDevice,
      createdAt: board.createdAt.toISOString(),
      layoutName: null,
      sizeName: null,
      sizeDescription: null,
      setNames: null,
      totalAscents: 0,
      uniqueClimbers: 0,
      followerCount: 0,
      commentCount: 0,
      isFollowedByMe: false,
      gymId: null,
      // Anonymous caller: a serial is not the board's link, so only a
      // listed public board exposes its channel here.
      boardId: boardPresenceChannelId(board, canName, false),
      gymUuid: null,
      gymName: null,
      distanceMeters: null,
      serialNumber: board.serialNumber ?? null,
      timerName: null,
      canEdit: false,
      canDelete: false,
      canRemoveFromGym: false,
      // Anonymous caller: no identity, so nothing can be pinned.
      isPinnedByMe: false,
    };
  });
}

// ============================================
// Queries
// ============================================

/**
 * Which of a gym's boards a viewer may see listed, shared by `gymBoards` and the
 * gym share card so a card can never name a board the gym page would not.
 * The caller adds which gym.
 */
function gymBoardListingConditions(viewerId: string | undefined, canEdit: boolean): SQL[] {
  const conditions: SQL[] = [
    isNull(dbSchema.userBoards.deletedAt),
    // Enumerating a gym is not possession of each unlisted board's link.
    // Board owners and explicit grants still pass this independent gate.
    resourceAccessCondition('board', dbSchema.userBoards.uuid, viewerId, { allowUnlistedLink: false }),
    // A spray wall with nothing published yet is a board nobody can climb on —
    // not even for the gym's admins, who do see the private rows below. Its
    // owner sees it, so they can go and finish it (SW-14).
    listableSprayWallCondition(viewerId),
  ];
  // Non-editors (including anonymous) only see the gym's publicly LISTED
  // boards — isPublic AND NOT isUnlisted, mirroring searchBoards (unlisted =
  // reachable by direct link only, never enumerated). The leaderboard embed
  // relies on this to enumerate boards without auth.
  if (!canEdit) {
    conditions.push(eq(dbSchema.userBoards.isPublic, true));
    conditions.push(eq(dbSchema.userBoards.isUnlisted, false));
  }
  return conditions;
}

/** Most distinct (type, angle) pairs a gym card reads. More than a card could name. */
const GYM_CARD_BOARD_VARIANTS_LIMIT = 40;

/**
 * The boards a stranger can see at this gym, as distinct (type, angle) pairs. What
 * `gymBoards` lists anonymously, without its rate-limit bucket or board enrichment.
 */
export async function readGymBoardsForStranger(gymUuid: string): Promise<{ boardType: string; angle: number }[]> {
  return db
    .selectDistinct({ boardType: dbSchema.userBoards.boardType, angle: dbSchema.userBoards.angle })
    .from(dbSchema.userBoards)
    .innerJoin(dbSchema.gyms, eq(dbSchema.gyms.id, dbSchema.userBoards.gymId))
    .where(and(eq(dbSchema.gyms.uuid, gymUuid), ...gymBoardListingConditions(undefined, false)))
    .orderBy(dbSchema.userBoards.boardType, dbSchema.userBoards.angle)
    .limit(GYM_CARD_BOARD_VARIANTS_LIMIT);
}

/** Shared search predicates keep the public directory and app search in sync. */
async function searchBoardPage(
  validatedInput: z.infer<typeof SearchBoardsInputSchema>,
  ctx: Pick<ConnectionContext, 'userId' | 'isAuthenticated'>,
) {
  const { query, boardType, boardTypes, layoutIds, sizeIds, angles, latitude, longitude, radiusKm } = validatedInput;
  const limit = validatedInput.limit ?? 20;
  const offset = validatedInput.offset ?? 0;
  const useProximity = latitude !== undefined && longitude !== undefined;

  if (useProximity) {
    // PostGIS proximity search path using Drizzle query builder
    const radiusMeters = (radiusKm ?? 1) * 1000;
    const lon = Number(longitude);
    const lat = Number(latitude);

    const userPoint = sql`ST_MakePoint(${lon}, ${lat})::geography`;
    // "location" is a PostGIS geography column added via raw migration, not in the Drizzle schema
    const locationCol = sql`${dbSchema.userBoards}.location`;
    const distanceMeters = sql<number>`ST_Distance(${locationCol}, ${userPoint})`.as('distance_meters');

    // Build shared WHERE conditions
    const conditions = [
      eq(dbSchema.userBoards.isPublic, true),
      boardGymListedCondition(dbSchema.userBoards.gymId),
      resourceAccessCondition('board', dbSchema.userBoards.uuid, ctx.userId),
      eq(dbSchema.userBoards.isUnlisted, false),
      isNull(dbSchema.userBoards.deletedAt),
      // A wall can carry `is_public` before it has a published photo — the flag
      // and the first publish are two separate moments — and search must not
      // offer a board with no holds on it (SW-14).
      listableSprayWallCondition(ctx.isAuthenticated ? ctx.userId : undefined),
      sql`${locationCol} IS NOT NULL`,
      sql`ST_DWithin(${locationCol}, ${userPoint}, ${radiusMeters})`,
      resourceLocationCondition(dbSchema.userBoards.uuid, ctx.userId),
    ];

    if (boardType) {
      conditions.push(eq(dbSchema.userBoards.boardType, boardType));
    }
    if (boardTypes && boardTypes.length > 0) {
      conditions.push(inArray(dbSchema.userBoards.boardType, boardTypes));
    }
    if (layoutIds && layoutIds.length > 0) {
      conditions.push(inArray(dbSchema.userBoards.layoutId, layoutIds));
    }
    if (sizeIds && sizeIds.length > 0) {
      conditions.push(inArray(dbSchema.userBoards.sizeId, sizeIds));
    }
    if (angles && angles.length > 0) {
      conditions.push(inArray(dbSchema.userBoards.angle, angles));
    }
    if (query) {
      const escapedQuery = query.replace(/[%_\\]/g, '\\$&');
      conditions.push(
        or(
          ilike(dbSchema.userBoards.name, `%${escapedQuery}%`),
          and(
            resourceLocationCondition(dbSchema.userBoards.uuid, ctx.userId),
            ilike(dbSchema.userBoards.locationName, `%${escapedQuery}%`),
          ),
        )!,
      );
    }

    const whereClause = and(...conditions);

    const [countResult] = await db.select({ count: count() }).from(dbSchema.userBoards).where(whereClause);

    const totalCount = Number(countResult?.count || 0);

    const boards = await db
      .select({
        board: dbSchema.userBoards,
        distanceMeters,
      })
      .from(dbSchema.userBoards)
      .where(whereClause)
      // id: total order for OFFSET paging
      .orderBy(sql`distance_meters ASC`, asc(dbSchema.userBoards.id))
      .limit(limit)
      .offset(offset);

    const enrichedBoards = await enrichBoards(
      boards.map(({ board, distanceMeters: dist }) => ({ board, distanceMeters: dist })),
      ctx.isAuthenticated ? ctx.userId : undefined,
    );

    return {
      boards: enrichedBoards,
      totalCount,
      hasMore: offset + enrichedBoards.length < totalCount,
    };
  }

  // Text-only search path (no proximity)
  const conditions = [
    eq(dbSchema.userBoards.isPublic, true),
    boardGymListedCondition(dbSchema.userBoards.gymId),
    resourceAccessCondition('board', dbSchema.userBoards.uuid, ctx.userId),
    eq(dbSchema.userBoards.isUnlisted, false),
    isNull(dbSchema.userBoards.deletedAt),
    // Same rule as the proximity path above: a public wall with nothing
    // published is not a result (SW-14).
    listableSprayWallCondition(ctx.isAuthenticated ? ctx.userId : undefined),
  ];

  if (boardType) {
    conditions.push(eq(dbSchema.userBoards.boardType, boardType));
  }

  if (boardTypes && boardTypes.length > 0) {
    conditions.push(inArray(dbSchema.userBoards.boardType, boardTypes));
  }

  if (layoutIds && layoutIds.length > 0) {
    conditions.push(inArray(dbSchema.userBoards.layoutId, layoutIds));
  }

  if (sizeIds && sizeIds.length > 0) {
    conditions.push(inArray(dbSchema.userBoards.sizeId, sizeIds));
  }

  if (angles && angles.length > 0) {
    conditions.push(inArray(dbSchema.userBoards.angle, angles));
  }

  if (query) {
    // Escape SQL LIKE wildcards to prevent wildcard injection
    const escapedQuery = query.replace(/[%_\\]/g, '\\$&');
    conditions.push(
      or(
        ilike(dbSchema.userBoards.name, `%${escapedQuery}%`),
        and(
          resourceLocationCondition(dbSchema.userBoards.uuid, ctx.userId),
          ilike(dbSchema.userBoards.locationName, `%${escapedQuery}%`),
        ),
      )!,
    );
  }

  const whereClause = and(...conditions);

  const [countResult] = await db.select({ count: count() }).from(dbSchema.userBoards).where(whereClause);

  const totalCount = Number(countResult?.count || 0);

  const boards = await db
    .select()
    .from(dbSchema.userBoards)
    .where(whereClause)
    // id: total order for OFFSET paging
    .orderBy(desc(dbSchema.userBoards.createdAt), asc(dbSchema.userBoards.id))
    .limit(limit)
    .offset(offset);

  const enrichedBoards = await enrichBoards(
    boards.map((b) => ({ board: b })),
    ctx.isAuthenticated ? ctx.userId : undefined,
  );

  return {
    boards: enrichedBoards,
    totalCount,
    hasMore: offset + boards.length < totalCount,
  };
}

async function canReadBoardBySlug(
  board: BoardRow,
  slugIsLink: boolean,
  wallUuid: string | null | undefined,
  viewerId: string | undefined,
): Promise<boolean> {
  if (!isSprayBoardType(board.boardType)) {
    return canAccessBoard(board.uuid, viewerId, slugIsLink ? board.uuid : null);
  }
  if (wallUuid === board.uuid) {
    return (
      (await sprayBoardRowIsReadable(board, viewerId, 'capability')) && canAccessResource('board', board.uuid, viewerId)
    );
  }
  // The spray wall's slug alone takes the wall's enumerable rule and the
  // no-link reading, behind the legacy anonymous mask.
  if (!viewerId && !isRowAnonReadable(board)) {
    return false;
  }
  return (
    (await sprayBoardRowIsReadable(board, viewerId, 'enumerable')) &&
    canAccessResourceWithoutLink('board', board.uuid, viewerId)
  );
}

type BoardSlugArgs = { slug: string; wallUuid?: string | null };
type EnrichedBoard = Awaited<ReturnType<typeof enrichBoard>>;

// Direct callers omit resolve info and get the full enrichment.
function boardBySlug(parent: unknown, args: BoardSlugArgs, ctx: ConnectionContext): Promise<EnrichedBoard | null>;
function boardBySlug(
  parent: unknown,
  args: BoardSlugArgs,
  ctx: ConnectionContext,
  info: GraphQLResolveInfo,
): Promise<EnrichedBoard | ReturnType<typeof boardRouteFields> | null>;
async function boardBySlug(
  _: unknown,
  { slug, wallUuid }: BoardSlugArgs,
  ctx: ConnectionContext,
  info?: GraphQLResolveInfo,
) {
  const startedAt = performance.now();
  const viewerId = ctx.isAuthenticated ? ctx.userId : undefined;
  const selected = selectedFieldNames(info);
  const routeOnly = selected !== null && [...selected].every((field) => BOARD_ROUTE_FIELDS.has(field));
  let accessStartedAt: number | undefined;
  let projectionStartedAt: number | undefined;
  let failed = false;
  try {
    const resolved = await resolveBoardLinkBySlug(slug);
    if (!resolved) {
      return null;
    }

    accessStartedAt = performance.now();
    const { board, slugIsLink } = resolved;
    if (!(await canReadBoardBySlug(board, slugIsLink, wallUuid, viewerId))) {
      return null;
    }

    projectionStartedAt = performance.now();
    return await (routeOnly ? projectBoardRoute(board, viewerId, selected) : enrichBoard(board, viewerId));
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    const finishedAt = performance.now();
    logSlowRead('boardBySlug', startedAt, {
      projection: routeOnly ? 'route' : 'full',
      lookupMs: Math.round((accessStartedAt ?? finishedAt) - startedAt),
      accessMs:
        accessStartedAt === undefined ? undefined : Math.round((projectionStartedAt ?? finishedAt) - accessStartedAt),
      projectionMs: projectionStartedAt === undefined ? undefined : Math.round(finishedAt - projectionStartedAt),
      failed,
    });
  }
}

export const socialBoardQueries = {
  /**
   * Get a board by UUID.
   *
   * The uuid is the board's link, so the board's policy decides with the link
   * reading (`canAccessResource`): Public and Unlisted open for anyone holding
   * it, signed in or not; Followers and Invite-only need the viewer's standing.
   * A board the viewer may not read is `null` — the exact same response as a
   * board that doesn't exist, so a uuid holder can't confirm one exists. That
   * closes the kiosk dereference: a kiosk's `layout` JSON deliberately carries
   * slot boardUuids, and those must not resolve to a private board's name.
   *
   * A merged-away uuid redirects to its survivor, and stays a link only when one
   * owner holds both boards; otherwise the survivor gets the no-link reading.
   */
  board: async (_: unknown, { boardUuid }: { boardUuid: string }, ctx: ConnectionContext) => {
    validateInput(UUIDSchema, boardUuid, 'boardUuid');

    // Look up WITHOUT the deletedAt filter so a merged-away loser is still
    // visible here — we then follow its tombstone to the survivor. A plain
    // soft-delete (no tombstone) resolves to null, as before.
    const [board] = await db.select().from(dbSchema.userBoards).where(eq(dbSchema.userBoards.uuid, boardUuid)).limit(1);

    if (!board) {
      return null;
    }
    const canonical = board.deletedAt ? await resolveBoardFollowingMerges(board) : board;
    if (!canonical) {
      return null;
    }
    const uuidIsLink = !board.deletedAt || board.ownerId === canonical.ownerId;
    const viewerId = ctx.isAuthenticated ? ctx.userId : undefined;
    // Gate before enrichment so a masked read never runs the owner/count/follow
    // lookups for a board it isn't allowed to see.
    //
    // A spray wall also takes the wall's own rule. One rule per key: a uuid is a
    // capability whether or not you are signed in, so an UNLISTED wall opens for
    // an anonymous caller too (122 unguessable bits, the same wall
    // `sprayWall(uuid)` hands them), and a PRIVATE wall stays with its owner.
    if (isSprayBoardType(canonical.boardType) && !(await sprayBoardRowIsReadable(canonical, viewerId, 'capability'))) {
      return null;
    }
    if (!(await canAccessBoard(canonical.uuid, viewerId, uuidIsLink ? canonical.uuid : null))) {
      return null;
    }
    return enrichBoard(canonical, viewerId);
  },

  /**
   * Get a board by slug (for URL routing).
   *
   * A home board's `/b/<slug>` path is its link, read the same way as
   * `board(boardUuid)`: Public and Unlisted open for anyone holding it, signed
   * in or not, and Followers and Invite-only need the viewer's standing. The
   * slug is derived from the board's name, so Unlisted means "not listed", not
   * "secret". A slug reached through a merge tombstone is the link only when
   * one owner holds both boards (see `resolveBoardLinkBySlug`); a reused slug
   * never opens another owner's Unlisted board.
   *
   * `wallUuid` is a spray wall's share link (`/b/{slug}/...?wall=<uuid>`). The
   * slug alone is a guess, so it never opens an unlisted wall; the uuid is the
   * capability `sprayWall(uuid)` and `board(boardUuid)` already honour. It counts
   * only when it is the uuid of the row the slug resolved to. Without that
   * pairing, one leaked uuid would open every wall behind any slug. Then the wall
   * takes the `'capability'` rule, exactly as `board(boardUuid)` would: unlisted
   * and not hidden opens for anyone, private stays with its owner and gym. A
   * wrong uuid is ignored rather than refused, so the answer is the same as a
   * request without one and says nothing about which slugs are unlisted walls.
   */
  boardBySlug,

  /**
   * A gym's linked, non-deleted boards, viewer-scoped. Editors of the gym (owner,
   * gym admin/editor, or a covering community admin/leader) see every linked
   * board; everyone else — including anonymous callers — sees only publicly
   * listed boards (isPublic AND NOT isUnlisted, matching searchBoards' discovery
   * convention: unlisted = link-only, never enumerated). A missing gym, or a
   * private gym seen by a non-editor, is masked as NOT_FOUND. Auth-optional and
   * rate-limited like the other anon board reads; the leaderboard embed reuses
   * it without any auth. Boards are ordered by name, then createdAt and uuid, so
   * the walls a gym names identically keep a fixed position between refetches.
   * Populates each board's `boardId` (presence channel) via the shared
   * enrichBoards visibility rule.
   */
  gymBoards: async (_: unknown, { gymUuid }: { gymUuid: string }, ctx: ConnectionContext) => {
    // 30/min matches the board-presence anon family this query feeds
    // (boardNowPlaying/boardPresenceStats/boardConnection) — several kiosk
    // displays behind one gym NAT re-enumerating after a network blip share
    // one anonymous IP bucket.
    await applyRateLimit(ctx, 30, 'gymBoards');
    validateInput(UUIDSchema, gymUuid, 'gymUuid');

    const viewerId = ctx.isAuthenticated ? ctx.userId : undefined;

    const [gym] = await db
      .select()
      .from(dbSchema.gyms)
      .where(and(eq(dbSchema.gyms.uuid, gymUuid), isNull(dbSchema.gyms.deletedAt)))
      .limit(1);

    const canEdit = gym && viewerId ? await userCanEditGym(gym, viewerId) : false;

    // Mask a missing gym, and a private gym from anyone who can't edit it, behind
    // the shared NOT_FOUND convention. `gym(gymUuid)`/`gymBySlug` now apply the
    // same `userCanEditGym` rule (#3648); they express it as `null` rather than a
    // thrown NOT_FOUND because their SDL types are nullable, so `null` IS their
    // missing-entity response. This query's `[UserBoard!]!` type leaves throwing
    // as its only option. The embed depends on this one being safe to call
    // anonymously against any uuid.
    if (!gym || (!gym.isPublic && !canEdit)) {
      throw new GraphQLError('Gym not found', { extensions: { code: 'NOT_FOUND' } });
    }

    const conditions = [eq(dbSchema.userBoards.gymId, gym.id), ...gymBoardListingConditions(viewerId, canEdit)];

    const boards = await db
      .select()
      .from(dbSchema.userBoards)
      .where(and(...conditions))
      .orderBy(
        asc(dbSchema.userBoards.name),
        // Name alone is a PARTIAL order here. Walls at one gym routinely share a
        // name: the Aurora wall crawl builds them as
        // `${gymName} - ${wall.name || formatLocationBoardName(board)}`, so every
        // unnamed wall of the same vendor collapses to one string (#5272). With
        // ties, Postgres may return those rows in a different order per request,
        // and the board switcher lists them as tappable rows — a row that moves
        // between refetches is a mistap. Oldest wall first, then uuid, which is
        // unique and so guarantees a total order.
        asc(dbSchema.userBoards.createdAt),
        asc(dbSchema.userBoards.uuid),
      );

    return enrichBoards(
      boards.map((board) => ({ board })),
      viewerId,
    );
  },

  /**
   * Look up boards by controller serial numbers.
   * Searches all boards (including unlisted/non-public) so BLE device
   * discovery can resolve any board regardless of visibility.
   * No auth required (BLE scan-before-login), but rate-limited.
   * Unauthenticated callers receive stripped responses: no owner data and
   * never the board's own coordinates. For a board whose location is hidden,
   * the `UserBoard` field resolvers fill in a public gym's name, coordinates
   * and uuid (projectBoardLocation); the board's own place never leaves.
   */
  boardsBySerialNumbers: async (
    _: unknown,
    { serialNumbers, boardType }: { serialNumbers: string[]; boardType?: string | null },
    ctx: ConnectionContext,
  ) => {
    await applyRateLimit(ctx, 20, 'boardsBySerialNumbers');

    // Behaviour change: this used to silently `.slice(0, 20)` on overflow, now
    // it throws via Zod (`SerialNumberLookupSchema.max(20)`). Callers MUST cap
    // before sending — `resolveSerialNumbers` (the only first-party caller) does
    // this via `MAX_SERIALS_PER_REQUEST`. Throwing surfaces accidental breakage
    // in any future caller instead of silently dropping serials.
    const validated = validateInput(
      SerialNumberLookupSchema,
      { serialNumbers, boardType: boardType ?? undefined },
      'serialNumbers',
    );
    const cleaned = validated.serialNumbers.filter((s) => s.length > 0);
    if (cleaned.length === 0) {
      return [];
    }

    // A serial identifies a controller only WITHIN a board type — Aurora runs a
    // separate sequence per board app. Without this filter a Tension controller
    // resolves onto whichever Kilter board happens to share its serial. Clients
    // that predate the fix omit `boardType` and keep the old wide lookup.
    const boards = await db
      .select()
      .from(dbSchema.userBoards)
      .where(
        and(
          inArray(dbSchema.userBoards.serialNumber, cleaned),
          isNull(dbSchema.userBoards.deletedAt),
          validated.boardType ? eq(dbSchema.userBoards.boardType, validated.boardType) : undefined,
        ),
      );

    // Keep the existing geometry-only fallback for hidden controllers.
    if (!ctx.isAuthenticated) {
      return projectAnonymousSerialBoards(boards);
    }

    const enriched = await enrichBoards(
      boards.map((board) => ({ board })),
      ctx.userId,
      { allowUnlistedLink: false },
    );

    return enriched;
  },

  observedBoardSerialMatches: async (
    _: unknown,
    { input }: { input: unknown },
    ctx: ConnectionContext,
    info?: GraphQLResolveInfo,
  ) => {
    await applyRateLimit(ctx, 20, 'observedBoardSerialMatches');
    const observed = validateInput(
      z
        .array(
          z.object({
            boardType: BoardNameSchema,
            observedSerialNumber: z.string().trim().min(1).max(64).transform(normalizeSerial),
          }),
        )
        .min(1)
        .max(20),
      input,
      'input',
    );
    const unique = [
      ...new Map(observed.map((entry) => [`${entry.boardType}\0${entry.observedSerialNumber}`, entry])).values(),
    ];
    const rows = await db
      .select()
      .from(dbSchema.userBoards)
      .where(
        and(
          isNull(dbSchema.userBoards.deletedAt),
          or(
            ...unique.map((entry) =>
              and(
                eq(dbSchema.userBoards.boardType, entry.boardType),
                eq(dbSchema.userBoards.serialNumber, entry.observedSerialNumber),
              ),
            ),
          ),
        ),
      );
    const candidatesByUuid = new Map<
      string,
      | Awaited<ReturnType<typeof projectAnonymousSerialBoards>>[number]
      | Awaited<ReturnType<typeof enrichBoards>>[number]
    >();
    // Signed-in only: a private home board the viewer cannot open may say
    // whose it is (serial-board-reveal.ts). Its stub stays in `candidates`
    // unchanged, so a binary that predates the cards sees what it always did,
    // and one that does not ask for the cards spends none of its caps.
    const wantsRequestCards = isFieldSelected(selectedFieldNames(info), 'candidateRequestCards');
    let requestCards = new Map<string, SerialBoardRequestCard>();
    if (!ctx.isAuthenticated) {
      const projected = await projectAnonymousSerialBoards(rows);
      rows.forEach((board, index) => candidatesByUuid.set(board.uuid, projected[index]));
    } else {
      const visibility = await Promise.all(
        rows.map((board) => canAccessResourceWithoutLink('board', board.uuid, ctx.userId)),
      );
      const readable = rows.filter((_, index) => visibility[index]);
      const hidden = rows.filter((_, index) => !visibility[index]);
      const [enriched, projected, cards] = await Promise.all([
        enrichBoards(
          readable.map((board) => ({ board })),
          ctx.userId,
          { allowUnlistedLink: false },
        ),
        projectAnonymousSerialBoards(hidden),
        wantsRequestCards
          ? serialBoardRequestCards(
              ctx.userId!,
              hidden.map((board) => board.uuid),
            )
          : requestCards,
      ]);
      enriched.forEach((board) => candidatesByUuid.set(board.uuid, board));
      hidden.forEach((board, index) => candidatesByUuid.set(board.uuid, projected[index]));
      requestCards = cards;
    }
    return unique.map((entry) => {
      const matched = rows.flatMap((board) => {
        if (board.boardType !== entry.boardType || board.serialNumber !== entry.observedSerialNumber) {
          return [];
        }
        const candidate = candidatesByUuid.get(board.uuid);
        return candidate ? [{ candidate, requestCard: requestCards.get(board.uuid) ?? null }] : [];
      });
      return {
        ...entry,
        candidates: matched.map(({ candidate }) => candidate),
        candidateRequestCards: matched.map(({ requestCard }) => requestCard),
      };
    });
  },

  /**
   * Auto-recorded serial→config rows for the current user, optionally joined
   * to the saved board they're linked to. Used as a fallback in serial lookups
   * and for detecting connect-time config mismatches.
   */
  myBoardSerialConfigs: async (_: unknown, { serialNumbers }: { serialNumbers: string[] }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 20, 'myBoardSerialConfigs');

    const validated = validateInput(SerialNumberLookupSchema, { serialNumbers }, 'serialNumbers');
    const cleaned = validated.serialNumbers.filter((s) => s.length > 0);
    if (cleaned.length === 0) {
      return [];
    }

    // requireAuthenticated only checks the isAuthenticated flag; explicitly
    // guard userId so a malformed context can't slip undefined into the query.
    const { userId } = ctx;
    if (!userId) {
      throw new Error('Authentication required to perform this operation');
    }

    // The pointer can name a board the caller only reached by its serial (a
    // connect auto-binds to the one board carrying it). A serial is not that
    // board's link, so its uuid and slug come back only to a caller who may read
    // it without the link (owner, approved grant, follower inheritance, Public);
    // anyone else keeps the recorded configuration alone.
    const linkedBoardNameable = and(
      isNotNull(dbSchema.userBoards.id),
      resourceAccessCondition('board', dbSchema.userBoards.uuid, userId, { allowUnlistedLink: false }),
    );
    const rows = await db
      .select({
        serialNumber: dbSchema.userBoardSerials.serialNumber,
        boardName: dbSchema.userBoardSerials.boardName,
        layoutId: dbSchema.userBoardSerials.layoutId,
        sizeId: dbSchema.userBoardSerials.sizeId,
        setIds: dbSchema.userBoardSerials.setIds,
        apiLevel: dbSchema.userBoardSerials.apiLevel,
        updatedAt: dbSchema.userBoardSerials.updatedAt,
        boardUuid: sql<
          string | null
        >`CASE WHEN ${linkedBoardNameable} THEN ${dbSchema.userBoardSerials.boardUuid} ELSE NULL END`,
        boardSlug: sql<string | null>`CASE WHEN ${linkedBoardNameable} THEN ${dbSchema.userBoards.slug} ELSE NULL END`,
      })
      .from(dbSchema.userBoardSerials)
      .leftJoin(
        dbSchema.userBoards,
        and(eq(dbSchema.userBoards.uuid, dbSchema.userBoardSerials.boardUuid), isNull(dbSchema.userBoards.deletedAt)),
      )
      .where(
        and(eq(dbSchema.userBoardSerials.userId, userId), inArray(dbSchema.userBoardSerials.serialNumber, cleaned)),
      );

    return rows.map((row) => ({
      serialNumber: row.serialNumber,
      boardName: row.boardName,
      layoutId: Number(row.layoutId),
      sizeId: Number(row.sizeId),
      setIds: row.setIds,
      apiLevel: row.apiLevel,
      updatedAt: row.updatedAt.toISOString(),
      boardUuid: row.boardUuid,
      boardSlug: row.boardSlug,
    }));
  },

  /**
   * Get current user's boards (owned + followed)
   */
  myBoards: async (
    _: unknown,
    { input }: { input?: { limit?: number; offset?: number; includeUnfinishedSprayWalls?: boolean | null } },
    ctx: ConnectionContext,
  ) => {
    requireAuthenticated(ctx);
    const validatedInput = validateInput(MyBoardsInputSchema, input || {}, 'input');
    const userId = ctx.userId!;
    const limit = validatedInput.limit ?? 20;
    const offset = validatedInput.offset ?? 0;

    // Owned OR followed-and-still-readable. A followed board the viewer can no
    // longer open drops out here, in the WHERE, so the count agrees with the
    // pages. Same link reading as the enrichBoards filter below, since a saved
    // board is one the viewer was handed.
    const matchCondition = await myBoardsMembershipCondition(userId);
    // In the WHERE the COUNT and the paged read share, never a post-filter:
    // dropping rows from the page alone would leave the count promising results
    // the last page does not have. Board pickers require a published generation
    // (#6040); My Boards and Manage opt in to the viewer's own unfinished walls so
    // they can show import progress. Nobody else's unfinished wall and no
    // archived wall is ever listed, flag or not.
    const ownedUnfinishedSprayWall = ownedUnfinishedSprayWallCondition(userId);
    const publishedOrNotSpray = listableSprayWallCondition(userId, { requirePublished: true });

    const includeUnfinished = validatedInput.includeUnfinishedSprayWalls === true;
    const whereClause = and(
      matchCondition,
      isNull(dbSchema.userBoards.deletedAt),
      includeUnfinished ? or(publishedOrNotSpray, ownedUnfinishedSprayWall)! : publishedOrNotSpray,
    );

    const [countResult] = await db.select({ count: count() }).from(dbSchema.userBoards).where(whereClause);

    const totalCount = Number(countResult?.count || 0);

    // Unpublished owned walls must stay on the first page while being imported,
    // even when the caller already has twenty pinned/recently opened boards.
    // They are only listed with the opt-in, so only then is the lead key added.
    // Published resets retain the normal pin/recency order below.
    const importsFirst = includeUnfinished ? [desc(ownedUnfinishedSprayWall)] : [];

    // Ordering (issue #4884): pinned boards first, then the ones you actually
    // used, most recent first, and only then the ones you have never opened.
    //
    // Both joins are user-scoped and unique on (user_id, board_uuid), so neither
    // can fan a board into two rows. They exist for the ORDER BY only — the pin
    // that reaches the client is stamped by enrichBoards, so every surface
    // reports it, not just this one. The count query above stays unjoined.
    //
    // Explicit `.select({ board })`: a joined Drizzle select otherwise returns
    // `{ user_boards: {...}, user_board_activity: {...} }` rather than a flat row,
    // and enrichBoards wants the board.
    //
    // The old `desc(isOwned)` lead is gone on purpose: `is_owned` means "a real
    // wall" rather than "yours", so it sorted a stranger's gym board above the
    // board you climb on every week.
    const boardRows = await db
      .select({ board: dbSchema.userBoards })
      .from(dbSchema.userBoards)
      .leftJoin(
        dbSchema.userBoardActivity,
        and(
          eq(dbSchema.userBoardActivity.boardUuid, dbSchema.userBoards.uuid),
          eq(dbSchema.userBoardActivity.userId, userId),
        ),
      )
      .leftJoin(
        dbSchema.boardFollows,
        and(eq(dbSchema.boardFollows.boardUuid, dbSchema.userBoards.uuid), eq(dbSchema.boardFollows.userId, userId)),
      )
      .where(whereClause)
      .orderBy(
        ...importsFirst,
        // Pinned first. `pinned_at IS NULL` sorts false (pinned) before true.
        sql`${dbSchema.userBoardActivity.pinnedAt} IS NULL`,
        // Oldest pin leads, so pinning a second board never reshuffles the first.
        asc(dbSchema.userBoardActivity.pinnedAt),
        // NULLS LAST is load-bearing: Postgres DESC defaults to NULLS FIRST,
        // which would float never-opened boards to the top.
        sql`${dbSchema.userBoardActivity.lastUsedAt} DESC NULLS LAST`,
        // Never opened: when *you* added it. The follow date for a board you
        // follow, the board's own creation date for one you made.
        sql`COALESCE(${dbSchema.boardFollows.createdAt}, ${dbSchema.userBoards.createdAt}) DESC`,
        // Deterministic tiebreak. last_used_at is a MUTABLE sort key, unlike the
        // old created_at ordering, and callers page through this with
        // limit/offset (fetch-all-my-boards walks 20 pages of 50). Without a
        // total order, ties can drop or repeat a row between pages — and a
        // dropped row there makes findOwnedBoardForConfig miss and mint a
        // duplicate wall.
        desc(dbSchema.userBoards.id),
      )
      .limit(limit)
      .offset(offset);

    const boards = boardRows.map((row) => row.board);

    const enrichedBoards = await enrichBoards(
      boards.map((b) => ({ board: b })),
      userId,
    );

    return {
      boards: enrichedBoards,
      totalCount,
      hasMore: offset + boards.length < totalCount,
    };
  },

  /**
   * Search public boards
   */
  searchBoards: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    await applyRateLimit(ctx, 20, 'searchBoards');
    const validatedInput = validateInput(SearchBoardsInputSchema, input, 'input');
    return searchBoardPage(validatedInput, ctx);
  },

  /** Public website reads share the web server's IP, so use a bounded SSR allowance. */
  publicSprayWalls: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    // Charge the real caller before stripping its authority from the read.
    await applyRateLimit(ctx, 300, 'publicSprayWalls');
    const validatedInput = validateInput(PublicSprayWallsInputSchema, input, 'input');
    return searchBoardPage({ ...validatedInput, boardType: 'spray' }, { isAuthenticated: false });
  },

  /**
   * Get popular board configurations ranked by climb count
   */
  popularBoardConfigs: async (_: unknown, { input }: { input?: unknown }, _ctx: ConnectionContext) => {
    const validatedInput = validateInput(PopularBoardConfigsInputSchema, input || {}, 'input');
    const { boardType, limit, offset } = validatedInput;

    const allConfigs = await getPopularConfigs();

    // Apply optional board type filter
    const filtered = boardType ? allConfigs.filter((c) => c.boardType === boardType) : allConfigs;

    const totalCount = filtered.length;
    const paginated = filtered.slice(offset, offset + limit);

    return {
      configs: paginated,
      totalCount,
      hasMore: offset + paginated.length < totalCount,
    };
  },

  /**
   * Get leaderboard for a board.
   *
   * Auth-optional: same shared, leaderboard-style data as `boardHistory` /
   * `boardPresenceStats`, so anonymous callers may read a public / system-shared
   * board's leaderboard (`requireAnonReadableBoard`); a private board is masked
   * as NOT_FOUND for them, same as a nonexistent board. This gate + the rate
   * limit were previously missing entirely (any caller could query any board's
   * leaderboard unbounded) — both are added here alongside the anon-read work.
   */
  boardLeaderboard: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    await applyRateLimit(ctx, 60, 'boardLeaderboard');
    const validatedInput = validateInput(BoardLeaderboardInputSchema, input, 'input');
    const { boardUuid, period } = validatedInput;
    const limit = validatedInput.limit ?? 20;
    const offset = validatedInput.offset ?? 0;

    // Get the board
    const [board] = await db
      .select({
        id: dbSchema.userBoards.id,
        uuid: dbSchema.userBoards.uuid,
        boardType: dbSchema.userBoards.boardType,
        layoutId: dbSchema.userBoards.layoutId,
      })
      .from(dbSchema.userBoards)
      .where(and(eq(dbSchema.userBoards.uuid, boardUuid), isNull(dbSchema.userBoards.deletedAt)))
      .limit(1);

    if (!board) {
      // GraphQLError with NOT_FOUND (not a plain Error, which the HTTP layer
      // masks to a generic INTERNAL_SERVER_ERROR) so a missing board and a
      // private board (masked by requireAnonReadableBoard below) are
      // indistinguishable on the wire — a plain Error here would let an
      // anonymous caller use the error shape as an existence oracle.
      throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
    }

    // A spray wall takes the wall's own rule INSTEAD of the anonymous mask, the
    // same call `board(boardUuid)` makes on the same key: the leaderboard names
    // who climbs on somebody's home wall, so a private or admin-hidden wall is
    // its owner's (and, for private, its gym's) alone. Same NOT_FOUND as above.
    if (isSprayBoardType(board.boardType)) {
      const viewerId = ctx.isAuthenticated ? ctx.userId : undefined;
      if (!(await sprayBoardRowIsReadable(board, viewerId, 'capability'))) {
        throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
      }
    } else {
      // Keyed on the board's uuid, which is its link: an Unlisted board's
      // leaderboard opens for whoever holds it, the same as `board(boardUuid)`.
      await requireAnonReadableBoard(board.id, ctx.userId, boardUuid);
    }

    // Build time filter
    let timeFilter;
    let periodLabel = 'All Time';
    if (period === 'day') {
      timeFilter = sql`${dbSchema.boardseshTicks.climbedAt} >= NOW() - INTERVAL '1 day'`;
      periodLabel = 'Today';
    } else if (period === 'week') {
      timeFilter = sql`${dbSchema.boardseshTicks.climbedAt} >= NOW() - INTERVAL '7 days'`;
      periodLabel = 'This Week';
    } else if (period === 'month') {
      timeFilter = sql`${dbSchema.boardseshTicks.climbedAt} >= NOW() - INTERVAL '30 days'`;
      periodLabel = 'This Month';
    } else if (period === 'year') {
      timeFilter = sql`${dbSchema.boardseshTicks.climbedAt} >= NOW() - INTERVAL '365 days'`;
      periodLabel = 'This Year';
    }

    const conditions = [
      eq(dbSchema.boardseshTicks.boardId, board.id),
      tickPrivacyCondition(ctx.userId),
      or(eq(dbSchema.boardseshTicks.status, 'flash'), eq(dbSchema.boardseshTicks.status, 'send'))!,
    ];

    if (timeFilter) {
      conditions.push(timeFilter);
    }

    const whereClause = and(...conditions);

    // Get total distinct users
    const [countResult] = await db
      .select({ count: sql<number>`COUNT(DISTINCT ${dbSchema.boardseshTicks.userId})` })
      .from(dbSchema.boardseshTicks)
      .where(whereClause);

    const totalCount = Number(countResult?.count || 0);

    // Get leaderboard entries. `hardestGrade` falls back to the climb's
    // consensus grade when the user didn't attach a personal override (NULL
    // difficulty means "use consensus" — see docs/data/ascents-and-attempts.md).
    // board_climb_stats joined on its PK so the join doesn't multiply rows.
    const entries = await db
      .select({
        userId: dbSchema.boardseshTicks.userId,
        totalSends: count(),
        totalFlashes: sql<number>`SUM(CASE WHEN ${dbSchema.boardseshTicks.status} = 'flash' THEN 1 ELSE 0 END)`,
        hardestGrade: sql<
          number | null
        >`MAX(COALESCE(${dbSchema.boardseshTicks.difficulty}, ${consensusDifficultyExpr}))`,
        totalSessions: sql<number>`COUNT(DISTINCT DATE(${dbSchema.boardseshTicks.climbedAt}))`,
      })
      .from(dbSchema.boardseshTicks)
      .leftJoin(
        dbSchema.boardClimbStats,
        and(
          eq(dbSchema.boardseshTicks.climbUuid, dbSchema.boardClimbStats.climbUuid),
          eq(dbSchema.boardseshTicks.boardType, dbSchema.boardClimbStats.boardType),
          eq(dbSchema.boardseshTicks.angle, dbSchema.boardClimbStats.angle),
        ),
      )
      .where(whereClause)
      .groupBy(dbSchema.boardseshTicks.userId)
      // userId: total order for OFFSET paging (send counts tie often)
      .orderBy(sql`COUNT(*) DESC`, asc(dbSchema.boardseshTicks.userId))
      .limit(limit)
      .offset(offset);

    // Batch fetch user profiles
    const userIds = entries.map((e) => e.userId);
    const userMap = new Map<string, { displayName?: string; avatarUrl?: string }>();

    if (userIds.length > 0) {
      const users = await db
        .select({
          id: dbSchema.users.id,
          name: dbSchema.users.name,
          image: dbSchema.users.image,
          displayName: dbSchema.userProfiles.displayName,
          avatarUrl: dbSchema.userProfiles.avatarUrl,
        })
        .from(dbSchema.users)
        .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
        .where(inArray(dbSchema.users.id, userIds));

      for (const u of users) {
        userMap.set(u.id, {
          displayName: u.displayName || u.name || undefined,
          avatarUrl: u.avatarUrl || u.image || undefined,
        });
      }
    }

    // Each entry is named by its climber's account. Climbers who stay anonymous
    // on boards they don't own keep their rank and totals here, without a name,
    // like a private account. One query for the page.
    const visibleUserIds = await visibleActivityUserIds(userIds, ctx.userId, { boardId: board.id });
    const enrichedEntries = entries.map((entry, idx) => {
      const showIdentity = visibleUserIds.has(entry.userId);
      const userInfo = userMap.get(entry.userId);
      return {
        userId: showIdentity ? entry.userId : null,
        userDisplayName: showIdentity ? userInfo?.displayName : undefined,
        userAvatarUrl: showIdentity ? userInfo?.avatarUrl : undefined,
        rank: offset + idx + 1,
        totalSends: Number(entry.totalSends),
        totalFlashes: Number(entry.totalFlashes),
        hardestGrade: entry.hardestGrade ? Number(entry.hardestGrade) : null,
        hardestGradeName: null, // TODO: resolve grade name from board-specific grade tables
        totalSessions: Number(entry.totalSessions),
      };
    });

    return {
      boardUuid,
      entries: enrichedEntries,
      totalCount,
      hasMore: offset + entries.length < totalCount,
      periodLabel,
    };
  },

  /**
   * Get the user's default board
   */
  defaultBoard: async (_: unknown, _args: unknown, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    const userId = ctx.userId!;

    // First: try to find an owned board
    const [ownedBoard] = await db
      .select()
      .from(dbSchema.userBoards)
      .where(
        and(
          eq(dbSchema.userBoards.ownerId, userId),
          eq(dbSchema.userBoards.isOwned, true),
          isNull(dbSchema.userBoards.deletedAt),
        ),
      )
      .orderBy(desc(dbSchema.userBoards.createdAt))
      .limit(1);

    if (ownedBoard) {
      return enrichBoard(ownedBoard, userId);
    }

    // Fallback: any board owned by user
    const [anyBoard] = await db
      .select()
      .from(dbSchema.userBoards)
      .where(and(eq(dbSchema.userBoards.ownerId, userId), isNull(dbSchema.userBoards.deletedAt)))
      .orderBy(desc(dbSchema.userBoards.createdAt))
      .limit(1);

    if (anyBoard) {
      return enrichBoard(anyBoard, userId);
    }

    return null;
  },
};

// ============================================
// Mutations
// ============================================

/** Preference writers commit before a merge, or explicitly refuse a stale merged identity. */
async function mutateBoardPreference(
  boardUuid: string,
  requireActive: boolean,
  work: (transaction: DbTransaction, boardUuid: string) => Promise<unknown>,
): Promise<boolean> {
  return db.transaction(
    async (transaction) => {
      const [board] = await transaction
        .select({
          uuid: dbSchema.userBoards.uuid,
          deletedAt: dbSchema.userBoards.deletedAt,
          mergedIntoBoardUuid: dbSchema.userBoards.mergedIntoBoardUuid,
        })
        .from(dbSchema.userBoards)
        .where(eq(dbSchema.userBoards.uuid, boardUuid))
        .for('share')
        .limit(1);
      if (board?.mergedIntoBoardUuid) {
        throw new GraphQLError('This board was merged. Refresh your boards before changing this preference.', {
          extensions: { code: 'CONFLICT' },
        });
      }
      if (!board || (requireActive && board.deletedAt)) {
        if (requireActive) {
          throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
        }
        return true;
      }
      await work(transaction, board.uuid);
      return true;
    },
    { isolationLevel: 'read committed' },
  );
}

type ValidatedBoardUpdate = z.infer<typeof UpdateBoardInputSchema>;

/** Admin authority changes metadata access, never ownership or wall publication. */
function assertAdminBoardFields(
  input: ValidatedBoardUpdate,
  board: { ownerId: string; boardType: string },
  userId: string,
): void {
  const ownerOnlyFields = ['isPublic', 'isUnlisted', 'hideLocation', 'serialNumber', 'timerName'] as const;
  if (board.ownerId !== userId && ownerOnlyFields.some((field) => input[field] !== undefined)) {
    throw new GraphQLError('Only the owner can change board privacy or credentials', {
      extensions: { code: 'FORBIDDEN' },
    });
  }
  const sprayFields = [
    ...ownerOnlyFields,
    'layoutId',
    'sizeId',
    'setIds',
    'angle',
    'isAngleAdjustable',
    'hasLeds',
  ] as const;
  if (board.boardType === 'spray' && sprayFields.some((field) => input[field] !== undefined)) {
    throw new GraphQLError('Change spray wall setup and visibility on the wall itself', {
      extensions: { code: 'SPRAY_WALL_SETTINGS_ELSEWHERE' },
    });
  }
}

/** Input keys that steer the write rather than change the board. */
const BOARD_EDIT_CONTROL_KEYS = new Set(['boardUuid', 'allowDuplicateConfig']);

/**
 * The board fields an edit actually changes. Edit screens echo every field
 * back with a rename, so a field that was sent is not necessarily a change.
 */
function changedBoardFields(input: Record<string, unknown>, before: typeof dbSchema.userBoards.$inferSelect): string[] {
  const previousValues: Record<string, unknown> = { ...before };
  return Object.entries(input)
    .filter(([field, value]) => {
      if (value === undefined || BOARD_EDIT_CONTROL_KEYS.has(field)) {
        return false;
      }
      const previous = previousValues[field];
      if (field === 'setIds' && typeof value === 'string' && typeof previous === 'string') {
        return normaliseSetIds(value) !== normaliseSetIds(previous);
      }
      return value !== previous;
    })
    .map(([field]) => field)
    .sort();
}

/** Shared row writer; the admin mode is internal and authenticates its own caller. */
export async function updateBoardRecord(
  input: unknown,
  ctx: ConnectionContext,
  access: 'standard' | 'admin' = 'standard',
  audit?: { reason: string; details?: BoardModerationEventDetails },
): Promise<typeof dbSchema.userBoards.$inferSelect> {
  requireAuthenticated(ctx);
  if (access === 'admin') {
    await requireAdmin(ctx);
  }
  await applyRateLimit(ctx, 20, access === 'admin' ? 'adminUpdateBoard' : 'updateBoard');

  const validatedInput = validateInput(UpdateBoardInputSchema, input, 'input');
  const userId = ctx.userId!;

  const [board] = await db
    .select()
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.uuid, validatedInput.boardUuid))
    .limit(1);

  if (!board) {
    throw new Error('Board not found');
  }

  // A soft-deleted board is visible only to its owner (who can restore it by
  // editing). Moderators/gym admins must not resurrect a board the owner
  // deliberately removed — republishing its name, location, and serial.
  if (
    (access === 'admin' && (board.deletedAt || board.mergedIntoBoardUuid)) ||
    (board.deletedAt && board.ownerId !== userId)
  ) {
    throw new Error('Board not found');
  }

  // Owner, community admin/leader (for this board type), or the linked gym's
  // owner/admin may edit. Community moderators can fix outdated catalog boards.
  if (access === 'admin') {
    assertAdminBoardFields(validatedInput, board, userId);
  } else {
    await requireBoardEditAccess(ctx, board);
    if (board.ownerId !== userId && !(await canAccessResource('board', board.uuid, userId))) {
      throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
    }
  }

  if (!isBoardAngleSupported(board.boardType, validatedInput.angle)) {
    throw new GraphQLError(BOARD_ANGLE_VALIDATION_MESSAGE, {
      extensions: { code: 'BAD_USER_INPUT' },
    });
  }
  if (validatedInput.angle !== undefined) {
    validateInput(boardAngleInputSchemaFor(board.boardType), validatedInput.angle, 'input.angle');
  }

  // Editing a soft-deleted board restores it (see `updateValues.deletedAt`
  // below), and the cap counts live rows only — so a restore is +1 live board
  // and pays the same toll as a mint. Without this, delete-N/create-N/restore-N
  // walks an account to cap+N. Editing an already-live board never gets here.
  if (board.deletedAt) {
    await assertBoardCapNotReached(board.ownerId);
  }

  // Config field changes (layoutId, sizeId, setIds). Authorized editors may
  // change these even when the board has logged climbs — a config change
  // reflects a real physical reconfiguration. Old boardsesh_ticks rows are
  // left untouched: they keep referencing the climbs/config they were logged
  // against. We do not delete, move, or modify any tick rows here.
  const hasConfigChange =
    validatedInput.layoutId !== undefined || validatedInput.sizeId !== undefined || validatedInput.setIds !== undefined;
  // Build update values (only provided fields)
  const updateValues: Record<string, unknown> = {
    updatedAt: new Date(),
    // A deliberate human edit — freeze the row so the location sync can never
    // overwrite these curated values (a moderator's catalog fix, say) on its
    // next run.
    syncFrozenAt: new Date(),
  };

  if (validatedInput.name !== undefined) {
    updateValues.name = validatedInput.name;
  }
  if (validatedInput.description !== undefined) {
    updateValues.description = validatedInput.description;
  }
  if (validatedInput.locationName !== undefined) {
    updateValues.locationName = validatedInput.locationName;
  }
  if (validatedInput.latitude !== undefined) {
    updateValues.latitude = validatedInput.latitude;
  }
  if (validatedInput.longitude !== undefined) {
    updateValues.longitude = validatedInput.longitude;
  }
  // A spray wall's visibility is not an ordinary board flag: flipping it public
  // copies the wall photo into the world-readable bucket, and flipping it back
  // deletes that copy and retracts the climbs already fanned out to feeds
  // (`updateSprayWall`, SW-14). Letting it through here would set the flag and
  // do none of that — a private wall whose photo is still on the open web, or a
  // public one that has no photo to show. One door, and this is not it.
  //
  // Only a CHANGE is refused: the edit screen sends the board's current flags
  // back unchanged with every rename, and failing those would make a wall
  // unrenameable.
  if (
    ((validatedInput.isPublic !== undefined && validatedInput.isPublic !== board.isPublic) ||
      (validatedInput.isUnlisted !== undefined && validatedInput.isUnlisted !== board.isUnlisted) ||
      (validatedInput.hideLocation !== undefined && validatedInput.hideLocation !== board.hideLocation)) &&
    board.ownerId !== userId
  ) {
    throw new GraphQLError('Only the owner can change board privacy', { extensions: { code: 'FORBIDDEN' } });
  }
  const changingVisibility =
    (validatedInput.isPublic !== undefined && validatedInput.isPublic !== board.isPublic) ||
    (validatedInput.isUnlisted !== undefined && validatedInput.isUnlisted !== board.isUnlisted);
  if (board.boardType === 'spray' && changingVisibility) {
    throw new GraphQLError("Change a spray wall's visibility on the wall itself", {
      extensions: { code: 'SPRAY_WALL_VISIBILITY_ELSEWHERE' },
    });
  }

  // The other two flags `createSprayWall` pins and this mutation would happily
  // unpin (#5486). `has_leds` is the whole of the "no Bluetooth on a wall"
  // contract: it routes the bulb down the take-the-wall path, keeps the device
  // picker unmounted and the LED controls hidden, so a wall with it set offers a
  // climber a Bluetooth scan for a photograph. `is_angle_adjustable` is the same
  // shape of lie — a wall does not adjust, and every climb on it is recorded at
  // the one angle it was photographed at.
  //
  // A CHANGE again, not the field's presence: a client that echoes the board
  // back unchanged on a rename must not be refused.
  const changingWallHardware =
    (validatedInput.hasLeds !== undefined && validatedInput.hasLeds !== board.hasLeds) ||
    (validatedInput.isAngleAdjustable !== undefined && validatedInput.isAngleAdjustable !== board.isAngleAdjustable);
  if (board.boardType === 'spray' && changingWallHardware) {
    throw new GraphQLError('A spray wall is a photograph — it has no lights and it does not adjust', {
      extensions: { code: 'SPRAY_WALL_HAS_NO_HARDWARE' },
    });
  }

  if (validatedInput.isPublic !== undefined) {
    updateValues.isPublic = validatedInput.isPublic;
  }
  if (validatedInput.isUnlisted !== undefined) {
    updateValues.isUnlisted = validatedInput.isUnlisted;
  }
  if (validatedInput.hideLocation !== undefined) {
    updateValues.hideLocation = validatedInput.hideLocation;
  }
  if (validatedInput.isOwned !== undefined) {
    updateValues.isOwned = validatedInput.isOwned;
  }
  if (validatedInput.angle !== undefined) {
    updateValues.angle = validatedInput.angle;
  }
  if (validatedInput.isAngleAdjustable !== undefined) {
    updateValues.isAngleAdjustable = validatedInput.isAngleAdjustable;
  }
  if (validatedInput.hasLeds !== undefined) {
    updateValues.hasLeds = validatedInput.hasLeds;
  }
  // Not a spray-wall hardware lie like `hasLeds`: a laser projector lights a
  // photographed wall as well as a catalogue board, so a wall may carry it.
  if (validatedInput.litByWallDevice !== undefined) {
    updateValues.litByWallDevice = validatedInput.litByWallDevice;
  }
  if (validatedInput.serialNumber !== undefined) {
    updateValues.serialNumber = validatedInput.serialNumber;
  }
  if (validatedInput.timerName !== undefined) {
    updateValues.timerName = validatedInput.timerName;
  }

  if (hasConfigChange) {
    if (validatedInput.layoutId !== undefined) {
      updateValues.layoutId = validatedInput.layoutId;
    }
    if (validatedInput.sizeId !== undefined) {
      updateValues.sizeId = validatedInput.sizeId;
    }
    if (validatedInput.setIds !== undefined) {
      updateValues.setIds = validatedInput.setIds;
    }
  }

  // Handle slug update
  if (validatedInput.slug !== undefined) {
    // Check slug uniqueness
    const [slugConflict] = await db
      .select({ id: dbSchema.userBoards.id })
      .from(dbSchema.userBoards)
      .where(
        and(
          eq(dbSchema.userBoards.slug, validatedInput.slug),
          isNull(dbSchema.userBoards.deletedAt),
          sql`${dbSchema.userBoards.id} != ${board.id}`,
        ),
      )
      .limit(1);

    if (slugConflict) {
      throw new Error('Slug is already taken');
    }
    updateValues.slug = validatedInput.slug;
  }

  // If board was soft-deleted, restore it
  if (board.deletedAt) {
    updateValues.deletedAt = null;
  }

  let updated: typeof dbSchema.userBoards.$inferSelect;
  // Whether a board a signed-out viewer could read changed audience, for the
  // kiosk tombstone below.
  let kioskAudienceChanged = false;
  try {
    const updatedRows = await transactionWithAfterCommit(async (tx) => {
      kioskAudienceChanged = false;
      // Serialize partial edits to the same board before deriving the final
      // serial+config tuple. Without this row lock, a serial-only edit could
      // validate against C1 while a concurrent config-only edit changes the
      // row to C2, producing an unchecked S+C2 duplicate.
      const [lockedBoard] = rowsFromResult<{
        serialNumber: string | null;
        ownerId: string;
        boardType: string;
        layoutId: number | string;
        sizeId: number | string;
        setIds: string;
        locationName: string | null;
        latitude: number | null;
        longitude: number | null;
        deletedAt: Date | null;
        mergedIntoBoardUuid: string | null;
        isPublic: boolean;
        isUnlisted: boolean;
        hideLocation: boolean;
        gymId: number | string | null;
      }>(
        await tx.execute(sql`
          SELECT serial_number AS "serialNumber",
                 owner_id AS "ownerId",
                 gym_id AS "gymId",
                 board_type AS "boardType",
                 layout_id AS "layoutId",
                 size_id AS "sizeId",
                 set_ids AS "setIds",
                 location_name AS "locationName",
                 latitude,
                 longitude,
                 deleted_at AS "deletedAt",
                 merged_into_board_uuid AS "mergedIntoBoardUuid",
                 is_public AS "isPublic",
                 is_unlisted AS "isUnlisted",
                 hide_location AS "hideLocation"
            FROM user_boards
           WHERE id = ${board.id}
           FOR UPDATE
        `),
      );
      if (!lockedBoard) {
        throw new Error('Board not found');
      }
      // A staged edit must not restore or repopulate an account-deletion
      // tombstone after its owner has been detached.
      if (
        lockedBoard.boardType === 'spray' &&
        (lockedBoard.ownerId !== board.ownerId || (lockedBoard.deletedAt === null) !== (board.deletedAt === null))
      ) {
        throw new Error('Board not found');
      }

      if (access === 'admin') {
        if (lockedBoard.deletedAt || lockedBoard.mergedIntoBoardUuid) {
          throw new Error('Board not found');
        }
        assertAdminBoardFields(validatedInput, lockedBoard, userId);
      } else if (lockedBoard.ownerId !== userId && !(await canAccessResource('board', board.uuid, userId))) {
        throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
      }

      const lockedLayoutId = Number(lockedBoard.layoutId);
      const lockedSizeId = Number(lockedBoard.sizeId);
      const resultingLayoutId = validatedInput.layoutId ?? lockedLayoutId;
      const resultingSizeId = validatedInput.sizeId ?? lockedSizeId;
      const resultingSetIds = validatedInput.setIds ?? lockedBoard.setIds;
      // Older clients echo unchanged setup fields. Only an actual config
      // change needs duplicate confirmation; location-only edits remain exempt.
      const configActuallyChanged =
        resultingLayoutId !== lockedLayoutId ||
        resultingSizeId !== lockedSizeId ||
        normaliseSetIds(resultingSetIds) !== normaliseSetIds(lockedBoard.setIds);
      // Partial edits derive their untouched config fields from the locked row,
      // since another editor may have changed them or the location after lookup.
      if (hasConfigChange) {
        await assertKnownBoardConfig(lockedBoard.boardType, resultingLayoutId, resultingSizeId, resultingSetIds, tx);
        // Catalogue boards share their system owner across gyms. For a user's
        // boards, compare the final tuple and place on the same transaction as
        // the write, after a concurrent edit has released this row's lock.
        if (configActuallyChanged && lockedBoard.ownerId !== SYSTEM_BOARD_OWNER_ID) {
          if (validatedInput.allowDuplicateConfig) {
            logger.info('updateBoard: duplicate-config guard bypassed by explicit confirmation', {
              userId,
              boardId: board.id,
              ownerId: lockedBoard.ownerId,
              boardType: lockedBoard.boardType,
              layoutId: resultingLayoutId,
              sizeId: resultingSizeId,
            });
          } else {
            const existing = await findOwnedBlockingDuplicate(
              {
                ownerId: lockedBoard.ownerId,
                boardType: lockedBoard.boardType,
                layoutId: resultingLayoutId,
                sizeId: resultingSizeId,
                excludeBoardId: board.id,
                incoming: {
                  setIds: resultingSetIds,
                  locationName:
                    validatedInput.locationName !== undefined ? validatedInput.locationName : lockedBoard.locationName,
                  latitude: validatedInput.latitude !== undefined ? validatedInput.latitude : lockedBoard.latitude,
                  longitude: validatedInput.longitude !== undefined ? validatedInput.longitude : lockedBoard.longitude,
                },
              },
              tx,
            );
            // A non-owner may not learn a private sibling's identity through an
            // edit error. Ownership is the locked value, just like the probe.
            if (existing) {
              throw duplicateBoardConfigError(existing, { includeIdentity: lockedBoard.ownerId === userId });
            }
          }
        }
      }
      const resultingSerial =
        validatedInput.serialNumber === undefined ? lockedBoard.serialNumber : validatedInput.serialNumber;
      const serialChanged =
        validatedInput.serialNumber !== undefined && validatedInput.serialNumber !== lockedBoard.serialNumber;
      const serialOrConfigBecomesActive =
        resultingSerial !== null && (serialChanged || configActuallyChanged || lockedBoard.deletedAt !== null);

      if (serialOrConfigBecomesActive) {
        await lockAndAssertBoardSerialAvailable(
          tx,
          {
            serialNumber: resultingSerial,
            boardType: lockedBoard.boardType,
            layoutId: validatedInput.layoutId ?? lockedLayoutId,
            sizeId: validatedInput.sizeId ?? lockedSizeId,
            setIds: validatedInput.setIds ?? lockedBoard.setIds,
          },
          board.ownerId,
          board.id,
          // The editor making this change, who may not be the owner, reads the error.
          userId,
        );
      }
      const hasVisibility = validatedInput.isPublic !== undefined || validatedInput.isUnlisted !== undefined;
      if (hasVisibility || validatedInput.hideLocation !== undefined) {
        const policyCondition = and(
          eq(dbSchema.resourcePrivacy.kind, 'board'),
          eq(dbSchema.resourcePrivacy.resourceId, board.uuid),
        );
        const [policy] = await tx.select().from(dbSchema.resourcePrivacy).where(policyCondition).limit(1);
        const privacyUpdates: Partial<typeof dbSchema.resourcePrivacy.$inferInsert> = {};
        if (hasVisibility) {
          const resolveRequested = () => {
            if (validatedInput.isUnlisted ?? lockedBoard.isUnlisted) {
              return 'unlisted' as const;
            }
            if (validatedInput.isPublic ?? lockedBoard.isPublic) {
              return 'public' as const;
            }
            return 'invite_only' as const;
          };
          const requested = resolveRequested();
          const changed =
            (validatedInput.isPublic !== undefined && validatedInput.isPublic !== lockedBoard.isPublic) ||
            (validatedInput.isUnlisted !== undefined && validatedInput.isUnlisted !== lockedBoard.isUnlisted);
          const audience = policy && !changed ? policy.audience : legacyResourceAudience(policy?.audience, requested);
          if (policy) {
            // Old edit screens resend every boolean with a rename. Keep both
            // the policy and its legacy projection consistent after revocation.
            updateValues.isPublic = audience === 'public';
            updateValues.isUnlisted = audience === 'unlisted';
            if (audience !== policy.audience) {
              privacyUpdates.audience = audience;
            }
          }
        }
        if (policy && validatedInput.hideLocation !== undefined) {
          const locationAudience = legacyLocationAudience(
            policy.locationAudience,
            validatedInput.hideLocation,
            lockedBoard.hideLocation,
          );
          updateValues.hideLocation = locationAudience !== 'public';
          if (locationAudience !== policy.locationAudience) {
            privacyUpdates.locationAudience = locationAudience;
          }
        }
        // Read the audience the way the read gates do. System-owned boards
        // stay anon-readable whatever their flags say.
        const audienceBefore = effectiveBoardAudience(policy?.audience, lockedBoard);
        const flagAfter = (value: unknown, before: boolean) => (typeof value === 'boolean' ? value : before);
        const audienceAfter = effectiveBoardAudience(privacyUpdates.audience ?? policy?.audience, {
          isPublic: flagAfter(updateValues.isPublic, lockedBoard.isPublic),
          isUnlisted: flagAfter(updateValues.isUnlisted, lockedBoard.isUnlisted),
        });
        kioskAudienceChanged =
          lockedBoard.deletedAt === null &&
          lockedBoard.ownerId !== SYSTEM_BOARD_OWNER_ID &&
          (audienceBefore === 'public' || audienceBefore === 'unlisted') &&
          audienceAfter !== audienceBefore;
        const changesPrivacy =
          (updateValues.isPublic !== undefined && updateValues.isPublic !== lockedBoard.isPublic) ||
          (updateValues.isUnlisted !== undefined && updateValues.isUnlisted !== lockedBoard.isUnlisted) ||
          (updateValues.hideLocation !== undefined && updateValues.hideLocation !== lockedBoard.hideLocation) ||
          Object.keys(privacyUpdates).length > 0;
        if (changesPrivacy && lockedBoard.ownerId !== userId) {
          throw new GraphQLError('Only the owner can change board privacy', { extensions: { code: 'FORBIDDEN' } });
        }
        if (Object.keys(privacyUpdates).length > 0) {
          await tx
            .update(dbSchema.resourcePrivacy)
            .set({
              ...privacyUpdates,
              updatedAt: new Date(),
              revision: sql`${dbSchema.resourcePrivacy.revision} + 1`,
            })
            .where(policyCondition);
        }
      }
      const rows = await tx
        .update(dbSchema.userBoards)
        .set(updateValues)
        .where(eq(dbSchema.userBoards.id, board.id))
        .returning();
      // Someone other than the creator changed it: on the record, in the same
      // transaction, against the board as it is now.
      await recordStaffBoardEdit(tx, {
        actorUserId: userId,
        board: {
          id: board.id,
          ownerId: lockedBoard.ownerId,
          gymId: lockedBoard.gymId == null ? null : Number(lockedBoard.gymId),
          boardType: lockedBoard.boardType,
        },
        mutation: access === 'admin' ? 'adminUpdateBoard' : 'updateBoard',
        fields: changedBoardFields(validatedInput, board),
        actorRole: access === 'admin' ? 'global_admin' : undefined,
        reason: audit?.reason,
        details: audit?.details,
      });
      return rows;
    });
    [updated] = updatedRows;
  } catch (error) {
    throwIfBoardSerialConflict(error);
    throw error;
  }

  // A Public or Unlisted board whose audience changes may drop out of a
  // kiosk's reach: going private takes it out of the anon-readable set, and
  // going Unlisted takes it away from kiosks that hold only its numeric id.
  // Either way the preview producer goes quiet and kiosks would keep the last
  // snapshot, so publish a tombstone. Each kiosk stream treats it as a wake,
  // rechecks access and re-derives its snapshot. The "was anon-readable" gate
  // uses the locked pre-update row: a board that was never anon-readable must
  // not get a publish on its channel at all (that alone would leak "something
  // changed here" to anyone who guessed the board id).
  if (kioskAudienceChanged) {
    try {
      await publishBoardQueuePreviewTombstoneForBoard(board.id);
    } catch (error) {
      // A pubsub hiccup must never fail the edit itself. Nothing else wakes
      // the kiosk, so it keeps its last snapshot until it reconnects.
      logger.error('Failed to publish board queue preview tombstone after a visibility change', {
        boardId: board.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // Update PostGIS location column (guarded — see syncLocationGeography)
  if (validatedInput.latitude !== undefined || validatedInput.longitude !== undefined) {
    await syncLocationGeography({
      table: 'user_boards',
      id: updated.id,
      latitude: validatedInput.latitude ?? updated.latitude,
      longitude: validatedInput.longitude ?? updated.longitude,
      operation: 'updateBoard',
    });
  }

  if (access === 'admin') {
    logger.info('Admin updated registered board', {
      actorId: userId,
      boardUuid: updated.uuid,
      changedFields: Object.keys(validatedInput).filter(
        (field) => field !== 'boardUuid' && field !== 'allowDuplicateConfig',
      ),
    });
  }
  return updated;
}

export const socialBoardMutations = {
  /**
   * Record the (serial, board config) the current user was on when connecting
   * to a controller over BLE. Replaces the deleted REST route
   * POST /api/internal/board-serials. Upserts into userBoardSerials keyed by
   * (userId, serialNumber), capturing the API level advertised after the `@` in
   * the device name. Returns the stored recording, or null when the user already
   * has a saved board whose config matches the connect (nothing to record).
   */
  recordBoardSerial: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    // Dedicated `recordBoardSerial` namespace so this 30/min budget is isolated
    // from the shared 'default' bucket. requireAuthenticated already rejects
    // anonymous callers before any DB work, so an unauthenticated flood never
    // reaches here — the per-user limit (in-memory + Redis, keyed on the
    // validated token's userId) replaces the deleted REST route's IP guard,
    // which only existed to throttle that pre-auth path.
    await applyRateLimit(ctx, 30, 'recordBoardSerial');

    const validatedInput = validateInput(RecordBoardSerialInputSchema, input, 'input');
    const userId = ctx.userId!;
    const { serialNumber, boardName, layoutId, sizeId, setIds, apiLevel, boardUuid } = validatedInput;

    // If the user already has a saved board for this controller AND its config
    // matches, the recording adds nothing — skip the write and return null. The
    // saved board stays authoritative for serial→board lookups; recordings only
    // exist to provide a fallback and to detect drift when the configs differ.
    const [savedMatch] = await db
      .select({
        boardType: dbSchema.userBoards.boardType,
        layoutId: dbSchema.userBoards.layoutId,
        sizeId: dbSchema.userBoards.sizeId,
        setIds: dbSchema.userBoards.setIds,
      })
      .from(dbSchema.userBoards)
      .where(
        and(
          eq(dbSchema.userBoards.ownerId, userId),
          // Scoped to the board type this connect reported. The owner may hold
          // both a Kilter and a Tension board on this serial, and an unscoped
          // `.limit(1)` would pick between them arbitrarily — half the time
          // reading the other controller's board, failing the config comparison
          // below and recording a row that adds nothing.
          eq(dbSchema.userBoards.boardType, boardName),
          eq(dbSchema.userBoards.serialNumber, serialNumber),
          isNull(dbSchema.userBoards.deletedAt),
        ),
      )
      .limit(1);

    if (
      savedMatch &&
      savedMatch.boardType === boardName &&
      Number(savedMatch.layoutId) === layoutId &&
      Number(savedMatch.sizeId) === sizeId &&
      normaliseSetIds(savedMatch.setIds) === normaliseSetIds(setIds)
    ) {
      return null;
    }

    // Validate boardUuid before linking: only persist the link if the user can
    // legitimately reach the board (owner or public). A forged/unauthorised uuid
    // is silently dropped to null so it can't attach the controller to someone
    // else's private board.
    let linkedBoardUuid: string | null = null;
    if (boardUuid) {
      const [allowed] = await db
        .select({ uuid: dbSchema.userBoards.uuid })
        .from(dbSchema.userBoards)
        .where(
          and(
            eq(dbSchema.userBoards.uuid, boardUuid),
            isNull(dbSchema.userBoards.deletedAt),
            or(eq(dbSchema.userBoards.ownerId, userId), eq(dbSchema.userBoards.isPublic, true)),
          ),
        )
        .limit(1);
      if (allowed) {
        linkedBoardUuid = boardUuid;
      }
    }

    // Coalesce to an explicit null rather than letting `undefined` fall through.
    // On the insert path the two are equivalent, but in the onConflictDoUpdate
    // `set` below Drizzle omits `undefined` columns from the UPDATE — which would
    // preserve a stale api_level from a previous connect instead of recording
    // what *this* connect observed. The explicit null keeps the row honest.
    const apiLevelValue = apiLevel ?? null;

    // `boardUuid` is the one column this upsert must never overwrite. The board
    // presence resolver writes the same column (rememberBoardForSerial) on the
    // same BLE connect, and it is the writer that actually decides which wall
    // the climber is on — this mutation only knows which board the route
    // happened to be showing, which for most climbers is the auto-named
    // onboarding template. Whichever landed last used to win, so a first
    // connect could pin someone to that template permanently: the saved-board
    // early return above means the link is then never rewritten.
    //
    // Fill-only-when-null settles it. The recording still establishes the link
    // for a client that never reaches the resolver, and never fights the
    // resolver when it does. The COALESCE reads the stored row, so the outcome
    // is the same whichever of the two writers lands first. Omitted entirely
    // when this connect resolved no board, so a bare reconnect can't blank the
    // column either.
    const boardLinkUpdate = linkedBoardUuid
      ? { boardUuid: sql`coalesce(${dbSchema.userBoardSerials.boardUuid}, ${linkedBoardUuid})` }
      : {};

    // Board row first, pointer row second — the order every other serial-pointer
    // writer follows (pointer healing, serial resolution, the explicit choice,
    // the dedupe merge). Left bare, this upsert takes the (userId, serialNumber)
    // row lock first and only then, in the end-of-statement referential-integrity
    // check on `board_uuid`, asks for FOR KEY SHARE on the referenced user_boards
    // row. Those writers hold that board row FOR UPDATE (which conflicts with KEY
    // SHARE) before they touch the same pointer row, so the two orders close a
    // deadlock cycle and PostgreSQL kills one of them — for the dedupe script,
    // that aborts the whole cluster transaction.
    //
    // Taking the FK's KEY SHARE lock up front puts this path in the shared order.
    // It must NOT instead take the per-serial advisory lock: acquiring the serial
    // before waiting on the board row is the same inversion, just one hop further
    // out. A null `board_uuid` runs no RI check, so it needs no board lock.
    await db.transaction(async (tx) => {
      if (linkedBoardUuid) {
        await tx
          .select({ uuid: dbSchema.userBoards.uuid })
          .from(dbSchema.userBoards)
          .where(eq(dbSchema.userBoards.uuid, linkedBoardUuid))
          .for('key share');
      }

      await tx
        .insert(dbSchema.userBoardSerials)
        .values({
          userId,
          serialNumber,
          boardName,
          layoutId,
          sizeId,
          setIds,
          apiLevel: apiLevelValue,
          boardUuid: linkedBoardUuid,
        })
        .onConflictDoUpdate({
          // Matches `user_board_serials_unique_user_serial`, which carries
          // `board_name`: Aurora reuses a serial across board apps, so a Kilter
          // `#12345` and a Tension `#12345` are separate recordings. Drop the
          // board name here and the upsert stops matching the index — every
          // connect would insert instead of updating.
          target: [
            dbSchema.userBoardSerials.userId,
            dbSchema.userBoardSerials.boardName,
            dbSchema.userBoardSerials.serialNumber,
          ],
          set: {
            boardName,
            layoutId,
            sizeId,
            setIds,
            apiLevel: apiLevelValue,
            ...boardLinkUpdate,
            updatedAt: new Date(),
          },
        });
    });

    const [row] = await db
      .select({
        serialNumber: dbSchema.userBoardSerials.serialNumber,
        boardName: dbSchema.userBoardSerials.boardName,
        layoutId: dbSchema.userBoardSerials.layoutId,
        sizeId: dbSchema.userBoardSerials.sizeId,
        setIds: dbSchema.userBoardSerials.setIds,
        apiLevel: dbSchema.userBoardSerials.apiLevel,
        updatedAt: dbSchema.userBoardSerials.updatedAt,
        boardUuid: dbSchema.userBoardSerials.boardUuid,
        boardSlug: dbSchema.userBoards.slug,
      })
      .from(dbSchema.userBoardSerials)
      .leftJoin(
        dbSchema.userBoards,
        and(eq(dbSchema.userBoards.uuid, dbSchema.userBoardSerials.boardUuid), isNull(dbSchema.userBoards.deletedAt)),
      )
      .where(
        and(
          eq(dbSchema.userBoardSerials.userId, userId),
          // Same three-part key as the upsert target — without `boardName` this
          // could read back the OTHER board type's recording for the same serial.
          eq(dbSchema.userBoardSerials.boardName, boardName),
          eq(dbSchema.userBoardSerials.serialNumber, serialNumber),
        ),
      )
      .limit(1);

    // The upsert above always writes a row, so the re-select can only come back
    // empty under a concurrent delete of this exact (userId, boardName,
    // serialNumber). Guard
    // it so that race surfaces as a clean GraphQL error instead of an untyped
    // "cannot read property of undefined" crash.
    if (!row) {
      throw new Error('Failed to record board serial');
    }

    return {
      serialNumber: row.serialNumber,
      boardName: row.boardName,
      layoutId: Number(row.layoutId),
      sizeId: Number(row.sizeId),
      setIds: row.setIds,
      apiLevel: row.apiLevel,
      updatedAt: row.updatedAt.toISOString(),
      boardUuid: row.boardUuid,
      boardSlug: row.boardSlug,
    };
  },

  /**
   * Create a new board
   */
  createBoard: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'createBoard');

    const validatedInput = validateInput(CreateBoardInputSchema, input, 'input');
    await assertKnownBoardConfig(
      validatedInput.boardType,
      validatedInput.layoutId,
      validatedInput.sizeId,
      validatedInput.setIds,
    );
    const userId = ctx.userId!;

    // Before the duplicate guard, so the `allowDuplicateConfig` bypass — the one
    // path that can add unlimited same-config boards — is capped too.
    await assertBoardCapNotReached(userId);

    const incomingLocation = {
      latitude: validatedInput.latitude ?? null,
      longitude: validatedInput.longitude ?? null,
      locationName: validatedInput.locationName ?? null,
    };

    // Reject an accidental re-submit, but never a genuine second board. A config
    // tuple alone doesn't identify a wall — the same MoonBoard 2024 exists at
    // every gym that owns one — so the guard is config AND place, and the user
    // can override it once they've confirmed the two walls really are different
    // (#4166). Set-id equality is settled in JS, not SQL: the stored order is
    // whatever the board was created with, so '25,26,27,24' and '24,25,26,27'
    // are the same board but not the same string.
    if (validatedInput.allowDuplicateConfig) {
      // The guard is skipped only on the user's say-so, so leave a trail: this is
      // the one path that can add an unlimited number of same-config boards, and
      // without a log there'd be nothing separating a genuine two-gym create from
      // a script setting the flag on every call.
      logger.info('createBoard: duplicate-config guard bypassed by explicit confirmation', {
        userId,
        boardType: validatedInput.boardType,
        layoutId: validatedInput.layoutId,
        sizeId: validatedInput.sizeId,
        hasLocation:
          !!validatedInput.locationName || (validatedInput.latitude != null && validatedInput.longitude != null),
      });
    } else {
      const existing = await findOwnedBlockingDuplicate({
        ownerId: userId,
        boardType: validatedInput.boardType,
        layoutId: validatedInput.layoutId,
        sizeId: validatedInput.sizeId,
        incoming: { setIds: validatedInput.setIds, ...incomingLocation },
      });

      if (existing) {
        // The caller is always the owner here, so the full identity is theirs to see.
        throw duplicateBoardConfigError(existing, { includeIdentity: true });
      }
    }

    const uuid = uuidv4();
    const slug = await generateUniqueSlug(validatedInput.name);

    // The existing-wall recheck (#8151, docs/product/existing-wall-check.md).
    // Opt-in: a client that doesn't send `existingWallCheck` gets exactly the
    // behaviour from before it existed. It only runs for a board without a
    // serial (the serial guard already settles those) and only once the board
    // lands on a gym. Spray walls have their own setup and never run it.
    const wallCheckMode =
      validatedInput.existingWallCheck != null &&
      !validatedInput.serialNumber &&
      !isSprayBoardType(validatedInput.boardType)
        ? validatedInput.existingWallCheck
        : null;
    const wallCheckDraft = {
      boardType: validatedInput.boardType,
      layoutId: validatedInput.layoutId,
      sizeId: validatedInput.sizeId,
      setIds: validatedInput.setIds,
    };
    // The scope (which gyms' walls count) is read on the pool, always BEFORE the
    // insert's transaction opens. Inside the transaction only the lock and the
    // wall read run, on the transaction itself, so a create never holds its
    // transaction's connection while it waits for a second one.
    const checkExistingWalls = (scope: WallScope, transaction?: DbTransaction) =>
      wallCheckMode == null
        ? Promise.resolve()
        : assertNoExistingWalls({
            scope,
            draft: wallCheckDraft,
            viewerId: userId,
            mode: wallCheckMode,
            acknowledgedWallUuids: validatedInput.acknowledgedWallUuids ?? [],
            transaction,
          });

    // Resolve the gym this board belongs to. An explicit gymUuid goes through the
    // shared link gate (owner/admin, or a nearby public gym the caller is adding
    // their own board to); otherwise infer one from the location.
    let gymId: number | null = null;
    // The gyms whose walls the recheck reads, once a gym is known. Null when the
    // recheck is off or the board lands on no gym.
    let wallCheckScope: WallScope | null = null;
    let mintGymNamed: string | null = null;

    if (validatedInput.gymUuid) {
      if (wallCheckMode != null) {
        // Before the link gate, so a create refused over an existing wall never
        // spends the climber's 5/min foreign-gym link bucket. Only for a gym the
        // caller may see: a missing or hidden private gym goes on to the gate,
        // which refuses it as "Gym not found" exactly as before, rather than
        // this check answering differently for it.
        const requestedGym = await resolveCanonicalGymByUuid(validatedInput.gymUuid);
        if (requestedGym && (requestedGym.isPublic || (await userCanEditGym(requestedGym, userId)))) {
          wallCheckScope = await collectWallScope({ kind: 'gym', gym: requestedGym });
          await checkExistingWalls(wallCheckScope);
        }
      }
      const gym = await requireBoardGymLinkAccess({
        ctx,
        gymUuid: validatedInput.gymUuid,
        userId,
        boardOwnerId: userId,
        boardLatitude: incomingLocation.latitude,
        boardLongitude: incomingLocation.longitude,
      });
      gymId = gym.id;
      // The gate resolves the same canonical gym, so the early scope is reused.
      // It is only missing when the early run was skipped for a gym the caller
      // can't see, which the gate has just let through for its owner or admin.
      if (wallCheckMode != null && (wallCheckScope == null || wallCheckScope.selectedGymId !== gym.id)) {
        wallCheckScope = await collectWallScope({ kind: 'gym', gym });
      }
    } else {
      const resolution = await resolveAutoGymForBoard({
        userId,
        locationName: incomingLocation.locationName,
        latitude: incomingLocation.latitude,
        longitude: incomingLocation.longitude,
      });
      if (resolution.action === 'attach') {
        gymId = resolution.gymId;
        if (wallCheckMode != null) {
          const [attachedGym] = await db
            .select()
            .from(dbSchema.gyms)
            .where(and(eq(dbSchema.gyms.id, resolution.gymId), isNull(dbSchema.gyms.deletedAt)))
            .limit(1);
          // The resolver just picked this gym as live. Gone a moment later means
          // it was deleted or merged in between; fail rather than create without
          // the check the client asked for.
          if (!attachedGym) {
            throw new Error('The gym for this board changed while it was being added. Try again.');
          }
          wallCheckScope = await collectWallScope({ kind: 'gym', gym: attachedGym });
        }
      } else if (resolution.action === 'mint') {
        mintGymNamed = resolution.name;
        // Minting a new gym: the walls that count are on public, listed gyms
        // within 150 m of the typed location. Without coordinates there is no
        // "nearby" to search.
        if (wallCheckMode != null && incomingLocation.latitude != null && incomingLocation.longitude != null) {
          wallCheckScope = await collectWallScope({
            kind: 'point',
            latitude: incomingLocation.latitude,
            longitude: incomingLocation.longitude,
          });
        }
      }
    }

    // One insert path for every case. The gym mint, when there is one, shares the
    // board's transaction so we never leave a gym with no board behind. Every
    // path — the mint, the mint-failure fallback, and the plain insert — runs
    // inside a transaction because `lockAndAssertBoardSerialAvailable` has to
    // hold the serial's advisory lock across BOTH its guard read and the insert.
    // An insert outside one reopens the cross-owner duplicate-serial race the
    // guard exists to close (#3407). The PostGIS writes deliberately sit OUTSIDE
    // the transaction — see below.
    let board: typeof dbSchema.userBoards.$inferSelect;
    let mintedGymId: number | null = null;

    // New boards are public unless the caller says otherwise; the exact
    // location stays hidden until the owner shares it. Old clients send only the
    // legacy booleans, and a create with none of them lands public with its
    // location hidden and no policy row (see hasPrivacyInput below). An explicit
    // isPublic: false wins over isUnlisted, as it did on the old two-switch form.
    // A gym never changes the board's own location choice: a viewer the owner
    // hid it from sees a public gym's listed place instead (projectBoardLocation).
    const resolveCreateBoard = () => {
      if (validatedInput.isPublic === false) {
        return 'only_me' as const;
      }
      if (validatedInput.isUnlisted) {
        return 'unlisted' as const;
      }
      return 'public' as const;
    };
    const audience = validatedInput.audience ?? resolveCreateBoard();
    const locationAudience =
      validatedInput.locationAudience ?? (validatedInput.hideLocation === false ? 'public' : 'only_me');
    const privacyValues = { kind: 'board' as const, resourceId: uuid, ownerId: userId, audience, locationAudience };
    // A policy row records a choice made with the modern privacy controls.
    // Legacy booleans keep their original roundtrip until the owner makes one.
    const hasPrivacyInput = validatedInput.audience !== undefined || validatedInput.locationAudience !== undefined;
    const boardValues = {
      uuid,
      slug,
      ownerId: userId,
      boardType: validatedInput.boardType,
      layoutId: validatedInput.layoutId,
      sizeId: validatedInput.sizeId,
      setIds: validatedInput.setIds,
      name: validatedInput.name,
      description: validatedInput.description ?? null,
      locationName: incomingLocation.locationName,
      latitude: incomingLocation.latitude,
      longitude: incomingLocation.longitude,
      isPublic: audience === 'public' || (!hasPrivacyInput && audience === 'unlisted'),
      isUnlisted: audience === 'unlisted',
      hideLocation: locationAudience !== 'public',
      isOwned: validatedInput.isOwned ?? true,
      angle: validatedInput.angle ?? 40,
      isAngleAdjustable: validatedInput.isAngleAdjustable ?? true,
      hasLeds: validatedInput.hasLeds ?? true,
      litByWallDevice: validatedInput.litByWallDevice ?? false,
      serialNumber: validatedInput.serialNumber ?? null,
      timerName: validatedInput.timerName ?? null,
    };

    // The ONE way this resolver is allowed to insert a board without a gym mint.
    // Both callers below go through it so neither can drift back into a bare,
    // unlocked insert: the guard has to read and insert under the same serial
    // lock, and the fallback re-runs it because a competing create can commit in
    // the window between the mint's guard and this one.
    const insertGuardedBoard = async (linkedGymId: number | null) => {
      try {
        return await db.transaction(async (tx) => {
          // The authoritative existing-wall check: under the gym-wall locks, so a
          // concurrent create of the same wall is seen. Gym locks before the
          // serial lock. A no-op without `existingWallCheck`.
          if (linkedGymId != null && wallCheckScope != null) {
            await checkExistingWalls(wallCheckScope, tx);
          }
          await lockAndAssertBoardSerialAvailable(tx, validatedInput, userId);
          // The gym was read outside this transaction; a `deleteGym` since
          // then must not get a board linked to it. Last lock, as the insert's
          // foreign-key check would take it.
          if (linkedGymId != null) {
            await lockLiveGymForBoardLink(linkedGymId, tx);
          }
          const [insertedBoard] = await tx
            .insert(dbSchema.userBoards)
            .values({ ...boardValues, gymId: linkedGymId })
            .returning();
          if (hasPrivacyInput) {
            await tx.insert(dbSchema.resourcePrivacy).values(privacyValues);
          }
          return insertedBoard;
        });
      } catch (error) {
        throwIfBoardSerialConflict(error);
        throw error;
      }
    };

    if (mintGymNamed != null) {
      const gymName = mintGymNamed;
      // Set when the existing-wall recheck inside the mint's transaction throws,
      // so the catch below can tell it apart from a gym-creation failure.
      let wallRecheckFailed = false;
      try {
        const gymUuid = uuidv4();
        const gymSlug = await generateUniqueGymSlug(gymName);
        const result = await db.transaction(async (tx) => {
          if (wallCheckScope != null) {
            try {
              await checkExistingWalls(wallCheckScope, tx);
            } catch (error) {
              wallRecheckFailed = true;
              throw error;
            }
          }
          await lockAndAssertBoardSerialAvailable(tx, validatedInput, userId);

          const [newGym] = await tx
            .insert(dbSchema.gyms)
            .values({
              uuid: gymUuid,
              slug: gymSlug,
              ownerId: userId,
              name: gymName,
              // A gym is listed with its coordinates and name, so it is public
              // only when the board is listed publicly AND its exact location is
              // shown. A hidden location or an unlisted (link-only) board must
              // never publish its address through a minted gym: a home wall's
              // typed location mints a gym too, and stays private here.
              isPublic: audience === 'public' && locationAudience === 'public',
              latitude: incomingLocation.latitude,
              longitude: incomingLocation.longitude,
            })
            .returning();

          const [newBoard] = await tx
            .insert(dbSchema.userBoards)
            .values({ ...boardValues, gymId: newGym.id })
            .returning();

          if (hasPrivacyInput) {
            await tx.insert(dbSchema.resourcePrivacy).values(privacyValues);
          }
          return { newGym, newBoard };
        });
        mintedGymId = result.newGym.id;
        board = result.newBoard;
      } catch (error) {
        throwIfBoardSerialConflict(error);
        // The serial guard is a product decision, not an auto-gym failure. Never
        // swallow it and retry the insert below — that fallback would create the
        // very cross-owner duplicate the guard just refused.
        if (error instanceof GraphQLError && error.extensions.code === 'BOARD_SERIAL_EXISTS') {
          throw error;
        }
        // Likewise ANY failure of the existing-wall recheck the client asked for:
        // its refusal, and equally a lookup or lock that failed. The fallback
        // inserts the board with no gym, so it never runs the check; falling back
        // would create the board unchecked. The fallback is for gym creation
        // failing, nothing else.
        if (wallRecheckFailed) {
          throw error;
        }
        // The gym couldn't be minted; still create the board, unlinked, rather
        // than failing the whole create.
        logger.error('Auto-gym creation failed, creating board without gym:', error);
        board = await insertGuardedBoard(null);
      }
    } else {
      board = await insertGuardedBoard(gymId);
    }

    // Populate the PostGIS `location` columns. These run AFTER the transaction,
    // each guarded on its own inside syncLocationGeography — see that helper for
    // why a failure here must never fail the mutation.
    if (incomingLocation.latitude != null && incomingLocation.longitude != null) {
      const { latitude, longitude } = incomingLocation;

      if (mintedGymId != null) {
        await syncLocationGeography({
          table: 'gyms',
          id: mintedGymId,
          latitude,
          longitude,
          operation: 'createBoard',
        });
      }

      await syncLocationGeography({
        table: 'user_boards',
        id: board.id,
        latitude,
        longitude,
        operation: 'createBoard',
      });
    }

    return enrichBoard(board, userId);
  },

  /**
   * Update a board's metadata
   */
  updateBoard: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    const updated = await updateBoardRecord(input, ctx);
    return enrichBoard(updated, ctx.userId!);
  },

  /**
   * Soft-delete a board: its creator, the gym's owner or admin on a SYSTEM
   * board, or a global admin (`requireBoardDeleteAccess`).
   */
  deleteBoard: async (_: unknown, { boardUuid }: { boardUuid: string }, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'deleteBoard');

    validateInput(UUIDSchema, boardUuid, 'boardUuid');
    const userId = ctx.userId!;

    const [board] = await db
      .select({
        id: dbSchema.userBoards.id,
        uuid: dbSchema.userBoards.uuid,
        ownerId: dbSchema.userBoards.ownerId,
        gymId: dbSchema.userBoards.gymId,
        boardType: dbSchema.userBoards.boardType,
      })
      .from(dbSchema.userBoards)
      .where(and(eq(dbSchema.userBoards.uuid, boardUuid), isNull(dbSchema.userBoards.deletedAt)))
      .limit(1);

    if (!board) {
      throw new Error('Board not found');
    }

    await requireBoardDeleteAccess(userId, board);

    let retractPreview = false;

    if (isSprayBoardType(board.boardType)) {
      // Every caller, including older apps, must tombstone the wall and retract
      // its feed and public photo. Load lazily because spray-walls uses board
      // authorization helpers from this module. deleteSprayWall rechecks this
      // same deletion gate after its account/wall locks, against the current
      // gym, and records a non-owner delete.
      const { sprayWallMutations } = await import('../board/spray-walls');
      await sprayWallMutations.deleteSprayWall(
        _,
        {
          uuid: boardUuid,
          beforeBoardDelete: async (_currentBoard, tx) => {
            retractPreview = await canAccessResource('board', boardUuid, null, tx);
          },
        },
        ctx,
      );
    } else {
      await transactionWithAfterCommit(async (tx) => {
        const [currentBoard] = await tx
          .select()
          .from(dbSchema.userBoards)
          .where(and(eq(dbSchema.userBoards.id, board.id), isNull(dbSchema.userBoards.deletedAt)))
          .limit(1)
          .for('update');
        if (!currentBoard) {
          throw new Error('Board not found');
        }
        const actorRole = await requireBoardDeleteAccess(userId, currentBoard, tx);
        retractPreview = await canAccessResource('board', boardUuid, null, tx);

        // Freeze it too, so a later sync cannot resurrect the removed board.
        const deletedAt = new Date();
        await tx
          .update(dbSchema.userBoards)
          .set({ deletedAt, syncFrozenAt: deletedAt })
          .where(eq(dbSchema.userBoards.id, board.id));
        // Reports about the board close as deleted; a creator hears when it wasn't them.
        await onBoardDeleted(tx, { board: currentBoard, actorUserId: userId, actorRole });
        if (actorRole !== 'board_owner') {
          await recordBoardModerationEvent(tx, {
            boardId: board.id,
            gymId: currentBoard.gymId,
            actorUserId: userId,
            actorRole,
            action: 'deleted',
            details: { mutation: 'deleteBoard' },
          });
        }
      });
    }

    // Use the policy before deletion, including system-owned and Unlisted
    // boards. Private channels must not reveal the timing of a deletion.
    if (retractPreview) {
      try {
        await publishBoardQueuePreviewTombstoneForBoard(board.id);
      } catch (error) {
        logger.warn('Failed to publish board queue preview tombstone on board delete', {
          boardId: board.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return true;
  },

  /**
   * Follow a board
   */
  followBoard: async (
    _: unknown,
    { input }: { input: { boardUuid: string } },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 20, 'followBoard');

    const validatedInput = validateInput(FollowBoardInputSchema, input, 'input');
    const userId = ctx.userId!;

    return db.transaction(
      async (tx) => {
        // Keep the active-row check and follow insert under one shared board
        // lock. Concurrent followers can share it, while merge/privacy/delete
        // writers must either finish first or wait until this follow commits.
        const [board] = await tx
          .select({
            uuid: dbSchema.userBoards.uuid,
            ownerId: dbSchema.userBoards.ownerId,
            isPublic: dbSchema.userBoards.isPublic,
            boardType: dbSchema.userBoards.boardType,
          })
          .from(dbSchema.userBoards)
          .where(and(eq(dbSchema.userBoards.uuid, validatedInput.boardUuid), isNull(dbSchema.userBoards.deletedAt)))
          .limit(1)
          .for('share');

        if (!board) {
          throw new Error('Board not found');
        }

        // Anyone who can open the board by its uuid may save it: a member of a
        // Followers or Invite-only board, a holder of an Unlisted board's link.
        // Read under the board's share lock, which privacy writers wait on, so a
        // removal that commits first wins. Spray walls keep their own rules and
        // the old public-only check.
        const mayFollow =
          board.ownerId === userId ||
          (isSprayBoardType(board.boardType)
            ? board.isPublic
            : await canAccessResource('board', board.uuid, userId, tx));
        if (!mayFollow) {
          throw new Error('Cannot follow a private board');
        }

        await tx
          .insert(dbSchema.boardFollows)
          .values({
            userId,
            boardUuid: board.uuid,
          })
          .onConflictDoNothing();

        return true;
      },
      { isolationLevel: 'read committed' },
    );
  },

  /**
   * Unfollow a board
   */
  unfollowBoard: async (
    _: unknown,
    { input }: { input: { boardUuid: string } },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 20, 'unfollowBoard');

    const validatedInput = validateInput(FollowBoardInputSchema, input, 'input');
    const userId = ctx.userId!;

    return mutateBoardPreference(validatedInput.boardUuid, false, async (transaction, boardUuid) => {
      await transaction
        .delete(dbSchema.boardFollows)
        .where(and(eq(dbSchema.boardFollows.userId, userId), eq(dbSchema.boardFollows.boardUuid, boardUuid)));
    });
  },

  /**
   * Pin a board to the front of the viewer's board list (issue #4884).
   *
   * Idempotent, and deliberately so in a specific way: the ON CONFLICT keeps any
   * pin time already there rather than stamping a new one. Pins are ordered by
   * `pinned_at ASC`, so re-pinning an already-pinned board must not move it to
   * the back of the pins.
   */
  pinBoard: async (_: unknown, { input }: { input: { boardUuid: string } }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 20, 'pinBoard');

    const validatedInput = validateInput(PinBoardInputSchema, input, 'input');
    const userId = ctx.userId!;

    return mutateBoardPreference(validatedInput.boardUuid, true, async (transaction, boardUuid) => {
      await transaction
        .insert(dbSchema.userBoardActivity)
        .values({ userId, boardUuid, pinnedAt: new Date() })
        .onConflictDoUpdate({
          target: [dbSchema.userBoardActivity.userId, dbSchema.userBoardActivity.boardUuid],
          // COALESCE keeps an existing pin's original time. Only pinnedAt is
          // touched — clobbering lastUsedAt here would reset the recency of a
          // board you just pinned.
          set: {
            pinnedAt: sql`COALESCE(${dbSchema.userBoardActivity.pinnedAt}, now())`,
            updatedAt: new Date(),
          },
        });
    });
  },

  /**
   * Unpin a board. Idempotent — an unknown or never-pinned board returns true
   * rather than an error, so a double-tap can't surface a failure. No access
   * check: the row is the viewer's own, and removing your own pin is always
   * allowed (same reasoning as unpinPlaylist).
   */
  unpinBoard: async (_: unknown, { input }: { input: { boardUuid: string } }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 20, 'unpinBoard');

    const validatedInput = validateInput(PinBoardInputSchema, input, 'input');
    const userId = ctx.userId!;

    // The row is kept, not deleted — it still carries last_used_at.
    return mutateBoardPreference(validatedInput.boardUuid, false, async (transaction, boardUuid) => {
      await transaction
        .update(dbSchema.userBoardActivity)
        .set({ pinnedAt: null, updatedAt: new Date() })
        .where(and(eq(dbSchema.userBoardActivity.userId, userId), eq(dbSchema.userBoardActivity.boardUuid, boardUuid)));
    });
  },

  /**
   * Record that the viewer opened this board — the recency half of the
   * "Your boards" ordering (issue #4884).
   *
   * Gated on "the board exists and isn't deleted", NOT on owning or following
   * it. The client fires this the moment the active board changes, while
   * `useActivateBoard` only follows a newly discovered board afterwards
   * (fire-and-forget) — so an owns-or-follows gate would reject the very first
   * open of a gym board found over BLE or a deep link, and that board would then
   * sort last as "never used". The row is per-user and only affects that user's
   * own ordering, so there is nothing here worth gating.
   */
  recordBoardOpened: async (_: unknown, { input }: { input: { boardUuid: string } }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    // Higher than pin/unpin: this also fires on cold start.
    await applyRateLimit(ctx, 30, 'recordBoardOpened');

    const validatedInput = validateInput(RecordBoardOpenedInputSchema, input, 'input');
    const userId = ctx.userId!;

    return mutateBoardPreference(validatedInput.boardUuid, true, async (transaction, boardUuid) => {
      const now = new Date();

      await transaction
        .insert(dbSchema.userBoardActivity)
        .values({ userId, boardUuid, lastUsedAt: now })
        .onConflictDoUpdate({
          target: [dbSchema.userBoardActivity.userId, dbSchema.userBoardActivity.boardUuid],
          // GREATEST, not a plain assignment: a delayed or replayed call must
          // never drag the timestamp backwards. pinnedAt is untouched.
          set: {
            lastUsedAt: sql`GREATEST(${dbSchema.userBoardActivity.lastUsedAt}, excluded.last_used_at)`,
            updatedAt: now,
          },
        });
    });
  },
};
