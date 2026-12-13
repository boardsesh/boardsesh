import { describe, it, expect, beforeEach, vi } from 'vite-plus/test';
import { createRequire } from 'node:module';
import { v4 as uuidv4 } from 'uuid';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type * as GraphQLModule from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { schema } from '../graphql/index';
import { socialGymQueries } from '../graphql/resolvers/social/gyms';
import { socialBoardQueries } from '../graphql/resolvers/social/boards';
import { socialGymKioskQueries } from '../graphql/resolvers/social/gym-kiosks';
import { SYSTEM_BOARD_OWNER_ID } from '../graphql/resolvers/board-presence/shared';

/**
 * Real-DB coverage for #3648: the gym/board ENTITY reads mask private entities
 * the same way the gym-kiosk epic's reads already did, so holding a uuid or slug
 * can't confirm a private gym/board exists or disclose its name.
 *
 * Gym reads require gym edit access. Private board reads require the current
 * viewer's resource access, even after sign-in. An unlisted home board's UUID
 * and its slug are its link; every listing (search, gym boards, kiosks) still
 * leaves it out. Unlisted boards come in both saved shapes: the legacy booleans,
 * and the current audience control's `is_public = false` plus a policy row.
 *
 * Masking is expressed as `null` rather than a thrown NOT_FOUND because these
 * SDL fields are nullable — `null` already means "no such entity", so it is the
 * genuinely indistinguishable answer. gymBoards throws only because its
 * `[UserBoard!]!` type leaves it no choice.
 *
 * Seeds via raw SQL and calls the resolvers directly against the per-worker test
 * DB, mirroring gym-branding-and-boards.test.ts.
 */

const OWNER = 'anonmask-owner';
const EDITOR = 'anonmask-editor';
const STRANGER = 'anonmask-stranger';
const ALL_USERS = [OWNER, EDITOR, STRANGER, SYSTEM_BOARD_OWNER_ID];
// Use the same CommonJS GraphQL instance as the executable backend schema.
const { graphql } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

// The fields requested by the public web's board-slug-utils.ts.
const WEB_BOARD_FIELDS = `
  uuid slug ownerId boardType layoutId sizeId setIds name description locationName
  isPublic isUnlisted gymIsListed isOwned angle isAngleAdjustable
`;

let connectionCounter = 0;
const authCtx = (userId: string): ConnectionContext =>
  ({ connectionId: `conn-${userId}-${connectionCounter++}`, isAuthenticated: true, userId }) as ConnectionContext;
const anonCtx = (): ConnectionContext =>
  ({ connectionId: `conn-anon-${connectionCounter++}`, isAuthenticated: false }) as ConnectionContext;

const insertUser = (id: string) =>
  db.execute(sql`
    INSERT INTO "users" (id, email, name, created_at, updated_at)
    VALUES (${id}, ${id + '@test.com'}, ${'User ' + id}, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);

const insertGym = async (opts: {
  ownerId: string;
  name: string;
  isPublic?: boolean;
  deleted?: boolean;
  mergedIntoGymId?: number | null;
}): Promise<{ id: number; uuid: string; slug: string }> => {
  const { ownerId, name, isPublic = true, deleted = false, mergedIntoGymId = null } = opts;
  const uuid = uuidv4();
  const result = await db.execute(sql`
    INSERT INTO gyms (uuid, name, slug, owner_id, is_public, merged_into_gym_id, deleted_at, created_at, updated_at)
    VALUES (
      ${uuid}, ${name}, ${uuid}, ${ownerId}, ${isPublic},
      ${mergedIntoGymId}, ${deleted ? sql`now()` : sql`NULL`}, now(), now()
    )
    RETURNING id
  `);
  return { id: Number(Array.from(result as Iterable<{ id: number }>)[0].id), uuid, slug: uuid };
};

// Distinct size_id per board so the (owner, type, layout, size, set_ids) unique
// partial index never trips across the several boards one owner has here.
let boardConfigCounter = 0;
const insertBoard = async (opts: {
  gymId: number | null;
  ownerId: string;
  name: string;
  isPublic: boolean;
  isUnlisted?: boolean;
}): Promise<{ id: number; uuid: string; slug: string }> => {
  const { gymId, ownerId, name, isPublic, isUnlisted = false } = opts;
  const uuid = uuidv4();
  const sizeId = 10 + boardConfigCounter++;
  const result = await db.execute(sql`
    INSERT INTO user_boards
      (uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name, gym_id, is_public, is_unlisted, created_at, updated_at)
    VALUES (${uuid}, ${uuid}, ${ownerId}, 'kilter', 1, ${sizeId}, '1,2', ${name}, ${gymId}, ${isPublic}, ${isUnlisted}, now(), now())
    RETURNING id
  `);
  return { id: Number(Array.from(result as Iterable<{ id: number }>)[0].id), uuid, slug: uuid };
};

const insertGymMember = (gymId: number, userId: string, role: string) =>
  db.execute(sql`
    INSERT INTO gym_members (gym_id, user_id, role, created_at)
    VALUES (${gymId}, ${userId}, ${role}, now())
  `);

const insertKiosk = async (gymId: number, slug: string): Promise<{ uuid: string }> => {
  const uuid = uuidv4();
  await db.execute(sql`
    INSERT INTO gym_kiosks (uuid, gym_id, slug, name, layout, created_at, updated_at)
    VALUES (${uuid}, ${gymId}, ${slug}, ${'Front Desk'}, ${'{"version":1,"boards":[],"leaderboard":null}'}::jsonb, now(), now())
  `);
  return { uuid };
};

let publicGym: { id: number; uuid: string; slug: string };
let privateGym: { id: number; uuid: string; slug: string };
let publicBoard: { id: number; uuid: string; slug: string };
let privateBoard: { id: number; uuid: string; slug: string };
let unlistedBoard: { id: number; uuid: string; slug: string };
let currentUnlistedBoard: { id: number; uuid: string; slug: string };
let systemPrivateBoard: { id: number; uuid: string; slug: string };

/** The audience control's write: a policy row, with the legacy booleans projected from it. */
const chooseUnlisted = async (board: { uuid: string }, ownerId: string) => {
  await db.execute(sql`
    INSERT INTO resource_privacy (kind, resource_id, owner_id, audience, location_audience)
    VALUES ('board', ${board.uuid}, ${ownerId}, 'unlisted', 'public')
  `);
  await db.execute(sql`UPDATE user_boards SET is_public = false, is_unlisted = true WHERE uuid = ${board.uuid}`);
};

const UNLISTED_SHAPES = [
  ['legacy booleans', () => unlistedBoard],
  ['current audience control', () => currentUnlistedBoard],
] as const;

beforeEach(async () => {
  await db.execute(sql`
    TRUNCATE TABLE
      "community_roles", "gym_kiosks", "gym_members", "gym_follows", "gym_claims",
      "board_follows", "boardsesh_ticks", "user_boards", "gyms"
    RESTART IDENTITY CASCADE
  `);

  await Promise.all(ALL_USERS.map(insertUser));

  publicGym = await insertGym({ ownerId: OWNER, name: 'Public Gym' });
  privateGym = await insertGym({ ownerId: OWNER, name: 'Private Gym', isPublic: false });
  // EDITOR holds gym-edit access on the PRIVATE gym — the "can edit, isn't the
  // owner" row of the matrix.
  await insertGymMember(privateGym.id, EDITOR, 'editor');

  publicBoard = await insertBoard({ gymId: publicGym.id, ownerId: OWNER, name: 'Public Wall', isPublic: true });
  privateBoard = await insertBoard({ gymId: publicGym.id, ownerId: OWNER, name: 'Private Wall', isPublic: false });
  unlistedBoard = await insertBoard({
    gymId: publicGym.id,
    ownerId: OWNER,
    name: 'Unlisted Wall',
    isPublic: true,
    isUnlisted: true,
  });
  currentUnlistedBoard = await insertBoard({
    gymId: publicGym.id,
    ownerId: OWNER,
    name: 'Current Unlisted Wall',
    isPublic: false,
  });
  await chooseUnlisted(currentUnlistedBoard, OWNER);
  // A non-public board owned by the system user: the shared per-config feeds
  // anonymous viewers are first-class for. isRowAnonReadable keeps it readable.
  systemPrivateBoard = await insertBoard({
    gymId: null,
    ownerId: SYSTEM_BOARD_OWNER_ID,
    name: 'Shared MoonBoard Config',
    isPublic: false,
  });
});

// ============================================================================
// gym(gymUuid) / gymBySlug — masked for anyone without gym edit access
// ============================================================================

describe('gym / gymBySlug anonymous + non-editor masking', () => {
  it('returns a PUBLIC gym to an anonymous caller, by uuid and by slug', async () => {
    const byUuid = await socialGymQueries.gym(null, { gymUuid: publicGym.uuid }, anonCtx());
    const bySlug = await socialGymQueries.gymBySlug(null, { slug: publicGym.slug }, anonCtx());

    expect(byUuid?.name).toBe('Public Gym');
    expect(bySlug?.name).toBe('Public Gym');
  });

  it('masks a PRIVATE gym from an anonymous caller, by uuid and by slug', async () => {
    expect(await socialGymQueries.gym(null, { gymUuid: privateGym.uuid }, anonCtx())).toBeNull();
    expect(await socialGymQueries.gymBySlug(null, { slug: privateGym.slug }, anonCtx())).toBeNull();
  });

  it('masks a PRIVATE gym from an authenticated caller with no edit access', async () => {
    expect(await socialGymQueries.gym(null, { gymUuid: privateGym.uuid }, authCtx(STRANGER))).toBeNull();
    expect(await socialGymQueries.gymBySlug(null, { slug: privateGym.slug }, authCtx(STRANGER))).toBeNull();
  });

  it('returns a PRIVATE gym to its owner', async () => {
    const byUuid = await socialGymQueries.gym(null, { gymUuid: privateGym.uuid }, authCtx(OWNER));
    const bySlug = await socialGymQueries.gymBySlug(null, { slug: privateGym.slug }, authCtx(OWNER));

    expect(byUuid?.name).toBe('Private Gym');
    expect(byUuid?.canEdit).toBe(true);
    expect(bySlug?.name).toBe('Private Gym');
  });

  it('returns a PRIVATE gym to a gym editor who is not the owner', async () => {
    const byUuid = await socialGymQueries.gym(null, { gymUuid: privateGym.uuid }, authCtx(EDITOR));
    const bySlug = await socialGymQueries.gymBySlug(null, { slug: privateGym.slug }, authCtx(EDITOR));

    expect(byUuid?.name).toBe('Private Gym');
    expect(byUuid?.canEdit).toBe(true);
    expect(bySlug?.name).toBe('Private Gym');
  });

  it('masks a private gym identically to a gym that does not exist', async () => {
    const missing = await socialGymQueries.gym(null, { gymUuid: uuidv4() }, anonCtx());
    const priv = await socialGymQueries.gym(null, { gymUuid: privateGym.uuid }, anonCtx());

    expect(priv).toEqual(missing);
    expect(priv).toBeNull();
  });

  it('still masks a private gym reached through a merged twin uuid/slug', async () => {
    // A deduped twin resolves to the canonical survivor; when the SURVIVOR is
    // private, the masking must apply after the merge hop, not before it.
    const twin = await insertGym({
      ownerId: OWNER,
      name: 'Merged Twin',
      deleted: true,
      mergedIntoGymId: privateGym.id,
    });

    expect(await socialGymQueries.gym(null, { gymUuid: twin.uuid }, anonCtx())).toBeNull();
    expect(await socialGymQueries.gymBySlug(null, { slug: twin.slug }, anonCtx())).toBeNull();

    const forOwner = await socialGymQueries.gymBySlug(null, { slug: twin.slug }, authCtx(OWNER));
    expect(forOwner?.uuid).toBe(privateGym.uuid);
  });
});

// ============================================================================
// board(boardUuid) — masked for ANONYMOUS callers only
// ============================================================================

describe('board(boardUuid) anonymous masking', () => {
  it('returns a PUBLIC board to an anonymous caller', async () => {
    const board = await socialBoardQueries.board(null, { boardUuid: publicBoard.uuid }, anonCtx());
    expect(board?.name).toBe('Public Wall');
  });

  it('masks a PRIVATE board from an anonymous caller', async () => {
    expect(await socialBoardQueries.board(null, { boardUuid: privateBoard.uuid }, anonCtx())).toBeNull();
  });

  it('masks a private board identically to a board that does not exist', async () => {
    const missing = await socialBoardQueries.board(null, { boardUuid: uuidv4() }, anonCtx());
    const priv = await socialBoardQueries.board(null, { boardUuid: privateBoard.uuid }, anonCtx());

    expect(priv).toEqual(missing);
    expect(priv).toBeNull();
  });

  it('returns a PRIVATE board to its owner', async () => {
    const board = await socialBoardQueries.board(null, { boardUuid: privateBoard.uuid }, authCtx(OWNER));
    expect(board?.name).toBe('Private Wall');
    expect(board?.canEdit).toBe(true);
    expect(board?.boardId).toBe(privateBoard.id);
  });

  it('masks a PRIVATE board from an authenticated non-owner', async () => {
    const board = await socialBoardQueries.board(null, { boardUuid: privateBoard.uuid }, authCtx(STRANGER));
    expect(board).toBeNull();
  });

  it.each(UNLISTED_SHAPES)(
    'keeps an UNLISTED board (%s) readable by uuid, signed out or not, with its presence channel',
    async (_shape, getBoard) => {
      // Unlisted means "link-only, never enumerated" — direct uuid reads still
      // resolve it. Only enumerating reads (searchBoards, gymBoards) filter it.
      const unlisted = getBoard();
      for (const ctx of [anonCtx(), authCtx(STRANGER)]) {
        const board = await socialBoardQueries.board(null, { boardUuid: unlisted.uuid }, ctx);
        expect(board?.uuid).toBe(unlisted.uuid);
        expect(board?.boardId).toBe(unlisted.id);
      }
    },
  );

  it('keeps a non-public SYSTEM-owned board readable anonymously', async () => {
    const board = await socialBoardQueries.board(null, { boardUuid: systemPrivateBoard.uuid }, anonCtx());
    expect(board?.name).toBe('Shared MoonBoard Config');
  });
});

// ============================================================================
// boardBySlug — an unlisted home board's slug is its link
// ============================================================================

describe('boardBySlug anonymous masking', () => {
  it('serves the web route selection without reading ascent counts or owner profile details', async () => {
    await db.execute(sql`
      INSERT INTO resource_privacy (kind, resource_id, owner_id, audience, location_audience)
      VALUES ('board', ${publicBoard.uuid}, ${OWNER}, 'public', 'only_me')
    `);
    await db.execute(sql`UPDATE user_boards SET location_name = 'Private address' WHERE uuid = ${publicBoard.uuid}`);
    await db.execute(sql`INSERT INTO user_profiles (user_id, is_private) VALUES (${OWNER}, true)`);
    const select = vi.spyOn(db, 'select');
    try {
      const result = await graphql({
        schema,
        source: `
          query BoardBySlug($slug: String!, $privateSlug: String!, $missingSlug: String!) {
            boardBySlug(slug: $slug) { ${WEB_BOARD_FIELDS} }
            hidden: boardBySlug(slug: $privateSlug) { uuid }
            missing: boardBySlug(slug: $missingSlug) { uuid }
          }
        `,
        contextValue: anonCtx(),
        variableValues: { slug: publicBoard.slug, privateSlug: privateBoard.slug, missingSlug: uuidv4() },
      });
      expect(result.errors).toBeUndefined();
      expect(result.data).toMatchObject({
        boardBySlug: {
          uuid: publicBoard.uuid,
          name: 'Public Wall',
          ownerId: null,
          locationName: 'Public Gym',
          gymIsListed: true,
        },
        hidden: null,
        missing: null,
      });
      const projections = select.mock.calls.flatMap(([projection]) => (projection ? Object.keys(projection) : []));
      expect(projections).not.toContain('totalAscents');
      expect(projections).not.toContain('avatarUrl');
    } finally {
      select.mockRestore();
      await db.execute(sql`DELETE FROM user_profiles WHERE user_id = ${OWNER}`);
    }
  });

  it('keeps the full projection for an extra field requested through an aliased fragment', async () => {
    const select = vi.spyOn(db, 'select');
    try {
      const result = await graphql({
        schema,
        source: `
          query BoardBySlug($slug: String!) {
            boardBySlug(slug: $slug) { ${WEB_BOARD_FIELDS} ...BoardStats }
          }
          fragment BoardStats on UserBoard { ascents: totalAscents }
        `,
        contextValue: anonCtx(),
        variableValues: { slug: publicBoard.slug },
      });
      expect(result.errors).toBeUndefined();
      expect(result.data).toMatchObject({ boardBySlug: { uuid: publicBoard.uuid, ascents: 0 } });
      const projections = select.mock.calls.flatMap(([projection]) => (projection ? Object.keys(projection) : []));
      expect(projections).toContain('totalAscents');
    } finally {
      select.mockRestore();
    }
  });

  it('masks a PRIVATE board identically to a board that does not exist', async () => {
    const missing = await socialBoardQueries.boardBySlug(null, { slug: uuidv4() }, anonCtx());
    const privateResult = await socialBoardQueries.boardBySlug(null, { slug: privateBoard.slug }, anonCtx());

    expect(privateResult).toEqual(missing);
    expect(privateResult).toBeNull();
  });

  it.each([
    ['PUBLIC', () => publicBoard, 'Public Wall'],
    ['non-public SYSTEM-owned', () => systemPrivateBoard, 'Shared MoonBoard Config'],
  ] as const)('keeps a %s board readable anonymously', async (_label, getBoard, expectedName) => {
    const board = getBoard();
    const result = await socialBoardQueries.boardBySlug(null, { slug: board.slug }, anonCtx());
    expect(result?.name).toBe(expectedName);
  });

  it('returns a PRIVATE board to its owner', async () => {
    const board = await socialBoardQueries.boardBySlug(null, { slug: privateBoard.slug }, authCtx(OWNER));
    expect(board?.name).toBe('Private Wall');
    expect(board?.canEdit).toBe(true);
  });

  it('masks a PRIVATE board from an authenticated non-owner', async () => {
    const board = await socialBoardQueries.boardBySlug(null, { slug: privateBoard.slug }, authCtx(STRANGER));
    expect(board).toBeNull();
  });

  it.each(UNLISTED_SHAPES)(
    'treats an unlisted home board slug (%s) as its link, for anonymous and signed-in viewers',
    async (_shape, getBoard) => {
      const unlisted = getBoard();
      for (const ctx of [anonCtx(), authCtx(STRANGER)]) {
        const board = await socialBoardQueries.boardBySlug(null, { slug: unlisted.slug }, ctx);
        expect(board?.uuid).toBe(unlisted.uuid);
        expect(board?.boardId).toBe(unlisted.id);
      }
    },
  );

  it('keeps unlisted boards out of text search even for someone who holds the link', async () => {
    for (const ctx of [anonCtx(), authCtx(STRANGER)]) {
      const result = (await socialBoardQueries.searchBoards(
        {},
        { input: { query: 'Unlisted Wall', limit: 20, offset: 0 } },
        ctx,
      )) as { boards: Array<{ uuid: string }> };
      const found = result.boards.map((board) => board.uuid);
      expect(found).not.toContain(unlistedBoard.uuid);
      expect(found).not.toContain(currentUnlistedBoard.uuid);
    }
  });

  // The backend test database has no PostGIS (no `user_boards.location`, no
  // `geography` type), so the proximity branch cannot run here. Its WHERE is
  // captured and rendered instead: it must carry the same two listing
  // predicates the text search above proves on real rows, which exclude both
  // saved shapes of an Unlisted board (`is_unlisted = true`, and the current
  // control's `is_public = false`).
  it('keeps unlisted boards out of nearby search: the proximity WHERE lists only public, not-unlisted boards', async () => {
    const captured: SQL[] = [];
    const chain = {
      from: () => chain,
      where: (condition: SQL) => {
        captured.push(condition);
        return chain;
      },
      orderBy: () => chain,
      limit: () => chain,
      offset: () => chain,
      // Thenable like Drizzle's builder; no rows, so nothing is enriched.
      // oxlint-disable-next-line unicorn/no-thenable
      then: (resolve: (rows: unknown[]) => unknown) => resolve([]),
    };
    const select = vi.spyOn(db, 'select').mockImplementation((() => chain) as unknown as typeof db.select);
    try {
      for (const ctx of [anonCtx(), authCtx(STRANGER)]) {
        captured.length = 0;
        await socialBoardQueries.searchBoards(
          {},
          { input: { latitude: 47.37, longitude: 8.54, radiusKm: 5, limit: 20, offset: 0 } },
          ctx,
        );
        expect(captured).toHaveLength(2);
        for (const where of captured) {
          const { sql: text, params } = new PgDialect().sqlToQuery(where);
          expect(text).toContain('ST_DWithin');
          const paramFor = (column: string) => {
            const match = new RegExp(`"user_boards"\\."${column}" = \\$(\\d+)`).exec(text);
            return match ? params[Number(match[1]) - 1] : undefined;
          };
          expect(paramFor('is_public')).toBe(true);
          expect(paramFor('is_unlisted')).toBe(false);
        }
      }
    } finally {
      select.mockRestore();
    }
  });
});

// ============================================================================
// Regression pins: the epic's reads keep their existing masking
// ============================================================================

describe('gymBoards / gymKiosk keep their existing masking', () => {
  it('gymBoards throws NOT_FOUND for a private gym seen anonymously', async () => {
    await expect(socialBoardQueries.gymBoards(null, { gymUuid: privateGym.uuid }, anonCtx())).rejects.toMatchObject({
      message: 'Gym not found',
      extensions: { code: 'NOT_FOUND' },
    });
  });

  it('gymBoards lists a public gym without its unlisted boards, signed out or not', async () => {
    for (const ctx of [anonCtx(), authCtx(STRANGER)]) {
      const boards = await socialBoardQueries.gymBoards(null, { gymUuid: publicGym.uuid }, ctx);
      const listed = boards.map((board) => board.uuid);
      expect(listed).toContain(publicBoard.uuid);
      expect(listed).not.toContain(unlistedBoard.uuid);
      expect(listed).not.toContain(currentUnlistedBoard.uuid);
    }
  });

  it('gymKiosk keeps unlisted slot boards off a public kiosk, while their owner still sees them', async () => {
    await db.execute(sql`
      INSERT INTO gym_kiosks (uuid, gym_id, slug, name, layout, created_at, updated_at)
      VALUES (${uuidv4()}, ${publicGym.id}, 'lobby', 'Lobby', ${JSON.stringify({
        version: 1,
        boards: [publicBoard, unlistedBoard, currentUnlistedBoard].map((board) => ({ boardUuid: board.uuid })),
        leaderboard: null,
      })}::jsonb, now(), now())
    `);
    for (const ctx of [anonCtx(), authCtx(STRANGER)]) {
      const kiosk = await socialGymKioskQueries.gymKiosk(null, { gymSlug: publicGym.slug, kioskSlug: 'lobby' }, ctx);
      expect(kiosk?.boards.map((board) => board.boardUuid)).toEqual([publicBoard.uuid]);
      expect(JSON.stringify(kiosk?.boards)).not.toContain('Unlisted Wall');
    }
    // OWNER owns the gym too, so use an outside owner for the "holds it" case.
    await db.execute(sql`UPDATE user_boards SET owner_id = ${STRANGER} WHERE uuid = ${currentUnlistedBoard.uuid}`);
    await db.execute(
      sql`UPDATE resource_privacy SET owner_id = ${STRANGER} WHERE resource_id = ${currentUnlistedBoard.uuid}`,
    );
    const forItsOwner = await socialGymKioskQueries.gymKiosk(
      null,
      { gymSlug: publicGym.slug, kioskSlug: 'lobby' },
      authCtx(STRANGER),
    );
    expect(forItsOwner?.boards.map((board) => board.boardUuid)).toEqual([publicBoard.uuid, currentUnlistedBoard.uuid]);
  });

  it('gymBoards returns the linked boards to a gym editor', async () => {
    const boards = await socialBoardQueries.gymBoards(null, { gymUuid: privateGym.uuid }, authCtx(EDITOR));
    expect(boards).toEqual([]);
  });

  it('gymKiosk returns null for a private gym seen anonymously', async () => {
    await insertKiosk(privateGym.id, 'front-desk');
    expect(await socialGymKioskQueries.gymKiosk(null, { gymSlug: privateGym.slug }, anonCtx())).toBeNull();
  });

  it('gymKiosk returns the kiosk to a gym editor', async () => {
    await insertKiosk(privateGym.id, 'front-desk');
    const kiosk = await socialGymKioskQueries.gymKiosk(null, { gymSlug: privateGym.slug }, authCtx(EDITOR));
    expect(kiosk?.name).toBe('Front Desk');
  });
});
