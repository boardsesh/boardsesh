import { and, eq, inArray, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type { BoardName } from '@boardsesh/board-constants';
import { isReleasedQuantumConfig, QUANTUM_MODELS, QUANTUM_RELEASED_MODELS } from '@boardsesh/board-constants/quantum';
import { parseFramesToHoldEntries, type NormalizedHoldRow } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import { fingerprintFromHolds } from '@boardsesh/kilter-sync/sync';
import type { db } from '../../../db/client';
import { isQuantumLayoutId, parseQuantumClimbPlacementIds } from '../../../validation/schemas';
import {
  assertSprayAngleMatchesWall,
  assertSprayClimbIsSingleFrame,
  assertSprayHoldsAreAlive,
  assertSprayWallAcceptsClimbsUnderLock,
  sprayWallMayAnnounceUnderLock,
  type SprayClimbTarget,
} from './spray-authoring';
import {
  isWoodsBoard,
  requireWoodsSizeId,
  resolveWoodsUpdateSizeId,
  storedWoodsSizeId,
  validateWoodsClimb,
  WOODS_AUTHORED_REQUIRED_SET_IDS,
} from './woods-authoring';

type ClimbAuthoringInput = {
  boardType: BoardName;
  layoutId: number;
  sizeId?: number | null;
  angle?: number | null;
  frames: string;
  framesCount?: number | null;
  framesPace?: number | null;
  isDraft: boolean;
  sprayTarget: SprayClimbTarget | null;
} & ({ operation: 'create' } | { operation: 'update'; compatibleSizeIds: number[] | null; angleProvided: boolean });

/** A board adapter's validated effective state. The resolver need not decode
 * frames again or know which boards derive compatibility without catalogue rows. */
export type ClimbAuthoringPlan = {
  holds: NormalizedHoldRow[];
  duplicateSizeId: number | undefined;
  knownCharacteristics: boolean;
  localOnly: boolean;
  needsControllerIdentity: boolean;
  holdFingerprint: string | undefined;
  initialColumns: {
    compatibleSizeIds?: number[];
    requiredSetIds?: number[];
    holdFingerprint?: string;
    missingHoldCount?: number;
  };
  catalogPlacements: { layoutId: number; sizeIds: number[]; placementIds: number[] } | null;
  sprayTarget: SprayClimbTarget | null;
};

/** Both create and update pass the complete post-write shape through this
 * boundary. Update callers resolve omitted fields from the stored climb first. */
export function prepareClimbAuthoring(input: ClimbAuthoringInput): ClimbAuthoringPlan {
  const { boardType, layoutId, sizeId, sprayTarget } = input;
  let duplicateSizeId: number | undefined;
  if (isWoodsBoard(boardType)) {
    duplicateSizeId =
      input.operation === 'create'
        ? requireWoodsSizeId(sizeId)
        : resolveWoodsUpdateSizeId({
            storedSizeId: storedWoodsSizeId(input.compatibleSizeIds),
            requestedSizeId: sizeId,
          });
    validateWoodsClimb({
      layoutId,
      sizeId: duplicateSizeId,
      angle: input.angle,
      frames: input.frames,
      framesCount: input.framesCount,
      framesPace: input.framesPace,
      isDraft: input.isDraft,
    });
  }
  if (sprayTarget) {
    if (input.operation === 'create' || input.angleProvided) {
      assertSprayAngleMatchesWall(sprayTarget, input.angle!);
    }
    assertSprayClimbIsSingleFrame(input.framesCount, input.frames);
  }

  let catalogPlacements: ClimbAuthoringPlan['catalogPlacements'] = null;
  if (boardType === 'quantum') {
    const placementIds = parseQuantumClimbPlacementIds(input.frames);
    if (
      !isQuantumLayoutId(layoutId) ||
      (sizeId != null && !isReleasedQuantumConfig(layoutId, sizeId)) ||
      (input.framesCount ?? 1) !== 1 ||
      placementIds === null
    ) {
      throw new GraphQLError('Invalid Quantum climb geometry', { extensions: { code: 'BAD_USER_INPUT' } });
    }
    catalogPlacements = {
      layoutId,
      placementIds,
      // Installed clients can omit sizeId, but the complete climb must still
      // fit one released physical size, never a union of different sizes.
      sizeIds:
        sizeId == null
          ? QUANTUM_RELEASED_MODELS.map((model) => QUANTUM_MODELS[model])
              .filter((model) => model.layoutId === layoutId)
              .map((model) => model.sizeId)
          : [sizeId],
    };
  }

  const holds = parseFramesToHoldEntries(boardType, input.frames);
  const localOnly = duplicateSizeId !== undefined || boardType === 'quantum';
  const holdFingerprint = localOnly || sprayTarget ? fingerprintFromHolds(holds) : undefined;
  const initialColumns: ClimbAuthoringPlan['initialColumns'] = holdFingerprint ? { holdFingerprint } : {};
  if (duplicateSizeId !== undefined) {
    initialColumns.compatibleSizeIds = [duplicateSizeId];
    initialColumns.requiredSetIds = [...WOODS_AUTHORED_REQUIRED_SET_IDS];
  }
  if (sprayTarget) {
    initialColumns.compatibleSizeIds = sprayTarget.compatibleSizeIds;
    initialColumns.requiredSetIds = sprayTarget.requiredSetIds;
    initialColumns.missingHoldCount = 0;
  }
  return {
    holds,
    duplicateSizeId,
    knownCharacteristics: duplicateSizeId !== undefined,
    localOnly,
    needsControllerIdentity: boardType === 'quantum',
    holdFingerprint,
    initialColumns,
    catalogPlacements,
    sprayTarget,
  };
}

/** Authoritative catalogue membership runs on the mutation's own transaction. */
export async function assertClimbCatalogPlacements(
  transaction: Pick<typeof db, 'select'>,
  authoring: ClimbAuthoringPlan,
): Promise<void> {
  const placements = authoring.catalogPlacements;
  if (!placements) {
    return;
  }
  const { boardPlacements, boardLeds } = dbSchema;
  const [matchingSize] = await transaction
    .select({ sizeId: boardLeds.productSizeId })
    .from(boardPlacements)
    .innerJoin(
      boardLeds,
      and(eq(boardLeds.boardType, boardPlacements.boardType), eq(boardLeds.holeId, boardPlacements.holeId)),
    )
    .where(
      and(
        eq(boardPlacements.boardType, 'quantum'),
        eq(boardPlacements.layoutId, placements.layoutId),
        inArray(boardPlacements.id, placements.placementIds),
        inArray(boardLeds.productSizeId, placements.sizeIds),
      ),
    )
    .groupBy(boardLeds.productSizeId)
    .having(sql`count(DISTINCT ${boardPlacements.id}) = ${placements.placementIds.length}`)
    .limit(1);
  if (!matchingSize) {
    throw new GraphQLError('One or more holds are not on this Quantum Board layout or size', {
      extensions: { code: 'BAD_USER_INPUT' },
    });
  }
}

/** Called after the duplicate gate and BEFORE locking the climb row. Retain the
 * wall lock through placement validation, visibility recheck and persistence. */
export async function assertClimbWallPlacements(
  transaction: Parameters<typeof assertSprayWallAcceptsClimbsUnderLock>[0],
  authoring: ClimbAuthoringPlan,
): Promise<boolean> {
  const target = authoring.sprayTarget;
  if (!target) {
    return false;
  }
  await assertSprayWallAcceptsClimbsUnderLock(transaction, target.wallId);
  await assertSprayHoldsAreAlive(
    transaction,
    target,
    authoring.holds.map((hold) => hold.holdId),
  );
  return sprayWallMayAnnounceUnderLock(transaction, target.wallId);
}
