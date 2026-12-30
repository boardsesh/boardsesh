import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { expect } from 'vite-plus/test';
import { rowsFromResult } from '@boardsesh/db/client';
import type { ConnectionContext, GymPicksSurface } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import { gymPicksMutations, gymPicksQueries } from '../../graphql/resolvers/social/gym-picks';

/** Fixtures for the gym picks tests: a gym, its boards, climbs and public lists. */
export const OWNER = 'gym-picks-owner';
export const AUTHOR = 'gym-picks-author';
export const STRANGER = 'gym-picks-stranger';
export const EDITOR = 'gym-picks-editor';
export const ctx = (userId: string | null = OWNER): ConnectionContext =>
  (userId
    ? { isAuthenticated: true, userId, connectionId: randomUUID() }
    : { isAuthenticated: false, connectionId: randomUUID() }) as ConnectionContext;

export type Picked = {
  position: number;
  /** Staff only; null for everyone else. */
  fitCount: number | null;
  angle: number | null;
  isVisibleToClimbers: boolean;
  shownToViewer: boolean;
};
export type PickAnswer = Picked & {
  board: { uuid: string };
  playlist: { uuid: string; name: string; climbCount: number };
};

export async function gym() {
  for (const user of [OWNER, AUTHOR, STRANGER, EDITOR]) {
    await db.execute(sql`INSERT INTO users (id, email, name) VALUES (${user}, ${user + '@test.invalid'}, ${user})
      ON CONFLICT (id) DO NOTHING`);
  }
  const uuid = randomUUID();
  const [created] = rowsFromResult<{ id: string }>(
    await db.execute(sql`
    INSERT INTO gyms (uuid, name, slug, owner_id) VALUES (${uuid}, 'Picks gym', ${uuid}, ${OWNER}) RETURNING id`),
  );
  return { id: Number(created.id), uuid };
}

export async function board(gymId: number, { type = 'kilter', layout = 1, angle = 40, adjustable = false } = {}) {
  const uuid = randomUUID();
  const [created] = rowsFromResult<{ id: string }>(
    await db.execute(sql`
    INSERT INTO user_boards (uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name, gym_id,
      is_public, angle, is_angle_adjustable)
    VALUES (${uuid}, ${uuid}, ${OWNER}, ${type}, ${layout}, ${type === 'spray' ? layout : 8},
      '1,2', 'Picks board', ${gymId}, true, ${angle}, ${adjustable}) RETURNING id`),
  );
  return { id: Number(created.id), uuid };
}

export async function climb(layout = 1, sizes = [8]) {
  const uuid = randomUUID();
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, frames, is_listed, is_draft, compatible_size_ids, required_set_ids)
    VALUES (${uuid}, 'kilter', ${layout}, 'p1r1', true, false, ${sql.raw(`ARRAY[${sizes.join(',')}]::int[]`)}, ARRAY[1])
  `);
  return uuid;
}

export async function playlist(
  climbs: { uuid: string; angle?: number }[],
  { owner = AUTHOR, isPublic = true, layout = 1 as number | null, name = 'Intro list' } = {},
) {
  const uuid = randomUUID();
  const [created] = rowsFromResult<{ id: string }>(
    await db.execute(sql`
    INSERT INTO playlists (uuid, name, board_type, layout_id, is_public)
    VALUES (${uuid}, ${name}, 'kilter', ${layout}, ${isPublic}) RETURNING id
  `),
  );
  await db.execute(sql`INSERT INTO playlist_ownership (playlist_id, user_id) VALUES (${created.id}, ${owner})`);
  for (const entry of climbs) {
    await db.execute(sql`INSERT INTO playlist_climbs (playlist_id, climb_uuid, angle)
      VALUES (${created.id}, ${entry.uuid}, ${entry.angle ?? 40})`);
  }
  return { id: created.id, uuid };
}

/** A gym with one 40° Kilter board and a public list of two climbs that light on it. */
export async function world() {
  const home = await gym();
  const wall = await board(home.id);
  const list = await playlist([{ uuid: await climb() }, { uuid: await climb() }]);
  return { home, wall, list };
}

export const save = (gymUuid: string, picks: { boardUuid: string; playlistUuid: string }[], userId: string = OWNER) =>
  gymPicksMutations.setGymPicks(null, { input: { gymUuid, picks } }, ctx(userId)) as Promise<PickAnswer[]>;
export const read = (gymUuid: string, userId: string | null = STRANGER, surface?: GymPicksSurface | null) =>
  gymPicksQueries.gymPicks(null, { gymUuid, surface }, ctx(userId)) as Promise<PickAnswer[]>;
export type OptionsPage = {
  options: { playlist: { uuid: string }; fitCount: number; angle: number | null }[];
  nextCursor: string | null;
};
export const options = (gymUuid: string, boardUuid: string, search?: string, cursor?: string | null) =>
  gymPicksQueries.gymPickOptions(
    null,
    { input: { gymUuid, boardUuid, search, cursor } },
    ctx(),
  ) as Promise<OptionsPage>;
export const code = (code: string) => expect.objectContaining({ extensions: expect.objectContaining({ code }) });

/** A new climber with no ticks yet, so each test starts from an empty logbook. */
export async function climber() {
  const id = `gym-picks-climber-${randomUUID()}`;
  await db.execute(sql`INSERT INTO users (id, email, name) VALUES (${id}, ${id + '@test.invalid'}, ${id})`);
  return id;
}

/** One Kilter tick by `userId` at the naive UTC `climbedAt`, on `boardId` (null: no board, like most imports). */
export async function tick(userId: string, boardId: number | null, climbedAt: string, origin = 'native') {
  await db.execute(sql`
    INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, origin, board_id)
    VALUES (${randomUUID()}, ${userId}, 'kilter', ${randomUUID()}, 40, 'send', ${climbedAt}, ${origin}::tick_origin,
      ${boardId})
  `);
}
