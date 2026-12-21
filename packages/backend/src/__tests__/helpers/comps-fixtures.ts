import { v4 as uuidv4 } from 'uuid';
import { eq, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { CompSetup } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { __resetGymCompsFlagForTests } from '../../services/gym-comps-flag';
import { compMutations } from '../../graphql/resolvers/comps';
import { resetAllRateLimits } from '../../utils/rate-limiter';

/**
 * Shared seed for the comp setup tests (comps-setup-*.test.ts): a public gym
 * with an owner, an editor, a plain member, a judge-to-be and a stranger; a
 * Kilter board linked to it; and a second gym's board for the wrong-gym cases.
 */

export const COMP_USERS = {
  owner: 'comp-owner',
  editor: 'comp-editor',
  member: 'comp-member',
  judge: 'comp-judge',
  stranger: 'comp-stranger',
} as const;

export const COMP_BOARD = { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 } as const;

let connectionCounter = 0;

export function authCtx(userId: string): ConnectionContext {
  return {
    connectionId: `comp-conn-${userId}-${connectionCounter++}`,
    isAuthenticated: true,
    userId,
  } as ConnectionContext;
}

export function anonCtx(): ConnectionContext {
  return { connectionId: `comp-conn-anon-${connectionCounter++}`, isAuthenticated: false } as ConnectionContext;
}

const savedOverrides = process.env.FEATURE_FLAG_OVERRIDES;

export function setGymCompsFlag(on: boolean): void {
  process.env.FEATURE_FLAG_OVERRIDES = on ? 'gym-comps' : 'gym-comps=false';
  __resetGymCompsFlagForTests();
}

export function restoreGymCompsFlag(): void {
  if (savedOverrides === undefined) {
    delete process.env.FEATURE_FLAG_OVERRIDES;
  } else {
    process.env.FEATURE_FLAG_OVERRIDES = savedOverrides;
  }
  __resetGymCompsFlagForTests();
}

export type CompSeed = {
  gym: { id: number; uuid: string };
  board: { id: number; uuid: string };
  otherGymBoard: { id: number; uuid: string };
};

async function insertGym(ownerId: string, name: string): Promise<{ id: number; uuid: string }> {
  const [gym] = await db
    .insert(dbSchema.gyms)
    .values({
      uuid: uuidv4(),
      name,
      slug: `${name.toLowerCase().replace(/\W+/g, '-')}-${uuidv4().slice(0, 6)}`,
      ownerId,
    })
    .returning({ id: dbSchema.gyms.id, uuid: dbSchema.gyms.uuid });
  return gym;
}

async function insertBoard(ownerId: string, gymId: number, sizeId: number): Promise<{ id: number; uuid: string }> {
  const uuid = uuidv4();
  const [board] = await db
    .insert(dbSchema.userBoards)
    .values({
      uuid,
      slug: uuid,
      ownerId,
      boardType: COMP_BOARD.boardType,
      layoutId: COMP_BOARD.layoutId,
      sizeId,
      setIds: COMP_BOARD.setIds,
      name: `Comp wall ${sizeId}`,
      gymId,
      angle: COMP_BOARD.angle,
    })
    .returning({ id: dbSchema.userBoards.id, uuid: dbSchema.userBoards.uuid });
  return board;
}

/** Empty every table the comp tests write, then seed the gym, its staff and boards. */
export async function seedCompWorld(): Promise<CompSeed> {
  resetAllRateLimits();
  setGymCompsFlag(true);
  await db.execute(sql`
    TRUNCATE TABLE
      "comp_logbook_ticks", "comp_score_events", "comp_staff", "comp_entrants", "comp_rungs", "comp_divisions",
      "comp_categories", "comps", "playlist_climbs", "playlist_ownership", "playlists",
      "community_roles", "gym_members", "gym_follows", "user_boards", "gyms"
    RESTART IDENTITY CASCADE
  `);
  await db
    .insert(dbSchema.users)
    .values(Object.values(COMP_USERS).map((id) => ({ id, email: `${id}@test.com`, name: id })))
    .onConflictDoNothing();
  const gym = await insertGym(COMP_USERS.owner, 'Crux Comp Gym');
  await db.insert(dbSchema.gymMembers).values([
    { gymId: gym.id, userId: COMP_USERS.editor, role: 'editor' },
    { gymId: gym.id, userId: COMP_USERS.member, role: 'member' },
  ]);
  const board = await insertBoard(COMP_USERS.owner, gym.id, COMP_BOARD.sizeId);
  const otherGym = await insertGym(COMP_USERS.stranger, 'Other Gym');
  const otherGymBoard = await insertBoard(COMP_USERS.stranger, otherGym.id, COMP_BOARD.sizeId + 1);
  return { gym, board, otherGymBoard };
}

/** A catalogue climb on the comp board's layout and size, optionally a draft or graded at an angle. */
export async function insertClimb(options: {
  name: string;
  layoutId?: number;
  draftOwnerId?: string;
  grades?: Array<{ angle: number; difficulty: number }>;
}): Promise<string> {
  const uuid = uuidv4().replace(/-/g, '').toUpperCase();
  await db.insert(dbSchema.boardClimbs).values({
    uuid,
    boardType: COMP_BOARD.boardType,
    layoutId: options.layoutId ?? COMP_BOARD.layoutId,
    name: options.name,
    frames: `p1r12p2r13-${options.name}`,
    isListed: true,
    isDraft: Boolean(options.draftOwnerId),
    userId: options.draftOwnerId ?? null,
    compatibleSizeIds: [COMP_BOARD.sizeId],
  });
  for (const grade of options.grades ?? []) {
    await db.insert(dbSchema.boardClimbStats).values({
      boardType: COMP_BOARD.boardType,
      climbUuid: uuid,
      angle: grade.angle,
      displayDifficulty: grade.difficulty,
    });
  }
  return uuid;
}

/** The grade name the catalogue gives a difficulty, inserted when this database has none. */
export async function gradeNameFor(difficulty: number, fallbackName: string): Promise<string> {
  await db
    .insert(dbSchema.boardDifficultyGrades)
    .values({ boardType: COMP_BOARD.boardType, difficulty, boulderName: fallbackName, isListed: true })
    .onConflictDoNothing();
  const [grade] = await db
    .select({ boulderName: dbSchema.boardDifficultyGrades.boulderName })
    .from(dbSchema.boardDifficultyGrades)
    .where(
      sql`${dbSchema.boardDifficultyGrades.boardType} = ${COMP_BOARD.boardType} AND ${dbSchema.boardDifficultyGrades.difficulty} = ${difficulty}`,
    );
  return grade.boulderName ?? fallbackName;
}

/** A playlist owned by `ownerId` holding the climbs in order. Returns its uuid and id. */
export async function insertPlaylist(
  ownerId: string,
  climbUuids: string[],
  options: { isPublic?: boolean } = {},
): Promise<{ uuid: string; id: bigint }> {
  const [playlist] = await db
    .insert(dbSchema.playlists)
    .values({
      uuid: uuidv4(),
      boardType: COMP_BOARD.boardType,
      layoutId: COMP_BOARD.layoutId,
      name: 'Comp ladder',
      isPublic: options.isPublic ?? false,
    })
    .returning({ uuid: dbSchema.playlists.uuid, id: dbSchema.playlists.id });
  await db.insert(dbSchema.playlistOwnership).values({ playlistId: playlist.id, userId: ownerId, role: 'owner' });
  if (climbUuids.length > 0) {
    await db
      .insert(dbSchema.playlistClimbs)
      .values(
        climbUuids.map((climbUuid, index) => ({ playlistId: playlist.id, climbUuid, angle: null, position: index })),
      );
  }
  return playlist;
}

/** Create a comp as the gym owner, with one draft category at 40°. */
export async function createCompWithCategory(seed: CompSeed, overrides: { startsAt?: string } = {}) {
  const created = await compMutations.createComp(
    null,
    { input: { gymUuid: seed.gym.uuid, boardUuid: seed.board.uuid, name: 'Winter Ladder', ...overrides } },
    authCtx(COMP_USERS.owner),
  );
  const withCategory = await compMutations.addCompCategory(
    null,
    { input: { compUuid: created.uuid, name: 'Open', angle: 40 } },
    authCtx(COMP_USERS.owner),
  );
  return { comp: withCategory, category: withCategory.categories[0] };
}

export function categoryOf(comp: CompSetup, categoryUuid: string) {
  const category = comp.categories.find((candidate) => candidate.uuid === categoryUuid);
  if (!category) {
    throw new Error(`category ${categoryUuid} missing from the setup`);
  }
  return category;
}

/** Move a rung to a scoring state the way a later slice will (no setup API does this). */
export async function setRungState(rungUuid: string, state: dbSchema.CompRungRow['state']): Promise<void> {
  await db.update(dbSchema.compRungs).set({ state }).where(eq(dbSchema.compRungs.uuid, rungUuid));
}

export async function setCategoryStatus(
  categoryUuid: string,
  status: dbSchema.CompCategoryRow['status'],
): Promise<void> {
  await db.update(dbSchema.compCategories).set({ status }).where(eq(dbSchema.compCategories.uuid, categoryUuid));
}

export async function setCompStatus(compUuid: string, status: dbSchema.CompRow['status']): Promise<void> {
  await db.update(dbSchema.comps).set({ status }).where(eq(dbSchema.comps.uuid, compUuid));
}
