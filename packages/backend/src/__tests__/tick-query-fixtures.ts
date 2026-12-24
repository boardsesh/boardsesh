import { sql } from 'drizzle-orm';
import { db } from '../db/client';

export const TEST_USER_ID = 'tick-queries-test-user';
export const OTHER_USER_ID = 'tick-queries-other-user';
export const CLIMB_PREFIX = 'tick-queries-test-climb-';

export const insertUser = async (id: string) => {
  await db.execute(sql`
    INSERT INTO "users" (id, email, name, created_at, updated_at)
    VALUES (${id}, ${id + '@test.com'}, ${'Test ' + id}, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
};

export const insertClimb = async (
  uuid: string,
  name: string,
  options: {
    boardType?: string;
    layoutId?: number;
    setterUsername?: string | null;
    isDraft?: boolean;
    authorId?: string;
  } = {},
) => {
  const boardType = options.boardType ?? 'kilter';
  const layoutId = options.layoutId ?? 1;
  const setterUsername = options.setterUsername === undefined ? 'test-setter' : options.setterUsername;
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, user_id, name, frames, frames_count, is_draft, is_listed, edge_left, edge_right, edge_bottom, edge_top, created_at)
    VALUES (${uuid}, ${boardType}, ${layoutId}, ${setterUsername}, ${options.authorId ?? null}, ${name}, 'p1r1', 1, ${options.isDraft ?? false}, true, 0, 100, 0, 150, '2024-01-01')
    ON CONFLICT (uuid) DO NOTHING
  `);
};

export const insertTick = async (params: {
  uuid: string;
  userId?: string;
  climbUuid: string;
  climbedAt: string;
  status: 'flash' | 'send' | 'attempt';
  attemptCount?: number;
  boardType?: string;
  difficulty?: number;
  angle?: number;
  boardId?: number;
  quality?: number;
}) => {
  const userId = params.userId ?? TEST_USER_ID;
  const attemptCount = params.attemptCount ?? 1;
  const boardType = params.boardType ?? 'kilter';
  const angle = params.angle ?? 40;
  await db.execute(sql`
    INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, attempt_count, difficulty, quality, climbed_at, board_id)
    VALUES (${params.uuid}, ${userId}, ${boardType}, ${params.climbUuid}, ${angle}, ${params.status}, ${attemptCount}, ${params.difficulty ?? null}, ${params.quality ?? null}, ${params.climbedAt}, ${params.boardId ?? null})
  `);
};

export const insertPrivateBoard = async (name: string): Promise<number> => {
  const rows = (await db.execute(sql`
    INSERT INTO user_boards (uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name, is_public)
    VALUES (${`${CLIMB_PREFIX}board-${name}`}, ${`${CLIMB_PREFIX}slug-${name}`}, ${TEST_USER_ID}, 'kilter', 1, 1, '1', ${name}, false)
    RETURNING id
  `)) as unknown as Array<{ id: number }>;
  return Number(rows[0].id);
};

/** A board the test user owns, with a real Kilter layout-1 size/set combo. */
export const insertOwnedBoard = async (params: {
  name: string;
  sizeId: number;
  setIds?: string;
  isPublic?: boolean;
}): Promise<number> => {
  const rows = (await db.execute(sql`
    INSERT INTO user_boards (uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name, is_public)
    VALUES (
      ${`${CLIMB_PREFIX}board-${params.name}`}, ${`${CLIMB_PREFIX}slug-${params.name}`}, ${TEST_USER_ID},
      'kilter', 1, ${params.sizeId}, ${params.setIds ?? '1,20'}, ${params.name}, ${params.isPublic ?? true}
    )
    RETURNING id
  `)) as unknown as Array<{ id: number }>;
  return Number(rows[0].id);
};
