import { sql } from 'drizzle-orm';
import { db } from '../../db/client';

export const PREFIX = 'invite-preview';
export const HOST_ID = `${PREFIX}-host`;
export const HOST_EMAIL = `${PREFIX}-host@example.com`;
export const EMAIL_NAMED_HOST_ID = `${PREFIX}-email-named-host`;
const NAMELESS_HOST_ID = `${PREFIX}-nameless-host`;

export const GYM_PUBLIC_UUID = `${PREFIX}-gym-public`;
const GYM_PRIVATE_UUID = `${PREFIX}-gym-private`;

export const SESSION = {
  live: `${PREFIX}-live`,
  dormant: `${PREFIX}-dormant`,
  ended: `${PREFIX}-ended`,
  endedSkewed: `${PREFIX}-ended-skewed`,
  inferred: `${PREFIX}-inferred`,
  noBoard: `${PREFIX}-no-board`,
  boardWithoutGym: `${PREFIX}-board-without-gym`,
  privateBoard: `${PREFIX}-private-board`,
  unlistedBoard: `${PREFIX}-unlisted-board`,
  deletedBoard: `${PREFIX}-deleted-board`,
  hiddenLocationBoard: `${PREFIX}-hidden-location-board`,
  privateGym: `${PREFIX}-private-gym`,
  sprayBoard: `${PREFIX}-spray-board`,
  sprayPathOnly: `${PREFIX}-spray-path-only`,
  spraySlugOnly: `${PREFIX}-spray-slug-only`,
  privateNamedBoard: `${PREFIX}-private-named-board`,
  emailNamedHost: `${PREFIX}-email-named-host`,
  namelessHost: `${PREFIX}-nameless-host`,
  noCreator: `${PREFIX}-no-creator`,
} as const;

export const BOARD_PATH = 'kilter/1/10/1,20/40';

export let boardIds: Record<
  'gym' | 'home' | 'private' | 'unlisted' | 'deleted' | 'hiddenLocation' | 'privateGym' | 'spray',
  number
>;
const insertUser = async (id: string, email: string, name: string | null) => {
  await db.execute(sql`
    INSERT INTO "users" (id, email, name, created_at, updated_at)
    VALUES (${id}, ${email}, ${name}, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
};

const insertGym = async (uuid: string, name: string, isPublic: boolean): Promise<number> => {
  const result = await db.execute(sql`
    INSERT INTO gyms (uuid, name, slug, owner_id, is_public, created_at, updated_at)
    VALUES (${uuid}, ${name}, ${uuid}, ${HOST_ID}, ${isPublic}, now(), now())
    RETURNING id
  `);
  return Number(Array.from(result as Iterable<{ id: number }>)[0].id);
};

type BoardSeed = {
  key: string;
  name: string;
  sizeId: number;
  boardType?: string;
  gymId?: number | null;
  isPublic?: boolean;
  isUnlisted?: boolean;
  hideLocation?: boolean;
  deleted?: boolean;
};

const insertBoard = async (seed: BoardSeed): Promise<number> => {
  const uuid = `${PREFIX}-board-${seed.key}`;
  const result = await db.execute(sql`
    INSERT INTO user_boards (
      uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name,
      gym_id, is_public, is_unlisted, hide_location, deleted_at
    )
    VALUES (
      ${uuid}, ${uuid}, ${HOST_ID}, ${seed.boardType ?? 'kilter'}, 1, ${seed.sizeId}, '1,20', ${seed.name},
      ${seed.gymId ?? null}, ${seed.isPublic ?? true}, ${seed.isUnlisted ?? false}, ${seed.hideLocation ?? false},
      ${seed.deleted ? sql`now()` : sql`NULL`}
    )
    RETURNING id
  `);
  return Number(Array.from(result as Iterable<{ id: number }>)[0].id);
};

type SessionSeed = {
  id: string;
  boardId?: number | null;
  createdBy?: string | null;
  status?: 'active' | 'ended';
  ended?: boolean;
};

const insertSession = async (seed: SessionSeed) => {
  await db.execute(sql`
    INSERT INTO board_sessions (id, board_path, created_by_user_id, name, board_id, status, ended_at, is_public)
    VALUES (
      ${seed.id}, ${BOARD_PATH}, ${seed.createdBy === undefined ? HOST_ID : seed.createdBy}, 'Tuesday projecting',
      ${seed.boardId ?? null}, ${seed.status ?? 'active'}, ${seed.ended ? sql`now()` : sql`NULL`}, true
    )
  `);
};

export const cleanup = async () => {
  await db.execute(sql`DELETE FROM board_sessions WHERE id LIKE ${`${PREFIX}-%`}`);
  await db.execute(sql`DELETE FROM user_boards WHERE uuid LIKE ${`${PREFIX}-board-%`}`);
  await db.execute(sql`DELETE FROM gyms WHERE uuid IN (${GYM_PUBLIC_UUID}, ${GYM_PRIVATE_UUID})`);
  await db.execute(sql`DELETE FROM "users" WHERE id IN (${HOST_ID}, ${EMAIL_NAMED_HOST_ID}, ${NAMELESS_HOST_ID})`);
};

export async function seedInviteBoards() {
  await cleanup();

  await insertUser(HOST_ID, HOST_EMAIL, 'Account Name');
  await db.execute(sql`
      INSERT INTO user_profiles (user_id, display_name) VALUES (${HOST_ID}, '  Alex Honnold  ')
      ON CONFLICT (user_id) DO UPDATE SET display_name = excluded.display_name
    `);
  // An account whose stored name IS its email address, and no profile name.
  await insertUser(EMAIL_NAMED_HOST_ID, `${PREFIX}-leak@example.com`, `${PREFIX}-leak@example.com`);
  await insertUser(NAMELESS_HOST_ID, `${PREFIX}-nameless@example.com`, null);

  const publicGymId = await insertGym(GYM_PUBLIC_UUID, 'The Climbing Hangar', true);
  const privateGymId = await insertGym(GYM_PRIVATE_UUID, 'Garage Wall', false);

  const gymBoardId = await insertBoard({ key: 'gym', name: 'Hangar Kilter', sizeId: 10, gymId: publicGymId });
  const homeBoardId = await insertBoard({ key: 'home', name: 'Home Wall', sizeId: 11 });
  const privateBoardId = await insertBoard({
    key: 'private',
    name: 'Secret Board',
    sizeId: 12,
    gymId: publicGymId,
    isPublic: false,
  });
  const unlistedBoardId = await insertBoard({
    key: 'unlisted',
    name: 'Unlisted Board',
    sizeId: 13,
    gymId: publicGymId,
    isUnlisted: true,
  });
  const deletedBoardId = await insertBoard({
    key: 'deleted',
    name: 'Deleted Board',
    sizeId: 14,
    gymId: publicGymId,
    deleted: true,
  });
  const hiddenLocationBoardId = await insertBoard({
    key: 'hidden-location',
    name: 'No Address Board',
    sizeId: 15,
    gymId: publicGymId,
    hideLocation: true,
  });
  const privateGymBoardId = await insertBoard({
    key: 'private-gym',
    name: 'Garage Kilter',
    sizeId: 16,
    gymId: privateGymId,
  });
  const sprayBoardId = await insertBoard({
    key: 'spray',
    name: 'Basement Spray',
    sizeId: 17,
    boardType: 'spray',
    gymId: publicGymId,
  });

  boardIds = {
    gym: gymBoardId,
    home: homeBoardId,
    private: privateBoardId,
    unlisted: unlistedBoardId,
    deleted: deletedBoardId,
    hiddenLocation: hiddenLocationBoardId,
    privateGym: privateGymBoardId,
    spray: sprayBoardId,
  };
}

export async function seedInvites() {
  await insertSession({ id: SESSION.live, boardId: boardIds.gym });
  await insertSession({ id: SESSION.dormant, boardId: boardIds.gym });
  await insertSession({ id: SESSION.ended, boardId: boardIds.gym, status: 'ended', ended: true });
  await insertSession({ id: SESSION.endedSkewed, boardId: boardIds.gym, ended: true });
  await insertSession({ id: SESSION.noBoard });
  await insertSession({ id: SESSION.boardWithoutGym, boardId: boardIds.home });
  await insertSession({ id: SESSION.privateBoard, boardId: boardIds.private });
  await insertSession({ id: SESSION.unlistedBoard, boardId: boardIds.unlisted });
  await insertSession({ id: SESSION.deletedBoard, boardId: boardIds.deleted });
  await insertSession({ id: SESSION.hiddenLocationBoard, boardId: boardIds.hiddenLocation });
  await insertSession({ id: SESSION.privateGym, boardId: boardIds.privateGym });
  await insertSession({ id: SESSION.sprayBoard, boardId: boardIds.spray });
  await insertSession({ id: SESSION.emailNamedHost, boardId: boardIds.gym, createdBy: EMAIL_NAMED_HOST_ID });
  await insertSession({ id: SESSION.namelessHost, boardId: boardIds.gym, createdBy: NAMELESS_HOST_ID });
  await insertSession({ id: SESSION.noCreator, boardId: boardIds.gym, createdBy: null });
  // An inferred session: rebuilt from one climber's ticks, no board path.
  await db.execute(sql`
      INSERT INTO board_sessions (id, board_path, created_by_user_id, status, origin)
      VALUES (${SESSION.inferred}, NULL, ${HOST_ID}, 'active', 'inferred')
    `);
}
