import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { aliveHolds } from '@boardsesh/db/queries';
import { carryResetLedLayout, IDENTITY_HOMOGRAPHY } from '@boardsesh/spray-wall-geometry';
import type { SprayWriteTransaction } from '../graphql/resolvers/board/spray-walls';

async function readCalibration(tx: SprayWriteTransaction, boardUuid: string) {
  const [row] = await tx
    .select({
      wall: dbSchema.sprayWalls,
      version: dbSchema.sprayWallVersions,
      boardId: dbSchema.userBoards.id,
      ownerId: dbSchema.userBoards.ownerId,
    })
    .from(dbSchema.sprayWalls)
    .innerJoin(dbSchema.userBoards, eq(dbSchema.userBoards.uuid, dbSchema.sprayWalls.boardUuid))
    .innerJoin(dbSchema.sprayWallVersions, eq(dbSchema.sprayWallVersions.id, dbSchema.sprayWalls.currentVersionId))
    .where(eq(dbSchema.sprayWalls.boardUuid, boardUuid))
    .limit(1);
  if (!row) {
    return null;
  }
  return {
    boardId: row.boardId,
    ownerId: row.ownerId,
    wallId: row.wall.id,
    frame: {
      width: row.wall.referenceWidth ?? row.version.photoWidth ?? 0,
      height: row.wall.referenceHeight ?? row.version.photoHeight ?? 0,
    },
    homography: row.version.homography ?? IDENTITY_HOMOGRAPHY,
    anchors: row.version.anchors,
  };
}

/** Called inside the reset's first-publish transaction, after archiving its source. */
export async function carryResetLedSetup(
  tx: SprayWriteTransaction,
  sourceBoardUuid: string,
  targetBoardUuid: string,
): Promise<void> {
  // LED saves lock their parent row too. Read the latest committed setup, rather
  // than the snapshot from when the reset wizard was started.
  await tx
    .select({ id: dbSchema.userBoards.id })
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.uuid, sourceBoardUuid))
    .for('update');

  const source = await readCalibration(tx, sourceBoardUuid);
  if (!source) {
    return;
  }
  const [setup] = await tx
    .select()
    .from(dbSchema.sprayWallLedSetups)
    .where(eq(dbSchema.sprayWallLedSetups.boardId, source.boardId))
    .limit(1);
  if (!setup) {
    return;
  }
  const target = await readCalibration(tx, targetBoardUuid);
  if (!target || source.ownerId !== target.ownerId) {
    return;
  }

  const holds = setup.layout
    ? (await aliveHolds(tx, source.wallId)).map(({ holdId, cx, cy, r, outline }) => ({
        id: holdId,
        cx,
        cy,
        r,
        outline: outline ?? null,
      }))
    : [];
  await tx
    .insert(dbSchema.sprayWallLedSetups)
    .values({
      boardId: target.boardId,
      controllerType: setup.controllerType,
      controllerUrl: setup.controllerUrl,
      enabled: setup.enabled,
      brightness: setup.brightness,
      autoOffMinutes: setup.autoOffMinutes,
      layout: carryResetLedLayout(setup.layout, source, target, holds),
    })
    // An explicitly configured replacement always wins, and the archive keeps
    // its original setup. Neither row is modified by the copy.
    .onConflictDoNothing({ target: dbSchema.sprayWallLedSetups.boardId });
}
