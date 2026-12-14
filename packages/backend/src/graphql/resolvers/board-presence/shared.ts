import { GraphQLError } from 'graphql';
import { canAccessBoard, canAccessResource } from '../../../services/privacy';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { SQLWrapper } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { createHash } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import type { BoardConnectionHolder, ResolvedBoard } from '@boardsesh/shared-schema';
import { normaliseSetIds } from '@boardsesh/board-config';
import { executeRows } from '@boardsesh/db/client';
import {
  SYSTEM_BOARD_OWNER_ID,
  SYSTEM_BOARD_OWNER_EMAIL,
  SYSTEM_BOARD_OWNER_NAME,
} from '@boardsesh/db/queries/constants';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import type { ProjectionGym } from '../../../services/board-location-projection';
import { pubsub } from '../../../pubsub/index';
import { logger } from '../../../utils/logger';
import { isUniqueViolation } from '../../../utils/postgres-errors';
import { currentStoreSystemBoardOwnerConfiguration } from '../../../auth/current-store/authority-configuration';
import { ensureSelectedSystemBoardOwner } from '../../../auth/current-store/system-board-owner';
import { assertLegacyIdentityWriterAllowed } from '../../../auth/current-store/identity-writer-gate';
import { transactionSettings } from '../../../auth/current-store/command-context';
import { assertKnownBoardConfig } from './board-catalog';
import { lockBoardSerialWrite, type BoardSerialWriteCommandDb } from '../board-serial-write-lock';
import {
  assertSprayBoardIsReadable,
  sprayLayoutIsReadable,
  sprayLayoutIsReadableWithCapability,
} from '../climbs/spray-read-access';

/**
 * Validate the `boardId` argument is a positive integer. The SDL types it as
 * `Int!`, but GraphQL won't reject 0/negative/float-coerced values, and a
 * bogus id would key a presence channel nobody else is on.
 */
export function assertValidBoardId(boardId: number): number {
  if (!Number.isInteger(boardId) || boardId <= 0) {
    throw new GraphQLError('boardId must be a positive integer');
  }
  return boardId;
}

export { SYSTEM_BOARD_OWNER_ID };

export type ActivePresenceBoard = Pick<
  typeof dbSchema.userBoards.$inferSelect,
  'id' | 'name' | 'boardType' | 'layoutId' | 'sizeId' | 'setIds' | 'serialNumber' | 'angle'
>;

/**
 * The two columns that say WHOSE board a row is. Carried alongside
 * `ActivePresenceBoard` by the lookups that have to tell a climber's own wall
 * apart from the system-owned per-config shared feed (see
 * `isSharedConfigFeedBoard`). Kept off `ActivePresenceBoard` itself so the
 * serial-candidate and resolved-board shapes don't all have to grow a slug.
 */
export type PresenceBoardIdentity = Pick<typeof dbSchema.userBoards.$inferSelect, 'ownerId' | 'slug'>;

export function toResolvedBoard(board: ActivePresenceBoard, revealName = false): ResolvedBoard {
  return {
    boardId: Number(board.id),
    boardName: revealName ? board.name : defaultBoardName(board.boardType),
    boardType: board.boardType,
    layoutId: Number(board.layoutId),
    sizeId: Number(board.sizeId),
    setIds: board.setIds,
  };
}

/**
 * A board sharing a (now non-unique) serial, with the extra fields the
 * disambiguation picker needs. `locationName` and `gym` are the board's own,
 * unprojected: `toBoardCandidate` decides per viewer what of them, or of a
 * public gym's place, to show (`projectBoardLocation`). Nothing else may read
 * them out to a client.
 */
export type SerialCandidateBoard = {
  id: number;
  uuid: string;
  ownerId: string;
  name: string;
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  serialNumber: string | null;
  angle: number;
  isPublic: boolean;
  locationName: string | null;
  gymId: number | null;
  /** The board's live gym, or null. */
  gym: ProjectionGym | null;
};

export function candidateToActiveBoard(candidate: SerialCandidateBoard): ActivePresenceBoard {
  return {
    id: candidate.id,
    name: candidate.name,
    boardType: candidate.boardType,
    layoutId: candidate.layoutId,
    sizeId: candidate.sizeId,
    setIds: candidate.setIds,
    serialNumber: candidate.serialNumber,
    angle: candidate.angle,
  };
}

type BoardPresenceReadDb = Pick<typeof db, 'select'>;
type BoardPresenceWriteDb = Pick<typeof db, 'insert'>;
type BoardPresenceSerialTransactionDb = BoardPresenceReadDb & BoardSerialWriteCommandDb;
type BoardPresenceClaimDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

type ChosenBoardLookup = {
  board: ActivePresenceBoard;
  stalePointer?: { loserUuid: string; canonicalUuid: string };
};

/**
 * All active boards carrying this serial. Serials are no longer globally
 * unique (the supplier reuses them), so this can return many rows — the user
 * disambiguates. Oldest-first so the legacy auto-pick is deterministic.
 *
 * `advertisedBoardType` is the type in the connected controller's BLE device
 * name (`Tension Board#12345@3`). Aurora runs a separate serial sequence per
 * board app, so a Kilter `#12345` and a Tension `#12345` are different physical
 * controllers; when the caller knows the type, boards of any other type are not
 * candidates at all. Omitted by clients that predate the fix, which keep the old
 * type-blind behaviour.
 */
export async function findActiveBoardsBySerial(
  serial: string,
  readDb: BoardPresenceReadDb = db,
  advertisedBoardType?: string | null,
): Promise<SerialCandidateBoard[]> {
  const rows = await readDb
    .select({
      id: dbSchema.userBoards.id,
      uuid: dbSchema.userBoards.uuid,
      ownerId: dbSchema.userBoards.ownerId,
      name: dbSchema.userBoards.name,
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      sizeId: dbSchema.userBoards.sizeId,
      setIds: dbSchema.userBoards.setIds,
      serialNumber: dbSchema.userBoards.serialNumber,
      angle: dbSchema.userBoards.angle,
      isPublic: dbSchema.userBoards.isPublic,
      locationName: dbSchema.userBoards.locationName,
      gymId: dbSchema.userBoards.gymId,
      gym: {
        id: dbSchema.gyms.id,
        uuid: dbSchema.gyms.uuid,
        name: dbSchema.gyms.name,
        latitude: dbSchema.gyms.latitude,
        longitude: dbSchema.gyms.longitude,
        isPublic: dbSchema.gyms.isPublic,
        isListed: dbSchema.gyms.isListed,
        deletedAt: dbSchema.gyms.deletedAt,
      },
    })
    .from(dbSchema.userBoards)
    .leftJoin(dbSchema.gyms, and(eq(dbSchema.gyms.id, dbSchema.userBoards.gymId), isNull(dbSchema.gyms.deletedAt)))
    .where(
      and(
        eq(dbSchema.userBoards.serialNumber, serial),
        isNull(dbSchema.userBoards.deletedAt),
        advertisedBoardType ? eq(dbSchema.userBoards.boardType, advertisedBoardType) : undefined,
      ),
    )
    .orderBy(asc(dbSchema.userBoards.id));

  return rows.map((row) => ({
    id: Number(row.id),
    uuid: row.uuid,
    ownerId: row.ownerId,
    name: row.name,
    boardType: row.boardType,
    layoutId: Number(row.layoutId),
    sizeId: Number(row.sizeId),
    setIds: row.setIds,
    serialNumber: row.serialNumber,
    angle: Number(row.angle),
    isPublic: row.isPublic,
    locationName: row.locationName,
    gymId: row.gymId,
    // A left join yields an all-null object when the board has no live gym.
    gym: row.gym?.id != null ? { ...row.gym, id: Number(row.gym.id) } : null,
  }));
}

/** A board the caller had selected when they connected, plus what the serial claim needs. */
export type SelectedConnectBoard = ActivePresenceBoard & { uuid: string; ownerId: string; gymId: number | null };

/** A synced gym listing: the system-owned mirror of a wall that belongs to a gym. */
export function isSyncedGymListing(board: Pick<SelectedConnectBoard, 'ownerId' | 'gymId'>): boolean {
  return board.ownerId === SYSTEM_BOARD_OWNER_ID && board.gymId !== null;
}

/**
 * Whether a synced gym listing carries this serial *and* describes the wall
 * that just connected.
 *
 * The config comparison is the half that keeps a reused serial local. The LED
 * supplier hands the same serial to unrelated walls — 9 genuine cross-gym
 * reuses in production, 4 km to 7,400 km apart — so a listing at some other gym
 * with a different layout / size / hold sets says nothing about the controller
 * in front of this climber, and must not outrank the board they picked. Only a
 * listing that could actually BE this wall gets to. `normaliseSetIds` runs in
 * JS because synced catalog rows keep the upstream set-id string verbatim while
 * our own writers store the canonical form.
 */
export async function hasSyncedGymBoardForSerial(
  serial: string,
  config: { boardType: string; layoutId: number; sizeId: number; setIds: string },
  readDb: BoardPresenceReadDb = db,
  advertisedBoardType?: string | null,
): Promise<boolean> {
  const listings = await readDb
    .select({ setIds: dbSchema.userBoards.setIds })
    .from(dbSchema.userBoards)
    .where(
      and(
        eq(dbSchema.userBoards.serialNumber, serial),
        isNull(dbSchema.userBoards.deletedAt),
        eq(dbSchema.userBoards.ownerId, SYSTEM_BOARD_OWNER_ID),
        isNotNull(dbSchema.userBoards.gymId),
        advertisedBoardType ? eq(dbSchema.userBoards.boardType, advertisedBoardType) : undefined,
        eq(dbSchema.userBoards.boardType, config.boardType),
        eq(dbSchema.userBoards.layoutId, config.layoutId),
        eq(dbSchema.userBoards.sizeId, config.sizeId),
      ),
    );
  const connectedSetIds = normaliseSetIds(config.setIds);
  return listings.some((listing) => normaliseSetIds(listing.setIds) === connectedSetIds);
}

/**
 * The board the caller already had selected when the BLE connect landed (the
 * map finder / board picker choice), when it is reachable, active, and
 * genuinely describes the wall they just plugged into.
 *
 * The config equality check is what makes this safe to trust over serial
 * matching: a selection whose board type / layout / size / hold sets don't
 * match what the controller advertised is stale (they picked one wall and
 * walked to another), so the serial stays authoritative there. Set ids are
 * compared through `normaliseSetIds` because synced catalog boards store the
 * upstream string verbatim while our own writers store the canonical form.
 */
export async function findSelectedBoardForConnect(
  userId: string,
  boardUuid: string,
  config: { boardType: string; layoutId: number; sizeId: number; setIds: string },
  readDb: BoardPresenceReadDb = db,
): Promise<SelectedConnectBoard | undefined> {
  const [board] = await readDb
    .select({
      id: dbSchema.userBoards.id,
      uuid: dbSchema.userBoards.uuid,
      ownerId: dbSchema.userBoards.ownerId,
      name: dbSchema.userBoards.name,
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      sizeId: dbSchema.userBoards.sizeId,
      setIds: dbSchema.userBoards.setIds,
      serialNumber: dbSchema.userBoards.serialNumber,
      angle: dbSchema.userBoards.angle,
      gymId: dbSchema.userBoards.gymId,
    })
    .from(dbSchema.userBoards)
    .where(and(eq(dbSchema.userBoards.uuid, boardUuid), isNull(dbSchema.userBoards.deletedAt)))
    .limit(1);
  if (!board) {
    return undefined;
  }
  // The client names the picked board by uuid, which is its link: an Unlisted
  // board a climber opened by its link stays their pick when they connect.
  if (!(await canAccessResource('board', board.uuid, userId))) {
    return undefined;
  }
  if (!(await sprayLayoutIsReadable(board.boardType, Number(board.layoutId), userId))) {
    return undefined;
  }
  if (
    board.boardType !== config.boardType ||
    Number(board.layoutId) !== config.layoutId ||
    Number(board.sizeId) !== config.sizeId ||
    normaliseSetIds(board.setIds) !== normaliseSetIds(config.setIds)
  ) {
    return undefined;
  }
  return {
    ...board,
    id: Number(board.id),
    layoutId: Number(board.layoutId),
    sizeId: Number(board.sizeId),
    gymId: board.gymId === null ? null : Number(board.gymId),
  };
}

/**
 * Whether a connect may stamp its controller serial onto this board. Limited to
 * the caller's own boards and the system-owned synced catalog: a gym listing we
 * mirror is exactly the row that should learn its serial, whereas letting
 * anyone brand a stranger's board would redirect that serial for every climber
 * who connects to it afterwards.
 */
export function canClaimSerialForBoard(board: Pick<SelectedConnectBoard, 'ownerId'>, userId: string): boolean {
  return board.ownerId === userId || board.ownerId === SYSTEM_BOARD_OWNER_ID;
}

/**
 * Stamp a controller serial onto a board that carries none, so the next
 * climber's connect resolves straight to it instead of minting a private
 * duplicate. `WHERE serial_number IS NULL` makes a concurrent claim fail-safe —
 * the loser re-reads and binds the same board either way.
 *
 * Returns the refreshed board. Never throws on the per-owner duplicate-serial
 * index: if the caller already has this serial on another of their boards the
 * claim is simply skipped and the board is returned unchanged, because binding
 * to the selected board still has to succeed.
 * The claim uses a savepoint when passed a transaction, so a duplicate serial
 * cannot abort the caller's remaining work.
 */
export async function claimSerialForBoard(
  board: SelectedConnectBoard,
  serial: string,
  commandDb: BoardPresenceClaimDb = db,
): Promise<SelectedConnectBoard> {
  try {
    const updated = await commandDb.transaction(async (claimTx) => {
      const [claimed] = await claimTx
        .update(dbSchema.userBoards)
        .set({ serialNumber: serial, updatedAt: new Date() })
        .where(
          and(
            eq(dbSchema.userBoards.id, board.id),
            isNull(dbSchema.userBoards.serialNumber),
            isNull(dbSchema.userBoards.deletedAt),
          ),
        )
        .returning({ serialNumber: dbSchema.userBoards.serialNumber });
      return claimed;
    });
    if (updated) {
      return { ...board, serialNumber: updated.serialNumber };
    }
  } catch (error) {
    if (!isDuplicateBoardSerialError(error)) {
      throw error;
    }
    logger.warn('[board-presence] serial claim skipped, already bound elsewhere');
    return board;
  }
  // Lost the `serial_number IS NULL` race — re-read what the winner wrote so
  // the caller reports the board's real serial. Same `deleted_at` guard as the
  // UPDATE: if the board was soft-deleted in between, reporting a serial read
  // off a dead row would be worse than reporting none. That degenerate case
  // (the owner deleted the board mid-connect) reports no serial and binds this
  // one connect to the just-deleted board; the next connect skips it, because
  // findChosenBoardForSerial only joins rows with `deleted_at IS NULL`.
  const [current] = await commandDb
    .select({ serialNumber: dbSchema.userBoards.serialNumber })
    .from(dbSchema.userBoards)
    .where(and(eq(dbSchema.userBoards.id, board.id), isNull(dbSchema.userBoards.deletedAt)))
    .limit(1);
  return { ...board, serialNumber: current?.serialNumber ?? board.serialNumber };
}

/**
 * The board this user previously settled on for this serial (either by
 * explicitly picking it in the disambiguation prompt, or by connecting while
 * on a named board). Remembered in `userBoardSerials.boardUuid`; wins over a
 * fresh prompt so we don't ask every time.
 *
 * `advertisedBoardType` scopes the lookup to the connected controller's type.
 * The pointer is stored per (user, board name, serial), and a remembered choice
 * for the Kilter `#12345` says nothing about the Tension `#12345` in front of
 * the climber — returning it would pin them to the wrong board on every connect,
 * because this short-circuits candidate resolution entirely.
 */
export async function findChosenBoardForSerial(
  userId: string,
  serial: string,
  advertisedBoardType?: string | null,
  connectedConfig?: { boardType: string; layoutId: number; sizeId: number; setIds: string },
): Promise<ActivePresenceBoard | undefined> {
  // Keep the serial-first lookup read-only. Updating board_uuid would make the
  // FK acquire an implicit user_boards KEY SHARE lock after the serial lock,
  // inverting every row-changing writer's row→serial order.
  const lookup = await db.transaction(async (tx) => {
    await lockBoardSerialWrite(tx, serial);
    const chosen = await findChosenBoardForSerialLocked(tx, userId, serial, advertisedBoardType);
    // Recheck gym precedence while the same serial is fenced. A claim between
    // an earlier read and this pointer lookup must not revive an unbound hint.
    if (
      chosen &&
      connectedConfig &&
      chosen.board.serialNumber !== serial &&
      (await hasSyncedGymBoardForSerial(serial, connectedConfig, tx, advertisedBoardType))
    ) {
      return undefined;
    }
    return chosen;
  });

  if (!lookup) {
    return undefined;
  }
  if (lookup.stalePointer) {
    await healChosenBoardForSerial(userId, serial, lookup.stalePointer);
  }
  return lookup.board;
}

async function findChosenBoardForSerialLocked(
  transactionDb: BoardPresenceSerialTransactionDb,
  userId: string,
  serial: string,
  advertisedBoardType?: string | null,
): Promise<ChosenBoardLookup | undefined> {
  // Join the remembered pointer to its board WITHOUT the deletedAt filter: a
  // pointer left dangling at a merged-away loser must still surface here so we
  // can follow the tombstone. (The old inner-join on `deletedAt IS NULL`
  // silently dropped it, forcing a needless re-prompt.)
  const [row] = await transactionDb
    .select({
      id: dbSchema.userBoards.id,
      uuid: dbSchema.userBoards.uuid,
      name: dbSchema.userBoards.name,
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      sizeId: dbSchema.userBoards.sizeId,
      setIds: dbSchema.userBoards.setIds,
      serialNumber: dbSchema.userBoards.serialNumber,
      angle: dbSchema.userBoards.angle,
      deletedAt: dbSchema.userBoards.deletedAt,
      mergedIntoBoardUuid: dbSchema.userBoards.mergedIntoBoardUuid,
    })
    .from(dbSchema.userBoardSerials)
    .innerJoin(dbSchema.userBoards, eq(dbSchema.userBoards.uuid, dbSchema.userBoardSerials.boardUuid))
    .where(
      and(
        eq(dbSchema.userBoardSerials.userId, userId),
        eq(dbSchema.userBoardSerials.serialNumber, serial),
        isNotNull(dbSchema.userBoardSerials.boardUuid),
        // Pick the recording for the controller actually connected. Since
        // `user_board_serials` is keyed on (user, board name, serial), a user
        // who has connected both a Kilter and a Tension `#12345` now has two
        // rows, and an unscoped `.limit(1)` would choose between them at random.
        advertisedBoardType ? eq(dbSchema.userBoardSerials.boardName, advertisedBoardType) : undefined,
      ),
    )
    .limit(1);

  if (!row) {
    return undefined;
  }

  // Defense in depth for legacy rows: `board_name` is what the client reported
  // at connect time and the pointer was written separately, so the two can
  // disagree on data written before the serial-per-board-type fix. The board's
  // own type is authoritative — never hand back a board of the wrong type.
  if (advertisedBoardType && row.boardType !== advertisedBoardType) {
    return undefined;
  }

  // Active pointer: use it directly (the common case).
  if (!row.deletedAt) {
    return { board: toActivePresenceBoard(row) };
  }

  // The pointer landed on a merged-away loser: follow its tombstone to the
  // surviving canonical board. A plain soft-delete (no tombstone) is treated as
  // gone — return undefined so the caller falls through to the candidate list.
  const canonical = await followBoardMergeChain(row.mergedIntoBoardUuid, transactionDb);
  if (!canonical) {
    return undefined;
  }
  // The survivor is normally the same type as the loser, but a merge is human
  // data — re-check rather than trust the chain.
  if (advertisedBoardType && canonical.boardType !== advertisedBoardType) {
    return undefined;
  }

  return {
    board: toActivePresenceBoard(canonical),
    stalePointer: { loserUuid: row.uuid, canonicalUuid: canonical.uuid },
  };
}

/**
 * Heal a merged-away serial pointer without taking a board FK lock after the
 * serial advisory lock. The canonical row is locked first, then the serial is
 * locked and both facts that justified the heal are revalidated: the survivor
 * is still active and this user's pointer still targets the original loser.
 */
async function healChosenBoardForSerial(
  userId: string,
  serial: string,
  { loserUuid, canonicalUuid }: { loserUuid: string; canonicalUuid: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      SELECT id
        FROM user_boards
       WHERE uuid = ${canonicalUuid}
       FOR UPDATE
    `);
    await lockBoardSerialWrite(tx, serial);

    const [canonical] = await tx
      .select({ deletedAt: dbSchema.userBoards.deletedAt })
      .from(dbSchema.userBoards)
      .where(eq(dbSchema.userBoards.uuid, canonicalUuid))
      .limit(1);
    if (!canonical || canonical.deletedAt) {
      return;
    }

    await tx
      .update(dbSchema.userBoardSerials)
      .set({ boardUuid: canonicalUuid, updatedAt: new Date() })
      .where(
        and(
          eq(dbSchema.userBoardSerials.userId, userId),
          eq(dbSchema.userBoardSerials.serialNumber, serial),
          eq(dbSchema.userBoardSerials.boardUuid, loserUuid),
        ),
      );
  });
}

function toActivePresenceBoard(row: ActivePresenceBoard): ActivePresenceBoard {
  return {
    id: Number(row.id),
    name: row.name,
    boardType: row.boardType,
    layoutId: Number(row.layoutId),
    sizeId: Number(row.sizeId),
    setIds: row.setIds,
    serialNumber: row.serialNumber,
    angle: Number(row.angle),
  };
}

/**
 * Follow a merge tombstone (≤3 hops, bounded so a cyclic/broken chain can't
 * spin) to the surviving canonical board. Returns undefined when the pointer is
 * null, the chain is broken, or it ends at an ordinary (non-merge) soft-delete.
 *
 * The single tombstone-walk implementation — the social board resolvers wrap
 * this too, so the hop bound and termination rules can't drift between lookup
 * paths.
 */
export async function followBoardMergeChain(
  startUuid: string | null,
  readDb: BoardPresenceReadDb = db,
): Promise<typeof dbSchema.userBoards.$inferSelect | undefined> {
  let nextUuid = startUuid;
  for (let hop = 0; hop < 3 && nextUuid; hop++) {
    const [candidate] = await readDb
      .select()
      .from(dbSchema.userBoards)
      .where(eq(dbSchema.userBoards.uuid, nextUuid))
      .limit(1);
    if (!candidate) {
      // The tombstone column has no FK, so a dangling pointer would otherwise
      // be indistinguishable from a plain soft-delete — surface it for oncall.
      logger.warn(`[board-merge] tombstone chain from ${startUuid} dangles at missing board ${nextUuid}`);
      return undefined;
    }
    if (!candidate.deletedAt) {
      return candidate;
    }
    nextUuid = candidate.mergedIntoBoardUuid;
  }
  if (nextUuid) {
    // Should be unreachable: the dedupe script flattens chains to depth 1 on
    // every merge. A chain this deep means a script bug — make it visible
    // rather than reading like a plain soft-delete.
    logger.warn(`[board-merge] tombstone chain from ${startUuid} exceeded the hop limit at ${nextUuid}`);
  }
  return undefined;
}

/** Most-recent tick time per board, for the "which board did I last use" hint. */
export async function lastSentAtByBoardIds(boardIds: number[]): Promise<Map<number, string>> {
  const result = new Map<number, string>();
  if (boardIds.length === 0) {
    return result;
  }
  const rows = await db
    .select({
      boardId: dbSchema.boardseshTicks.boardId,
      lastSentAt: sql<Date | null>`max(${dbSchema.boardseshTicks.climbedAt})`,
    })
    .from(dbSchema.boardseshTicks)
    .where(inArray(dbSchema.boardseshTicks.boardId, boardIds))
    .groupBy(dbSchema.boardseshTicks.boardId);
  for (const row of rows) {
    if (row.boardId != null && row.lastSentAt) {
      result.set(Number(row.boardId), new Date(row.lastSentAt).toISOString());
    }
  }
  return result;
}

/**
 * Remember (per user) which board a serial routes to, so the disambiguation
 * prompt only appears once. Upserts `userBoardSerials.boardUuid` for the
 * (user, board name, serial) triple — Aurora reuses a serial across board apps,
 * so the Kilter `#12345` and the Tension `#12345` each get their own pointer.
 * The config columns are NOT NULL, so we stamp the board's own config (which is
 * what the user connected to).
 */
export async function rememberBoardForSerial(
  userId: string,
  serial: string,
  board: Pick<SerialCandidateBoard, 'uuid' | 'boardType' | 'layoutId' | 'sizeId' | 'setIds'>,
  writeDb: BoardPresenceWriteDb = db,
): Promise<void> {
  await writeDb
    .insert(dbSchema.userBoardSerials)
    .values({
      userId,
      serialNumber: serial,
      boardName: board.boardType,
      layoutId: board.layoutId,
      sizeId: board.sizeId,
      setIds: board.setIds,
      boardUuid: board.uuid,
    })
    .onConflictDoUpdate({
      // Must match `user_board_serials_unique_user_serial` exactly, or Postgres
      // rejects the statement with 42P10 (no matching arbiter index).
      target: [
        dbSchema.userBoardSerials.userId,
        dbSchema.userBoardSerials.boardName,
        dbSchema.userBoardSerials.serialNumber,
      ],
      set: { boardUuid: board.uuid, updatedAt: new Date() },
    });
}

export async function findActiveBoardById(
  boardId: number,
): Promise<(ActivePresenceBoard & PresenceBoardIdentity) | undefined> {
  const [board] = await db
    .select({
      id: dbSchema.userBoards.id,
      name: dbSchema.userBoards.name,
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      sizeId: dbSchema.userBoards.sizeId,
      setIds: dbSchema.userBoards.setIds,
      serialNumber: dbSchema.userBoards.serialNumber,
      angle: dbSchema.userBoards.angle,
      ownerId: dbSchema.userBoards.ownerId,
      slug: dbSchema.userBoards.slug,
    })
    .from(dbSchema.userBoards)
    .where(and(eq(dbSchema.userBoards.id, boardId), isNull(dbSchema.userBoards.deletedAt)))
    .limit(1);
  return board;
}

export async function findReachableActiveBoardByUuid(
  userId: string | null,
  boardUuid: string,
): Promise<ActivePresenceBoard | undefined> {
  // Load the requested row even when it is soft-deleted: a merge tombstone is
  // a durable redirect for stale mobile selections. Ordinary soft-deletes still
  // resolve to nothing because they have no merge pointer.
  const [requested] = await db
    .select()
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.uuid, boardUuid))
    .limit(1);
  if (!requested) {
    return undefined;
  }

  const canonical = requested.deletedAt ? await followBoardMergeChain(requested.mergedIntoBoardUuid) : requested;
  if (!canonical) {
    return undefined;
  }

  // Reachability is deliberately evaluated on the canonical board, never the
  // stale loser: owning a private loser must not grant access to another
  // owner's private survivor. The uuid is the requested board's link, so it
  // opens an Unlisted board. Across a merge it stays a link only when one owner
  // holds both boards; otherwise the survivor gets the no-link reading.
  const presentedLink = !requested.deletedAt || requested.ownerId === canonical.ownerId ? canonical.uuid : null;
  if (!(await canAccessBoard(canonical.uuid, userId, presentedLink))) {
    return undefined;
  }
  if (
    canonical.boardType === 'spray' &&
    !(await sprayLayoutIsReadableWithCapability('spray', canonical.layoutId, userId, presentedLink, db))
  ) {
    return undefined;
  }

  return toActivePresenceBoard(canonical);
}

/**
 * The board configuration a tick names: the board type it was logged against
 * plus the layout/size/set triple from the route it was logged from. The three
 * config fields are optional on the wire (`SaveTickInputSchema`), so a caller
 * can omit them entirely.
 */
export interface TickBoardConfigTarget {
  boardType: string;
  layoutId?: number | null;
  sizeId?: number | null;
  setIds?: string | null;
}

/**
 * Does a board's stored configuration match the one a tick names?
 *
 * Every board-resolution rung in `saveTick` accepts a candidate board only when
 * its FULL config (type + layout + size + set) matches the tick's — otherwise a
 * stale id/uuid stamps the tick onto the wrong wall and corrupts that board's
 * stats and leaderboards. Set ids are compared normalized so order/format
 * differences don't reject a real match.
 *
 * A tick that carries no layout/size/set matches nothing: without a config
 * there is nothing to check, and accepting it would reopen the bypass this gate
 * exists to close.
 */
export function boardConfigMatchesTick(
  board: Pick<ActivePresenceBoard, 'boardType' | 'layoutId' | 'sizeId' | 'setIds'> | null | undefined,
  target: TickBoardConfigTarget,
): boolean {
  if (!board) {
    return false;
  }
  if (target.layoutId == null || target.sizeId == null || !target.setIds) {
    return false;
  }
  return (
    board.boardType === target.boardType &&
    board.layoutId === target.layoutId &&
    board.sizeId === target.sizeId &&
    normaliseSetIds(board.setIds) === normaliseSetIds(target.setIds)
  );
}

export async function requireActiveBoardById(boardId: number): Promise<ActivePresenceBoard> {
  assertValidBoardId(boardId);
  const board = await findActiveBoardById(boardId);
  if (!board) {
    // NOT_FOUND matches requireAnonReadableBoard's mask below, so a missing
    // board and a board the viewer may not read produce the identical error
    // shape (message + extensions.code) on the wire.
    throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
  }
  return board;
}

export type BoardVisibility = Pick<typeof dbSchema.userBoards.$inferSelect, 'uuid' | 'isPublic' | 'ownerId'>;

/**
 * The legacy-boolean anonymous mask: a board flagged `is_public`, or a
 * system-owned shared per-config board. It ignores the board's privacy policy,
 * so an Unlisted board saved with the current controls (`is_public = false`
 * plus a `resource_privacy` row) fails it. Home-board reads therefore do not use
 * it: they read the policy through `canAccessResource` (the link) or
 * `canAccessBoard` (a numeric id). Only the spray wall slug path in
 * `boardBySlug` still applies it, ahead of the wall's own rule.
 */
export function isRowAnonReadable(board: BoardVisibility): boolean {
  return board.isPublic || board.ownerId === SYSTEM_BOARD_OWNER_ID;
}

/**
 * Whether anybody without an account could read this board through its link:
 * the policy's Public and Unlisted audiences (a signed-out viewer has no owner,
 * grant or follower standing, so `canAccessResource` admits exactly those).
 * Viewer-independent: the publish gate for the board-queue-preview producer,
 * which has no viewer at all. Who may subscribe to that preview is the
 * subscriber gate's call (`requireReadablePresenceBoard`), so an Unlisted
 * board's preview reaches only callers who presented its uuid. False for
 * missing/deleted boards.
 */
export async function isBoardAnonReadable(boardId: number): Promise<boolean> {
  assertValidBoardId(boardId);
  const [board] = await db
    .select({ uuid: dbSchema.userBoards.uuid })
    .from(dbSchema.userBoards)
    .where(and(eq(dbSchema.userBoards.id, boardId), isNull(dbSchema.userBoards.deletedAt)))
    .limit(1);
  return Boolean(board && (await canAccessResource('board', board.uuid, null)));
}

/**
 * The presence gate: the board's own policy, read by the key the caller holds
 * (`canAccessBoard`). Gym edit authority (a gym owner, admin or editor, or a
 * community admin or leader whose role covers the gym) adds nothing here. The
 * gym lists a board to its editors by the same no-link reading (`gymBoards`),
 * so a stranger's Invite-only or Only-me board linked to the gym stays
 * not-found to them, exactly as `board(uuid)` is. An Unlisted board opens for a
 * caller who presents its uuid, but the kiosk preview only shows slots
 * `gymBoards` lists, so another owner's Unlisted board is a missing tile there
 * and the public TV page leaves it out.
 */
async function canReadPresenceBoard(
  board: Pick<BoardVisibility, 'uuid'>,
  viewerUserId: string | null | undefined,
  presentedBoardUuid?: string | null,
): Promise<boolean> {
  return canAccessBoard(board.uuid, viewerUserId, presentedBoardUuid);
}

/**
 * The board gate for reads keyed on a numeric board id (boardNowPlaying, the
 * leaderboard). `user_boards.id` is a sequential bigserial anyone can count, so
 * the id alone gets the no-link reading: Public, plus whatever the viewer holds
 * already (owner, grant, follower inheritance). An Unlisted board opens only
 * when the caller also presents the board's uuid (`presentedBoardUuid`) and it
 * is this row's own. Throws the same `Board not found` as a missing board, so a
 * board the viewer may not read is no oracle.
 */
export async function requireAnonReadableBoard(
  boardId: number,
  viewerUserId: string | null | undefined,
  presentedBoardUuid?: string | null,
): Promise<void> {
  assertValidBoardId(boardId);
  const board = await requireActiveBoardWithVisibilityById(boardId);
  await assertAnonReadableBoard(board, viewerUserId, presentedBoardUuid);
}

/**
 * `requireAnonReadableBoard` plus the spray wall rule, in ONE `user_boards`
 * read — for the polled presence reads keyed on a bare board id
 * (`boardConnection`, `boardQueuePreview`) that do not otherwise load the row.
 *
 * Behaviour is exactly the two gates in sequence:
 *  - a missing or deleted board, or one the viewer may not read by id (no-link
 *    reading, unless `presentedBoardUuid` is this row's uuid), is NOT_FOUND;
 *  - a found spray wall rechecks its current policy with the same presented
 *    UUID; hidden walls remain owner-only. Every other board type returns
 *    before that helper issues a query.
 *
 * Returns `anonReadableVerified` (true for a signed-out viewer, whose passing
 * this gate already means `isBoardAnonReadable` holds: a signed-out viewer
 * passes only the Public and Unlisted audiences) and the row's type and layout
 * so a subscription can build its per-event `sprayStreamGate` without reading
 * the row again.
 */
export async function requireReadablePresenceBoard(
  boardId: number,
  viewerUserId: string | null | undefined,
  presentedBoardUuid?: string | null,
): Promise<{ anonReadableVerified: boolean; board: { boardType: string; layoutId: number } | null }> {
  assertValidBoardId(boardId);
  const [row] = await db
    .select({
      uuid: dbSchema.userBoards.uuid,
      isPublic: dbSchema.userBoards.isPublic,
      ownerId: dbSchema.userBoards.ownerId,
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      deletedAt: dbSchema.userBoards.deletedAt,
    })
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.id, boardId))
    .limit(1);

  if (!row || row.deletedAt !== null || !(await canReadPresenceBoard(row, viewerUserId, presentedBoardUuid))) {
    throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
  }
  if (!row) {
    return { anonReadableVerified: !viewerUserId, board: null };
  }
  // Fail closed: a spray row with no layout names no wall whose rule could admit
  // anybody. The column is NOT NULL today; this is what keeps the gate honest if
  // that ever relaxes, rather than skipping the spray check.
  if (row.layoutId == null) {
    if (row.boardType === 'spray') {
      throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
    }
    return { anonReadableVerified: !viewerUserId, board: null };
  }
  await assertSprayBoardIsReadable(
    { boardType: row.boardType, layoutId: row.layoutId },
    viewerUserId,
    presentedBoardUuid,
    db,
  );
  return { anonReadableVerified: !viewerUserId, board: { boardType: row.boardType, layoutId: row.layoutId } };
}

/**
 * Same shape as `requireActiveBoardById`, plus the `uuid` the board gate reads
 * the policy by. Callers that need both checks (`boardHistory`,
 * `boardPresenceStats`, `boardRecentClimbs`) can do a single indexed by-id
 * lookup and pass the row to `assertAnonReadableBoard` instead of
 * `requireActiveBoardById` + `requireAnonReadableBoard` issuing two separate
 * round-trips for the same row on every request.
 */
export async function requireActiveBoardWithVisibilityById(
  boardId: number,
): Promise<ActivePresenceBoard & BoardVisibility> {
  assertValidBoardId(boardId);
  const [board] = await db
    .select({
      id: dbSchema.userBoards.id,
      name: dbSchema.userBoards.name,
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      sizeId: dbSchema.userBoards.sizeId,
      setIds: dbSchema.userBoards.setIds,
      serialNumber: dbSchema.userBoards.serialNumber,
      angle: dbSchema.userBoards.angle,
      uuid: dbSchema.userBoards.uuid,
      isPublic: dbSchema.userBoards.isPublic,
      ownerId: dbSchema.userBoards.ownerId,
    })
    .from(dbSchema.userBoards)
    .where(and(eq(dbSchema.userBoards.id, boardId), isNull(dbSchema.userBoards.deletedAt)))
    .limit(1);
  if (!board) {
    // Same NOT_FOUND shape as requireActiveBoardById — see that function's
    // comment for why the extensions.code matters here.
    throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
  }
  return board;
}

/**
 * `requireAnonReadableBoard`'s gate, applied to a board row already loaded via
 * `requireActiveBoardWithVisibilityById` instead of re-querying by id. Same
 * rule: the no-link reading for the id alone, the link reading when
 * `presentedBoardUuid` is this row's uuid, NOT_FOUND otherwise.
 */
export async function assertAnonReadableBoard(
  board: BoardVisibility,
  viewerUserId: string | null | undefined,
  presentedBoardUuid?: string | null,
): Promise<void> {
  if (!(await canReadPresenceBoard(board, viewerUserId, presentedBoardUuid))) {
    throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
  }
}

/**
 * The caller's own live board for this config — preferring the one this serial
 * should bind to.
 *
 * An owner can hold several boards of one configuration since #4166 dropped the
 * per-owner config unique index (the same MoonBoard 2024 at home and at a gym).
 * This was `.limit(1)` with no ordering, so with two such boards the pick was
 * arbitrary and the serial-bind caller would either refuse to connect — throwing
 * "already linked to another wall serial" because it happened to pick the board
 * bound to the OTHER controller — or stamp this wall's serial onto the wrong
 * board, silently misattributing every later presence event and tick.
 *
 * Ordering makes it deterministic and correct:
 *   1. already bound to `preferredSerial` — the board actually being connected;
 *   2. unbound — free to take this serial;
 *   3. bound to a different serial — reached only when nothing better exists,
 *      which is the genuine "already linked elsewhere" case.
 * `id` breaks remaining ties so repeat calls agree with each other.
 */
export async function findOwnActiveBoardByConfig(
  ownerId: string,
  boardType: string,
  layoutId: number,
  sizeId: number,
  setIds: string,
  preferredSerial?: string,
  readDb: BoardPresenceReadDb = db,
): Promise<ActivePresenceBoard | undefined> {
  const normalizedSetIds = normaliseSetIds(setIds);
  const [board] = await readDb
    .select({
      id: dbSchema.userBoards.id,
      name: dbSchema.userBoards.name,
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      sizeId: dbSchema.userBoards.sizeId,
      setIds: dbSchema.userBoards.setIds,
      serialNumber: dbSchema.userBoards.serialNumber,
      angle: dbSchema.userBoards.angle,
    })
    .from(dbSchema.userBoards)
    .where(
      and(
        eq(dbSchema.userBoards.ownerId, ownerId),
        eq(dbSchema.userBoards.boardType, boardType),
        eq(dbSchema.userBoards.layoutId, layoutId),
        eq(dbSchema.userBoards.sizeId, sizeId),
        eq(dbSchema.userBoards.setIds, normalizedSetIds),
        isNull(dbSchema.userBoards.deletedAt),
      ),
    )
    .orderBy(
      sql`CASE
            WHEN ${preferredSerial ?? null}::text IS NOT NULL
             AND ${dbSchema.userBoards.serialNumber} = ${preferredSerial ?? null}::text THEN 0
            WHEN ${dbSchema.userBoards.serialNumber} IS NULL THEN 1
            ELSE 2
          END`,
      asc(dbSchema.userBoards.id),
    )
    .limit(1);
  return board;
}

export function serialAlreadyBoundError(): GraphQLError {
  return new GraphQLError('This board configuration is already linked to another wall serial', {
    extensions: { code: 'BOARD_SERIAL_ALREADY_BOUND' },
  });
}

export function duplicateBoardSerialError(): GraphQLError {
  return new GraphQLError('That serial is already linked to another board', {
    extensions: { code: 'BOARD_SERIAL_ALREADY_LINKED' },
  });
}

export function isDuplicateBoardSerialError(error: unknown): boolean {
  return isUniqueViolation(error, 'user_boards_unique_owner_serial');
}

export function throwIfDuplicateBoardSerial(error: unknown): void {
  if (isDuplicateBoardSerialError(error)) {
    throw duplicateBoardSerialError();
  }
}

const BOARD_TYPE_LABELS: Record<string, string> = {
  kilter: 'Kilter',
  tension: 'Tension',
  moonboard: 'MoonBoard',
  decoy: 'Decoy',
  touchstone: 'Touchstone',
  grasshopper: 'Grasshopper',
  soill: 'So iLL',
  woods: 'Woods',
};

/**
 * Board types whose label is already the whole name, so the " Board" suffix
 * below would read as a stutter. Only `spray`: "Spray wall Board" is not a
 * thing, and neither is the "spray Board" the raw-type fallback produced.
 */
const SELF_NAMING_BOARD_TYPES: Record<string, string> = {
  spray: 'Spray wall',
};

export function defaultBoardName(boardType: string): string {
  const selfNaming = SELF_NAMING_BOARD_TYPES[boardType];
  if (selfNaming) {
    return selfNaming;
  }
  return `${BOARD_TYPE_LABELS[boardType] ?? boardType} Board`;
}

/**
 * Slug namespace for the per-config shared feed boards minted by
 * `resolveSharedBoardForConfig`. Exported so `isSharedConfigFeedBoard` tests the
 * same prefix the builder below writes — the two cannot drift.
 */
export const BOARD_CONFIG_PRESENCE_SLUG_PREFIX = 'presence-';

function boardConfigPresenceSlug(boardType: string, layoutId: number, sizeId: number, setIds: string): string {
  const digest = createHash('sha256').update(`${boardType}:${layoutId}:${sizeId}:${setIds}`).digest('hex').slice(0, 20);
  return `${BOARD_CONFIG_PRESENCE_SLUG_PREFIX}${boardType}-${layoutId}-${sizeId}-${digest}`;
}

/**
 * Whether a board is one of the system-owned per-config **shared feeds** that
 * `resolveSharedBoardForConfig` mints for walls with no BLE serial (every
 * MoonBoard, and any serial-less Kilter/Tension controller).
 *
 * Such a row means "some wall with this configuration" — there is exactly one
 * globally per (type, layout, size, sets) — not "this climber's wall". Tick
 * attribution therefore treats it as the weakest signal it has: see the board
 * ladder in `saveTick` (#5121), where a shared feed only claims a tick once the
 * session's board and the owner's own config-matching board have both come up
 * empty.
 *
 * Identity is the owner plus the slug namespace, never the display name: the
 * name is user-visible copy and could be edited, the slug is derived from the
 * config and unique-indexed.
 */
export function isSharedConfigFeedBoard(board: PresenceBoardIdentity): boolean {
  return board.ownerId === SYSTEM_BOARD_OWNER_ID && board.slug.startsWith(BOARD_CONFIG_PRESENCE_SLUG_PREFIX);
}

/**
 * The board's current connection holder, or null when the board is free. Single
 * source of truth for "who's connected + writing now": the live `boardConnection`
 * query and the APNs Live Activity push path both read it through here so the
 * holder + display-identity rules can never drift between the two surfaces.
 *
 * The holder is the emitter id of the most recent confirmed send
 * (`pubsub.getBoardWriter`): a `userId`, or `conn:{connectionId}` for an
 * anonymous client (reported with a null userId). Display identity is adopted
 * from the newest climb ONLY when that climb was sent by THIS holder — the
 * newest climb can belong to a previous sender (the current holder took the wall
 * but their send hasn't landed yet), and pairing their name with the holder's
 * userId would mislabel the avatar. When they don't match we still report the
 * holder's userId; clients render a "?".
 */
export async function resolveBoardHolder(boardId: number): Promise<BoardConnectionHolder | null> {
  const emitterId = await pubsub.getBoardWriter(String(boardId));
  if (emitterId === null) {
    return null;
  }
  const userId = emitterId.startsWith('conn:') ? null : emitterId;
  const recent = await pubsub.getRecentBoardClimbs(String(boardId));
  const last = recent[0];
  const lastBySameHolder = userId !== null && last?.sentByUserId === userId;
  return {
    userId,
    displayName: lastBySameHolder ? (last.sentByDisplayName ?? null) : null,
    avatarUrl: lastBySameHolder ? (last.sentByAvatarUrl ?? null) : null,
    lastSentAt: lastBySameHolder ? (last.sentAt ?? null) : null,
  };
}

async function ensureSystemBoardOwner(): Promise<void> {
  let configuration: ReturnType<typeof currentStoreSystemBoardOwnerConfiguration>;
  try {
    configuration = currentStoreSystemBoardOwnerConfiguration();
    if (configuration.mode === 'reserved-staging') {
      await ensureSelectedSystemBoardOwner(db, configuration.authority);
      return;
    }
  } catch {
    logger.warn('[board-presence] System board owner unavailable', { category: 'authority-or-database' });
    throw new GraphQLError('Shared board creation is temporarily unavailable.', {
      extensions: { code: 'SERVICE_UNAVAILABLE', http: { status: 503 } },
    });
  }
  try {
    await db.transaction(async (transaction) => {
      await transactionSettings(transaction);
      await assertLegacyIdentityWriterAllowed(transaction);
      await transaction
        .insert(dbSchema.users)
        .values({
          id: SYSTEM_BOARD_OWNER_ID,
          email: SYSTEM_BOARD_OWNER_EMAIL,
          name: SYSTEM_BOARD_OWNER_NAME,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .onConflictDoNothing();
    });
  } catch {
    logger.warn('[board-presence] System board owner unavailable', { category: 'authority-or-database' });
    throw new GraphQLError('Shared board creation is temporarily unavailable.', {
      extensions: { code: 'SERVICE_UNAVAILABLE', http: { status: 503 } },
    });
  }
}

/**
 * Reserve a board-presence sequence in PostgreSQL. `candidate` normally comes
 * from Redis INCR, but Redis is only an acceleration layer: this row update is
 * the authority and serializes against the board-row locks taken by the serial
 * dedupe. Existing durable history is included for rows created before the
 * counter migration was deployed.
 *
 * An allocation waiting behind a merge re-checks `deleted_at` after the row
 * lock is released. A merged-away loser therefore fails closed instead of
 * publishing another event under an obsolete board id.
 */
export type BoardPresenceSeqCommandDb = {
  execute(query: SQLWrapper | string): PromiseLike<unknown>;
};

export async function reserveBoardPresenceSeq(
  commandDb: BoardPresenceSeqCommandDb,
  boardId: number,
  candidate: number,
): Promise<number> {
  const [row] = await executeRows<{ seq: number | string }>(
    commandDb,
    sql`
      UPDATE user_boards
         SET presence_seq = GREATEST(
           presence_seq + 1,
           ${candidate},
           COALESCE((
             SELECT max(seq) + 1
               FROM board_climb_events
              WHERE board_id = ${boardId}
           ), 1)
         )
       WHERE id = ${boardId}
         AND deleted_at IS NULL
       RETURNING presence_seq AS seq
    `,
  );

  if (!row) {
    throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
  }
  return Number(row.seq);
}

export async function allocateBoardPresenceSeq(boardId: number, candidate: number): Promise<number> {
  return reserveBoardPresenceSeq(db, boardId, candidate);
}

/**
 * Legacy durable floor lookup retained for isolated pubsub tests and callers
 * that have not installed the authoritative allocator. The running server
 * wires `allocateBoardPresenceSeq` instead.
 */
export async function getBoardSeqFloor(boardId: number): Promise<number> {
  const [row] = await db
    .select({ maxSeq: sql<number | null>`max(${dbSchema.boardClimbEvents.seq})` })
    .from(dbSchema.boardClimbEvents)
    .where(eq(dbSchema.boardClimbEvents.boardId, boardId));
  return Number(row?.maxSeq ?? 0);
}

export async function resolveSharedBoardForConfig(
  boardType: string,
  layoutId: number,
  sizeId: number,
  setIds: string,
  // Anonymous callers may only BIND an existing shared feed, never create one:
  // create-on-miss is the abuse vector (an unauthenticated client could vary
  // layoutId/sizeId/setIds to mint arbitrary system boards). A logged-in caller
  // creates the feed the first time a config is seen; anon then joins it.
  allowCreate = true,
): Promise<ResolvedBoard> {
  const normalizedSetIds = normaliseSetIds(setIds);
  const slug = boardConfigPresenceSlug(boardType, layoutId, sizeId, normalizedSetIds);

  const [existing] = await db
    .select()
    .from(dbSchema.userBoards)
    .where(and(eq(dbSchema.userBoards.slug, slug), isNull(dbSchema.userBoards.deletedAt)))
    .limit(1);
  if (existing) {
    return toResolvedBoard(existing, true);
  }

  if (!allowCreate) {
    throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
  }

  await assertKnownBoardConfig(boardType, layoutId, sizeId, setIds);
  await ensureSystemBoardOwner();

  try {
    const [created] = await db
      .insert(dbSchema.userBoards)
      .values({
        uuid: uuidv4(),
        slug,
        ownerId: SYSTEM_BOARD_OWNER_ID,
        boardType,
        layoutId,
        sizeId,
        setIds: normalizedSetIds,
        name: `${defaultBoardName(boardType)} Shared Feed`,
        serialNumber: null,
        isPublic: false,
        isUnlisted: true,
        hideLocation: true,
        isOwned: false,
      })
      .returning();
    return toResolvedBoard(created, true);
  } catch (error) {
    if (!isUniqueViolation(error, 'user_boards_unique_slug')) {
      throw error;
    }
    logger.warn('[board-presence] resolveSharedBoardForConfig create race');
    const [winner] = await db
      .select()
      .from(dbSchema.userBoards)
      .where(and(eq(dbSchema.userBoards.slug, slug), isNull(dbSchema.userBoards.deletedAt)))
      .limit(1);
    if (winner) {
      return toResolvedBoard(winner, true);
    }
    throw error;
  }
}
