import { and, desc, eq, sql } from 'drizzle-orm';
import { GraphQLError, type GraphQLResolveInfo } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { toConfidenceTier, withSerialPlan } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { BoardNameSchema } from '../../../validation/schemas';
import { LEGACY_CHART_LIMIT, legacyChartsOpen } from '../../activity-quota';
import { validateInput } from '../shared/helpers';
import { selectedFieldNames, isFieldSelected } from '../shared/selected-fields';
import {
  consensusDifficultyExpr,
  boardseshGradeTickJoin,
  boardseshDifficultyExpr,
  boardseshConfidenceExpr,
  effectiveQualityExpr,
  boardClimbRatingsJoinCondition,
} from '../shared/sql-expressions';
import { historyCondition, hasOlderActivity } from './guest-preview';
import { logbookBoardJoin, logbookClimbJoinVisibility, logbookTickRowConditions } from './logbook-visibility';

const BOARDSESH_GRADE_TICK_JOIN = boardseshGradeTickJoin({
  ticks: 'boardsesh_ticks',
  grades: 'board_climb_grades',
  aliases: 'board_climb_aliases',
});

/** Compatibility for installed Progress views. Never send an incomplete chart. */
export const userTicks = async (
  _: unknown,
  { userId, boardType }: { userId: string; boardType: string },
  ctx?: ConnectionContext,
  info?: GraphQLResolveInfo,
): Promise<unknown[]> => {
  validateInput(BoardNameSchema, boardType, 'boardType');
  // Skip unused 1:1 joins. The grade and rating lookups alone account for a
  // third of buffers on a heavy logbook. Direct callers still get every field.
  const selected = selectedFieldNames(info);
  const needsGrades =
    isFieldSelected(selected, 'boardseshDifficulty') || isFieldSelected(selected, 'boardseshConfidence');
  const needsRatings = isFieldSelected(selected, 'effectiveQuality');
  const needsBoard = isFieldSelected(selected, 'boardDisplayName');
  const viewerUserId = ctx?.isAuthenticated ? (ctx.userId ?? null) : null;

  const owner = viewerUserId === userId;
  const maxRows = owner ? 20000 : LEGACY_CHART_LIMIT;
  const overflow = () =>
    new GraphQLError('Use profileSummary or userTicksPage', { extensions: { code: 'UPDATE_REQUIRED' } });
  if (!owner) {
    if (!legacyChartsOpen() || selected?.has('createdAt') || selected?.has('updatedAt')) {
      throw overflow();
    }
    if (!viewerUserId && (await hasOlderActivity(userId))) {
      throw overflow();
    }
  }
  const conditions = [
    historyCondition(userId, viewerUserId),
    // Aurora twins, private ticks and private spray walls: the logbook rules
    // `profileSummary` counts with too (logbook-visibility.ts).
    ...logbookTickRowConditions(userId, viewerUserId),
    eq(dbSchema.boardseshTicks.boardType, boardType),
  ];

  // Keep raw difficulty for optimistic writes and consensus fallback for charts.
  // Parallel hash joins on a whole logbook can exhaust Postgres DSM (#4528).
  const results = await withSerialPlan(db, (transactionDb) => {
    const query = transactionDb
      .select({
        tick: dbSchema.boardseshTicks,
        layoutId: dbSchema.boardClimbs.layoutId,
        boardDisplayName: needsBoard ? dbSchema.userBoards.name : sql<null>`NULL`,
        effectiveDifficulty: sql<
          number | null
        >`COALESCE(${dbSchema.boardseshTicks.difficulty}, ${consensusDifficultyExpr})`,
        boardseshDifficulty: needsGrades ? boardseshDifficultyExpr : sql<null>`NULL`,
        boardseshConfidence: needsGrades ? boardseshConfidenceExpr : sql<null>`NULL`,
        effectiveQuality: needsRatings ? effectiveQualityExpr : sql<null>`NULL`,
      })
      .from(dbSchema.boardseshTicks)
      // Resolve dedup-merged climbs to their canonical UUID before joining
      // board_climbs / board_climb_stats — both live on the canonical. See the
      // `ticks` resolver for the COALESCE-fallback rationale.
      .leftJoin(
        dbSchema.boardClimbAliases,
        and(
          eq(dbSchema.boardseshTicks.climbUuid, dbSchema.boardClimbAliases.aliasUuid),
          eq(dbSchema.boardClimbAliases.boardType, boardType),
        ),
      )
      .leftJoin(
        dbSchema.boardClimbs,
        and(
          sql`COALESCE(${dbSchema.boardClimbAliases.canonicalUuid}, ${dbSchema.boardseshTicks.climbUuid}) = ${dbSchema.boardClimbs.uuid}`,
          eq(dbSchema.boardClimbs.boardType, boardType),
          logbookClimbJoinVisibility(viewerUserId),
        ),
      )
      .leftJoin(
        dbSchema.boardClimbStats,
        and(
          sql`COALESCE(${dbSchema.boardClimbAliases.canonicalUuid}, ${dbSchema.boardseshTicks.climbUuid}) = ${dbSchema.boardClimbStats.climbUuid}`,
          eq(dbSchema.boardseshTicks.boardType, dbSchema.boardClimbStats.boardType),
          eq(dbSchema.boardseshTicks.angle, dbSchema.boardClimbStats.angle),
        ),
      )
      .$dynamic();
    if (needsBoard) {
      query.leftJoin(dbSchema.userBoards, logbookBoardJoin(viewerUserId));
    }
    if (needsGrades) {
      query.leftJoin(dbSchema.boardClimbGrades, BOARDSESH_GRADE_TICK_JOIN);
    }
    // Synced-rating fallback for quality — see boardClimbRatingsJoinCondition.
    if (needsRatings) {
      query.leftJoin(dbSchema.boardClimbRatings, boardClimbRatingsJoinCondition);
    }
    return query
      .where(and(...conditions))
      .orderBy(desc(dbSchema.boardseshTicks.climbedAt), desc(dbSchema.boardseshTicks.id))
      .limit(maxRows + 1);
  });

  if (results.length > maxRows) {
    throw overflow();
  }
  return results.map(
    ({
      tick,
      layoutId,
      effectiveDifficulty,
      boardseshDifficulty,
      boardseshConfidence,
      effectiveQuality,
      boardDisplayName,
    }) => ({
      uuid: tick.uuid,
      userId: tick.userId,
      boardType: tick.boardType,
      climbUuid: tick.climbUuid,
      climbRevision: owner ? tick.climbRevision : null,
      angle: tick.angle,
      isMirror: tick.isMirror,
      status: tick.status,
      attemptCount: tick.attemptCount,
      quality: tick.quality,
      effectiveQuality: effectiveQuality != null ? Number(effectiveQuality) : null,
      difficulty: tick.difficulty,
      effectiveDifficulty,
      boardseshDifficulty: boardseshDifficulty == null ? null : Number(boardseshDifficulty),
      boardseshConfidence: toConfidenceTier(boardseshConfidence),
      isBenchmark: tick.isBenchmark,
      comment: tick.comment,
      climbedAt: tick.climbedAt,
      createdAt: owner ? tick.createdAt : null,
      updatedAt: owner ? tick.updatedAt : null,
      // A session id is its invite link, and a tick is not an invitation:
      // only the tick's own climber gets it back from a public logbook.
      sessionId: viewerUserId !== null && tick.userId === viewerUserId ? tick.sessionId : null,
      auroraType: owner ? tick.auroraType : null,
      auroraId: owner ? tick.auroraId : null,
      auroraSyncedAt: owner ? tick.auroraSyncedAt : null,
      layoutId,
      boardDisplayName,
    }),
  );
};
