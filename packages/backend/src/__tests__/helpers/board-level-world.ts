import { like } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../db/client';

/** Climbers, sends and boards for the board level tests. Every row starts with the prefix. */
export const PREFIX = 'board-level-';
export const CLIMBER = `${PREFIX}climber`;
export const STRANGER = `${PREFIX}stranger`;
export const KILTER = { boardType: 'kilter', layoutId: 1 };
export const MOONBOARD = { boardType: 'moonboard', layoutId: 2 };

const DAY_MS = 24 * 60 * 60 * 1000;
export const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();

export type Send = {
  name: string;
  grade?: number | null;
  universalGrade?: number;
  confidence?: string;
  gradedAngle?: number;
  userId?: string;
  boardType?: string;
  layoutId?: number;
  angle?: number;
  setAngle?: number;
  stats?: { displayDifficulty: number; benchmarkDifficulty?: number };
  ownDifficulty?: number;
  status?: 'flash' | 'send' | 'attempt';
  climbedAt?: string;
  origin?: 'native' | 'json_import';
  throughAlias?: boolean;
  onlyMe?: boolean;
};

export async function logSend(send: Send): Promise<void> {
  const { boardType = 'kilter', layoutId = 1, angle = 40, userId = CLIMBER } = send;
  const climbUuid = `${PREFIX}climb-${send.name}`;
  const aliasUuid = `${PREFIX}alias-${send.name}`;
  const tickUuid = `${PREFIX}tick-${send.name}`;
  await db.insert(schema.boardClimbs).values({
    uuid: climbUuid,
    boardType,
    layoutId,
    angle: send.setAngle ?? angle,
    name: send.name,
    frames: 'p1r1',
    isListed: true,
    isDraft: false,
  });
  if (send.grade !== undefined) {
    await db.insert(schema.boardClimbGrades).values({
      boardType,
      climbUuid,
      angle: send.gradedAngle ?? angle,
      localGrade: send.grade,
      universalGrade: send.universalGrade,
      confidence: send.confidence ?? 'confirmed',
      modelVersion: 'test',
      coeffVersion: 'test',
    });
  }
  if (send.stats) {
    await db.insert(schema.boardClimbStats).values({ boardType, climbUuid, angle, ...send.stats });
  }
  if (send.throughAlias) {
    await db
      .insert(schema.boardClimbAliases)
      .values({ boardType, aliasUuid, canonicalUuid: climbUuid, source: 'board-level-test' });
  }
  await db.insert(schema.boardseshTicks).values({
    uuid: tickUuid,
    userId,
    boardType,
    climbUuid: send.throughAlias ? aliasUuid : climbUuid,
    angle,
    status: send.status ?? 'send',
    difficulty: send.ownDifficulty,
    climbedAt: send.climbedAt ?? daysBefore(new Date(), 1),
    origin: send.origin ?? 'native',
  });
  if (send.onlyMe) {
    await db
      .insert(schema.contentPrivacy)
      .values({ entityType: 'tick', entityId: tickUuid, ownerId: userId, audience: 'only_me' });
  }
}

export async function clearBoardLevelWorld(): Promise<void> {
  await db.delete(schema.contentPrivacy).where(like(schema.contentPrivacy.entityId, `${PREFIX}%`));
  await db.delete(schema.boardseshTicks).where(like(schema.boardseshTicks.uuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbGrades).where(like(schema.boardClimbGrades.climbUuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbStats).where(like(schema.boardClimbStats.climbUuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbs).where(like(schema.boardClimbs.uuid, `${PREFIX}%`));
  await db.delete(schema.userBoards).where(like(schema.userBoards.uuid, `${PREFIX}%`));
  await db.delete(schema.users).where(like(schema.users.id, `${PREFIX}%`));
}

/** An empty world with the two climbers in it. */
export async function seedClimbers(): Promise<void> {
  await clearBoardLevelWorld();
  await db.insert(schema.users).values([CLIMBER, STRANGER].map((id) => ({ id, email: `${id}@test.com`, name: id })));
}

export async function addBoard(
  name: string,
  ownerId: string,
  board: { boardType: string; layoutId: number; sizeId?: number; setIds?: string },
): Promise<string> {
  const uuid = `${PREFIX}${name}`;
  await db.insert(schema.userBoards).values({
    sizeId: board.boardType === 'moonboard' ? 1 : 10,
    setIds: '1,20',
    ...board,
    uuid,
    slug: uuid,
    ownerId,
    name,
    angle: 40,
    isPublic: true,
  });
  return uuid;
}

/** A climb a recommendation list can hold, well rated and climbed often. */
export async function addCandidate(
  name: string,
  difficulty: number,
  climb: { boardType?: string; layoutId?: number; requiredSetIds?: number[]; angle?: number } = {},
): Promise<string> {
  const { boardType = 'kilter', layoutId = 1, requiredSetIds = [1], angle = 40 } = climb;
  const uuid = `${PREFIX}climb-${name}`;
  await db.insert(schema.boardClimbs).values({
    uuid,
    boardType,
    layoutId,
    // A Kilter climb has no angle of its own; a MoonBoard problem is set at one.
    angle: boardType === 'moonboard' ? angle : null,
    name,
    frames: 'p1r1',
    isListed: true,
    isDraft: false,
    compatibleSizeIds: boardType === 'moonboard' ? null : [7, 10],
    requiredSetIds,
  });
  await db.insert(schema.boardClimbStats).values({
    boardType,
    climbUuid: uuid,
    angle,
    displayDifficulty: difficulty,
    ascensionistCount: 50,
    qualityAverage: 4.5,
  });
  return uuid;
}

export const signedIn = (userId: string) =>
  ({ connectionId: `conn-${userId}`, isAuthenticated: true, userId }) as unknown as ConnectionContext;
export const signedOut = { connectionId: 'conn-out', isAuthenticated: false } as unknown as ConnectionContext;
