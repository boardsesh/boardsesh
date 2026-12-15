import { and, eq, inArray } from 'drizzle-orm';
import { resolveRenderBoard } from '@boardsesh/board-config';
import * as dbSchema from '@boardsesh/db/schema';
import {
  benchmarkEntryOf,
  indexBenchmarkList,
  tickTimeMs,
  type BenchmarkListEntry,
  type ProfileBenchmarkExample,
  type ProfileBenchmarks,
} from '@boardsesh/profile-stats';
import type {
  ProfileBenchmarkClimb,
  ProfileBenchmarks as ProfileBenchmarksResponse,
} from '@boardsesh/shared-schema/generated';
import { db } from '../../../../db/client';
import { fetchOwnerBoards, toTickBoardCandidate } from '../../shared/render-board';
import { readWalls, type BenchmarkWall } from './sends';

function isoOf(climbedAt: string): string {
  const epochMs = tickTimeMs(climbedAt);
  return Number.isNaN(epochMs) ? climbedAt : new Date(epochMs).toISOString();
}

/**
 * Names, frames and the board to draw each recap example on: at most three
 * climbs, so three small reads (the climbs, the walls not already read, the
 * climber's boards). Every example is on a current list, so its climb is
 * listed and published and readable by anyone. The board follows the
 * logbook's ladder (`resolveRenderBoard`): the wall the first send was logged
 * on, else the climber's own board it fits.
 */
async function examplesWithArt(
  userId: string,
  examples: readonly ProfileBenchmarkExample[],
  lists: ReadonlyMap<string, readonly BenchmarkListEntry[]>,
  knownWalls: ReadonlyMap<number, BenchmarkWall>,
): Promise<ProfileBenchmarkClimb[]> {
  if (examples.length === 0) {
    return [];
  }
  const missingWalls = examples.flatMap((example) =>
    example.boardId !== null && !knownWalls.has(example.boardId) ? [example.boardId] : [],
  );
  const [climbRows, extraWalls, ownerBoardsByUserId] = await Promise.all([
    db
      .select({
        uuid: dbSchema.boardClimbs.uuid,
        boardType: dbSchema.boardClimbs.boardType,
        name: dbSchema.boardClimbs.name,
        frames: dbSchema.boardClimbs.frames,
      })
      .from(dbSchema.boardClimbs)
      .where(
        and(
          inArray(
            dbSchema.boardClimbs.uuid,
            examples.map((example) => example.climbUuid),
          ),
          eq(dbSchema.boardClimbs.isListed, true),
        ),
      ),
    readWalls(missingWalls),
    fetchOwnerBoards([userId]),
  ]);
  const ownerBoards = ownerBoardsByUserId.get(userId) ?? [];
  const climbByKey = new Map(climbRows.map((climb) => [`${climb.boardType}\u0000${climb.uuid}`, climb]));
  return examples.map((example) => {
    const climb = climbByKey.get(`${example.boardType}\u0000${example.climbUuid}`);
    const list = lists.get(example.boardType);
    const entry = list ? benchmarkEntryOf(indexBenchmarkList(list), example.climbUuid, example.angle) : undefined;
    const wall =
      example.boardId === null ? undefined : (knownWalls.get(example.boardId) ?? extraWalls.get(example.boardId));
    return {
      boardType: example.boardType,
      layoutId: example.layoutId,
      climbUuid: example.climbUuid,
      climbName: climb?.name ?? null,
      angle: example.angle,
      difficulty: example.difficulty,
      status: example.status,
      climbedAt: isoOf(example.climbedAt),
      date: example.date,
      frames: climb?.frames ?? null,
      renderBoard: climb
        ? resolveRenderBoard({
            boardType: example.boardType,
            climbLayoutId: example.layoutId,
            compatibleSizeIds: entry?.compatibleSizeIds ?? null,
            requiredSetIds: entry?.requiredSetIds ?? null,
            tickBoard: wall ? toTickBoardCandidate(wall) : null,
            ownerBoards,
          })
        : null,
    };
  });
}

/** The builder's answer as the `ProfileBenchmarks` GraphQL type. */
export async function toProfileBenchmarksResponse(
  userId: string,
  result: ProfileBenchmarks,
  lists: ReadonlyMap<string, readonly BenchmarkListEntry[]>,
  walls: ReadonlyMap<number, BenchmarkWall>,
): Promise<ProfileBenchmarksResponse> {
  const period = result.period
    ? {
        ...result.period,
        examples: await examplesWithArt(userId, result.period.examples, lists, walls),
      }
    : null;
  return { ...result, period };
}
