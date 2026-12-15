import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { SYSTEM_USER_ID, lockBoardSerialWrite, tryLockBoardSerialWrite } from '@boardsesh/db/queries';
import { normaliseSetIds } from '@boardsesh/board-config';
import { gyms, userBoards, userBoardSerials } from '@boardsesh/db/schema';
import type { DbTransaction } from '../db/after-commit';
import type { Database } from '../db/client';

type Board = typeof userBoards.$inferSelect;
type Reader = Pick<Database, 'select'>;

export function sameBoardSetup(first: Board, second: Board): boolean {
  return (
    first.boardType === second.boardType &&
    first.layoutId === second.layoutId &&
    first.sizeId === second.sizeId &&
    normaliseSetIds(first.setIds) === normaliseSetIds(second.setIds)
  );
}

// Never infer a controller from the proposed donors. A wall without a saved
// serial needs independent, consistent observations on that exact gym board.
// The unique (user, board name, serial) key makes two matching rows two users.
async function controllerEvidence(reader: Reader, walls: Board[], lock: boolean) {
  const controllers = new Map<string, string>();
  const missing = new Map<string, Board>();
  for (const wall of walls) {
    if (wall.serialNumber?.trim()) {
      controllers.set(wall.uuid, wall.serialNumber);
    } else {
      missing.set(wall.uuid, wall);
    }
  }
  if (!missing.size) {
    return controllers;
  }
  const pins = userBoardSerials;
  const query = reader
    .select({
      boardUuid: pins.boardUuid,
      boardName: pins.boardName,
      layoutId: pins.layoutId,
      sizeId: pins.sizeId,
      setIds: pins.setIds,
      serialNumber: pins.serialNumber,
    })
    .from(pins)
    .where(inArray(pins.boardUuid, [...missing.keys()]))
    .orderBy(asc(pins.id))
    .limit(1001);
  const observations = await (lock ? query.for('no key update', { noWait: true }) : query);
  // Partial results cannot establish a consensus.
  if (observations.length > 1000) {
    return null;
  }
  const evidence = new Map<string, string[]>();
  for (const observation of observations) {
    const wall = observation.boardUuid && missing.get(observation.boardUuid);
    if (
      !wall ||
      wall.boardType !== observation.boardName ||
      wall.layoutId !== observation.layoutId ||
      wall.sizeId !== observation.sizeId ||
      normaliseSetIds(wall.setIds) !== normaliseSetIds(observation.setIds)
    ) {
      continue;
    }
    const serials = evidence.get(wall.uuid) ?? [];
    serials.push(observation.serialNumber);
    evidence.set(wall.uuid, serials);
  }
  for (const [uuid, serials] of evidence) {
    if (serials.length >= 2 && serials[0]?.trim() && new Set(serials).size === 1) {
      controllers.set(uuid, serials[0]);
    }
  }
  return controllers;
}

function uniqueTarget(walls: Board[], controllers: Map<string, string>, copy: Board) {
  const matches = walls.filter(
    (wall) => controllers.get(wall.uuid) === copy.serialNumber && sameBoardSetup(wall, copy),
  );
  return matches.length === 1 ? matches[0]?.uuid : undefined;
}

function eligibleCopy(board: Board): boolean {
  return (
    board.gymId === null &&
    board.deletedAt === null &&
    board.mergedIntoBoardUuid === null &&
    board.isPublic &&
    !board.isUnlisted &&
    board.latitude === null &&
    board.longitude === null &&
    board.locationName === null &&
    Boolean(board.serialNumber?.trim())
  );
}

function eligibleWalls(boards: Board[]) {
  return boards.filter(
    (board) =>
      board.gymId !== null &&
      !board.deletedAt &&
      !board.mergedIntoBoardUuid &&
      board.boardType !== 'spray' &&
      board.isPublic &&
      !board.isUnlisted,
  );
}

// Keep these separate from gym membership. Only the selected survivor and
// explicit UUIDs pass to the write, which rechecks the evidence under lock.
export async function inspectUnlinkedCopies(reader: Reader, boards: Board[]) {
  const walls = eligibleWalls(boards);
  const controllers = await controllerEvidence(reader, walls, false);
  if (!controllers?.size) {
    return { candidates: [], incomplete: controllers === null };
  }
  const candidates = await reader
    .select()
    .from(userBoards)
    .where(
      and(
        inArray(userBoards.serialNumber, [...new Set(controllers.values())]),
        isNull(userBoards.gymId),
        isNull(userBoards.deletedAt),
        eq(userBoards.isPublic, true),
        eq(userBoards.isUnlisted, false),
        isNull(userBoards.latitude),
        isNull(userBoards.longitude),
        isNull(userBoards.locationName),
      ),
    )
    .orderBy(asc(userBoards.id))
    .limit(101);
  if (candidates.length > 100) {
    return { candidates: [], incomplete: true };
  }
  const matchingCopies = candidates.flatMap((candidate) => {
    if (!eligibleCopy(candidate)) {
      return [];
    }
    const canonicalBoardUuid = uniqueTarget(walls, controllers, candidate);
    return canonicalBoardUuid ? [{ board: candidate, canonicalBoardUuid }] : [];
  });
  return { candidates: matchingCopies, incomplete: false };
}

function conflict(message: string): never {
  throw new GraphQLError(message, { extensions: { code: 'CONFLICT' } });
}

// Existing gym merges need only a shared lock. For an unlinked copy, also
// exclude new gym-board inserts (FK key share), and lock potential siblings
// before the controller lock so an old inspection cannot choose between walls.
export async function lockBoardMergeControllers(
  transaction: DbTransaction,
  gymUuid: string,
  canonical: Board,
  boards: Board[],
) {
  const unlinked = boards.filter((board) => board.gymId === null);
  const serialNumbers = new Set(boards.flatMap((board) => (board.serialNumber?.trim() ? [board.serialNumber] : [])));
  if (serialNumbers.size > 1) {
    conflict('The selected boards have different controller serials. Resolve that evidence before merging.');
  }
  const [serial] = serialNumbers;
  if (serial && !unlinked.length) {
    await lockBoardSerialWrite(transaction, serial);
  }
  const [gym] = await transaction
    .select({ id: gyms.id, isPublic: gyms.isPublic })
    .from(gyms)
    .where(and(eq(gyms.uuid, gymUuid), isNull(gyms.deletedAt), isNull(gyms.mergedIntoGymId)))
    .for(unlinked.length ? 'update' : 'share', { noWait: true });
  if (!gym || canonical.gymId !== gym.id || boards.some((board) => board.gymId !== null && board.gymId !== gym.id)) {
    conflict('Merge the gyms first, then select boards attached to the same canonical gym.');
  }
  if (boards.some((board) => board.boardType === 'spray' || !sameBoardSetup(canonical, board))) {
    conflict('Selected boards need identical catalogue layouts, sizes and hold sets. Correct stale setups separately.');
  }
  if (boards.some((board) => !board.isPublic || board.isUnlisted)) {
    conflict('This repair supports public, listed catalogue boards only.');
  }
  if (unlinked.length && (!gym.isPublic || !unlinked.every(eligibleCopy))) {
    conflict('Unlinked copies need a public gym, a controller and no saved location.');
  }
  // Include currently ineligible rows in the lock. Edits to setup,
  // visibility or deletion status could otherwise introduce another target.
  const linked = unlinked.length
    ? await transaction
        .select()
        .from(userBoards)
        .where(eq(userBoards.gymId, gym.id))
        .orderBy(asc(userBoards.id))
        .limit(101)
        .for('update', { noWait: true })
    : [];
  if (unlinked.length) {
    // A creator can already hold this controller while waiting for the gym FK.
    if (!serial || !(await tryLockBoardSerialWrite(transaction, serial))) {
      conflict('The controller is being updated. Inspect the gym again before merging.');
    }
    const walls = eligibleWalls(linked);
    const controllers = linked.length > 100 ? null : await controllerEvidence(transaction, walls, true);
    if (!controllers || unlinked.some((copy) => uniqueTarget(walls, controllers, copy) !== canonical.uuid)) {
      conflict('Unlinked copies require unambiguous controller evidence on the gym board. Inspect the gym again.');
    }
  }
  const serialToBackfill = !canonical.serialNumber?.trim() ? serial : undefined;
  await assertSerialBackfillAvailable(transaction, canonical, boards, serialToBackfill);
  return { gym, unlinked, serialToBackfill };
}

async function assertSerialBackfillAvailable(
  transaction: Reader,
  canonical: Board,
  boards: Board[],
  serialToBackfill?: string,
) {
  if (serialToBackfill !== undefined && canonical.ownerId !== SYSTEM_USER_ID) {
    // Serial reuse across owners is legitimate. Only another active board
    // of this same owner/type would collide with the partial unique index.
    // The serial advisory lock fences cooperating creates/edits while this
    // preflight runs; do not take more board row locks after that lock.
    const [ownedSerialConflict] = await transaction
      .select({ id: userBoards.id })
      .from(userBoards)
      .where(
        and(
          eq(userBoards.ownerId, canonical.ownerId),
          eq(userBoards.boardType, canonical.boardType),
          eq(userBoards.serialNumber, serialToBackfill),
          isNull(userBoards.deletedAt),
        ),
      );
    if (ownedSerialConflict && !boards.some((board) => board.id === ownedSerialConflict.id)) {
      conflict(
        'The survivor owner already has another active board with this controller serial. Resolve that board before merging.',
      );
    }
  }
}
