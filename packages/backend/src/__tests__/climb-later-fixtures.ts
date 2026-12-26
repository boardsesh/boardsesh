import { sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { users } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbLaterMutations } from '../graphql/resolvers/climb-later/mutations';
import { favoriteMutations } from '../graphql/resolvers/favorites/mutations';
import { climbLaterQueries } from '../graphql/resolvers/climb-later/queries';
import { playlistQueries } from '../graphql/resolvers/playlists/queries';
import { resetAllRateLimits } from '../utils/rate-limiter';

export const OWNER = 'climb-later-owner';
export const STRANGER = 'climb-later-stranger';
export const PRIVATE_WALL = 'climb-later-wall';
export const WALL_LAYOUT = 976_002;
/** On PRIVATE_WALL, which STRANGER owns. */
export const WALL_CLIMB = 'cl-spray';

export function ctxFor(userId: string | null): ConnectionContext {
  return {
    connectionId: `climb-later-${userId ?? 'anonymous'}`,
    isAuthenticated: userId !== null,
    userId: userId ?? undefined,
    sessionId: null,
    boardPath: null,
    controllerId: null,
    controllerApiKey: null,
  } as unknown as ConnectionContext;
}

type AddInput = Parameters<typeof climbLaterMutations.addClimbLater>[1]['input'];
type RemoveInput = Parameters<typeof climbLaterMutations.removeClimbLater>[1]['input'];
type SmartInput = Parameters<typeof playlistQueries.smartPlaylist>[1]['input'];

/** The write every current app sends. */
export const save = (input: { climbUuid: string; boardType?: string; angle?: number }, userId = OWNER) =>
  favoriteMutations.addFavorite(
    undefined,
    { input: { climbUuid: input.climbUuid, boardName: input.boardType ?? 'kilter', angle: input.angle } },
    ctxFor(userId),
  );

export const unsave = (input: { climbUuid: string; boardType?: string }, userId = OWNER) =>
  favoriteMutations.removeFavorite(
    undefined,
    { input: { climbUuid: input.climbUuid, boardName: input.boardType ?? 'kilter' } },
    ctxFor(userId),
  );

/** The writes test builds sent before the list became the climber's favourites. */
export const oldSave = (input: Partial<AddInput> & { climbUuid: string }, userId = OWNER) =>
  climbLaterMutations.addClimbLater(undefined, { input: { boardType: 'kilter', ...input } }, ctxFor(userId));

export const oldRemove = (input: Partial<RemoveInput> & { climbUuid: string }, userId = OWNER) =>
  climbLaterMutations.removeClimbLater(undefined, { input: { boardType: 'kilter', ...input } }, ctxFor(userId));

export const preview = (userId: string | null = OWNER) =>
  climbLaterQueries.climbLaterClearPreview(undefined, undefined, ctxFor(userId));

export const clearList = async (scope: 'ALL' | 'SENT', savedBefore: string, userId: string | null = OWNER) => {
  const input = { scope, savedBefore };
  const { removed } = await climbLaterMutations.clearClimbLaterList(undefined, { input }, ctxFor(userId));
  return removed.map((climb) => climb.climbUuid).sort();
};

/** The clear as the app sends it, with the number its confirm said. */
export const clearCounted = async (scope: 'ALL' | 'SENT', counted: Awaited<ReturnType<typeof preview>>) => {
  const confirmedCount = scope === 'SENT' ? counted.sentCount : counted.climbCount;
  const input = { scope, savedBefore: counted.savedBefore!, confirmedCount };
  const { removed, confirmAgain } = await climbLaterMutations.clearClimbLaterList(undefined, { input }, ctxFor(OWNER));
  return { removed: removed.map((climb) => climb.climbUuid).sort(), confirmAgain };
};

/** A favourite as an earlier app left it: at a time, at an angle, on any uuid. */
export async function heart(input: {
  climbUuid: string;
  at: string;
  boardType?: string;
  angle?: number;
  userId?: string;
}) {
  await db.execute(sql`
    INSERT INTO user_favorites (user_id, board_name, climb_uuid, angle, created_at, updated_at)
    VALUES (${input.userId ?? OWNER}, ${input.boardType ?? 'kilter'}, ${input.climbUuid}, ${input.angle ?? 0}, ${input.at}, ${input.at})
  `);
}

/** A row in the store from before favourites. */
export async function oldStoreSave(input: {
  climbUuid: string;
  savedAt: string;
  boardType?: string;
  angle?: number;
  userId?: string;
}) {
  await db.execute(sql`
    INSERT INTO user_climb_later (user_id, board_type, climb_uuid, angle, saved_at)
    VALUES (${input.userId ?? OWNER}, ${input.boardType ?? 'kilter'}, ${input.climbUuid}, ${input.angle ?? null}, ${input.savedAt})
  `);
}

export const entries = (userId: string | null = OWNER) =>
  climbLaterQueries.myClimbLater(undefined, undefined, ctxFor(userId));

export const listed = async (userId = OWNER) => (await entries(userId)).map((entry) => entry.climbUuid);

export const smartList = (input: Partial<SmartInput> = {}, viewer: string | null = OWNER) =>
  playlistQueries.smartPlaylist(null, { input: { type: 'CLIMB_LATER', userId: OWNER, ...input } }, ctxFor(viewer));

export const setters = (viewer: string | null, userId = OWNER, smartType = 'CLIMB_LATER') =>
  playlistQueries.playlistSetters(null, { input: { smartType, userId } }, ctxFor(viewer));

/** The favourites as stored, hidden and duplicate ones included, as `board:uuid:angle`. */
export async function storedFavorites(userId = OWNER): Promise<string[]> {
  const rows = (await db.execute(sql`
    SELECT board_name || ':' || climb_uuid || ':' || angle AS favorite
    FROM user_favorites WHERE user_id = ${userId}
  `)) as unknown as Array<{ favorite: string }>;
  return rows.map((row) => row.favorite).sort();
}

/** The rows of the store from before favourites. */
export async function storedSaves(userId = OWNER) {
  return (await db.execute(sql`
    SELECT board_type, climb_uuid, angle, is_mirror,
      to_char(saved_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS saved_at
    FROM user_climb_later WHERE user_id = ${userId} ORDER BY board_type, climb_uuid
  `)) as unknown as Array<{
    board_type: string;
    climb_uuid: string;
    angle: number | null;
    is_mirror: boolean;
    saved_at: string;
  }>;
}

export async function tombstones(
  tableName: 'user_favorites' | 'user_climb_later' = 'user_favorites',
  userId = OWNER,
): Promise<string[]> {
  const rows = (await db.execute(sql`
    SELECT record_id FROM sync_deletions
    WHERE table_name = ${tableName} AND user_id = ${userId}
  `)) as unknown as Array<{ record_id: string }>;
  return rows.map((row) => row.record_id).sort();
}

export async function tick(input: {
  uuid: string;
  climbUuid: string;
  climbedAt: string;
  createdAt?: string;
  boardType?: string;
  status?: 'flash' | 'send' | 'attempt';
  angle?: number;
  userId?: string;
}) {
  await db.execute(sql`
    INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, attempt_count, climbed_at, created_at)
    VALUES (${input.uuid}, ${input.userId ?? OWNER}, ${input.boardType ?? 'kilter'}, ${input.climbUuid}, ${input.angle ?? 40},
            ${input.status ?? 'send'}::tick_status, 1, ${input.climbedAt}, ${input.createdAt ?? input.climbedAt})
  `);
}

export const deleteTick = (uuid: string) => db.execute(sql`DELETE FROM boardsesh_ticks WHERE uuid = ${uuid}`);

export async function seedClimb(uuid: string, boardType: string, layoutId: number, setter: string) {
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, description, frames, is_listed, is_draft, frames_count)
    VALUES (${uuid}, ${boardType}, ${layoutId}, ${setter}, ${`Name of ${uuid}`}, '', 'p1r12', true, false, 1)
  `);
}

/**
 * Four Kilter climbs, a MoonBoard one, `cl-a-old` a duplicate of `cl-a`, a
 * MoonBoard chain of duplicates ending at `cl-m`, and one climb on a private
 * spray wall STRANGER owns.
 */
export async function resetClimbLaterFixtures() {
  resetAllRateLimits();
  await clearClimbLaterFixtures();
  await db
    .insert(users)
    .values([OWNER, STRANGER].map((id) => ({ id, email: `${id}@test.invalid`, name: `Name of ${id}` })))
    .onConflictDoNothing();
  await seedClimb('cl-a', 'kilter', 1, 'alice');
  await seedClimb('cl-b', 'kilter', 1, 'alice');
  await seedClimb('cl-c', 'kilter', 1, 'bob');
  await seedClimb('cl-t', 'tension', 9, 'carol');
  await seedClimb('cl-m', 'moonboard', 2, 'moony');
  await seedClimb('cl-m-old', 'moonboard', 2, 'moony');
  await db.execute(sql`
    INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source) VALUES
      ('kilter', 'cl-a-old', 'cl-a', 'test'), ('kilter', 'cl-a', 'cl-a', 'test'),
      ('moonboard', 'cl-m-oldest', 'cl-m-old', 'test'), ('moonboard', 'cl-m-old', 'cl-m', 'test')
  `);
  await db.execute(sql`
    INSERT INTO user_boards (uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name, is_public)
    VALUES (${PRIVATE_WALL}, ${PRIVATE_WALL}, ${STRANGER}, 'spray', ${WALL_LAYOUT}, ${WALL_LAYOUT}, '1', 'Garage', false)
  `);
  await db.execute(sql`INSERT INTO spray_walls (board_uuid, layout_id) VALUES (${PRIVATE_WALL}, ${WALL_LAYOUT})`);
  await seedClimb(WALL_CLIMB, 'spray', WALL_LAYOUT, 'sprayer');
}

export async function clearClimbLaterFixtures() {
  await db.execute(sql`DELETE FROM user_climb_later WHERE user_id IN (${OWNER}, ${STRANGER})`);
  await db.execute(sql`DELETE FROM user_favorites WHERE user_id IN (${OWNER}, ${STRANGER})`);
  await db.execute(sql`DELETE FROM boardsesh_ticks WHERE user_id IN (${OWNER}, ${STRANGER})`);
  await db.execute(sql`DELETE FROM board_climb_stats WHERE climb_uuid LIKE 'cl-%'`);
  await db.execute(sql`DELETE FROM board_climb_aliases WHERE alias_uuid LIKE 'cl-%'`);
  await db.execute(sql`DELETE FROM spray_walls WHERE board_uuid = ${PRIVATE_WALL}`);
  await db.execute(sql`DELETE FROM user_boards WHERE uuid = ${PRIVATE_WALL}`);
  await db.execute(sql`DELETE FROM board_climbs WHERE uuid LIKE 'cl-%'`);
  // Last: the deletes above write tombstones of their own.
  await db.execute(sql`DELETE FROM sync_deletions WHERE user_id IN (${OWNER}, ${STRANGER}) OR user_id IS NULL`);
}
