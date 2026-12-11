import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import * as tables from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db, runWithDatabaseTransaction } from '../../../db/client';
import { logger } from '../../../utils/logger';
import { findGymMcpTool } from '../registry';

const quantumSetup = { boardType: 'quantum', layoutId: 9101, sizeId: 9201, setIds: '1', angle: 40 };

type SavedBoard = {
  uuid: string;
  slug: string;
  name: string;
  gymUuid: string;
};

let ownerId: string;
let adminId: string;
let editorId: string;
let outsiderId: string;
let gym: typeof tables.gyms.$inferSelect;

function actorContext(userId: string): ConnectionContext {
  return { connectionId: randomUUID(), transport: 'http', userId, isAuthenticated: true };
}

async function runTool(name: string, arguments_: Record<string, unknown>, userId = ownerId) {
  const tool = findGymMcpTool(name)!;
  return runWithDatabaseTransaction(() => tool.run(arguments_, actorContext(userId)));
}

async function createBoard(overrides: Record<string, unknown> = {}, userId = ownerId): Promise<SavedBoard> {
  const created = await runTool(
    'create_gym_board',
    { ...quantumSetup, gymUuid: gym.uuid, name: 'Quantum QA XL', idempotencyKey: randomUUID(), ...overrides },
    userId,
  );
  const board = created.createBoard;
  if (board === null || typeof board !== 'object' || !('uuid' in board) || typeof board.uuid !== 'string') {
    throw new Error('The MCP create response did not contain a saved board.');
  }
  return board as SavedBoard;
}

beforeEach(async () => {
  const suffix = randomUUID();
  ownerId = `mcp-board-owner-${suffix}`;
  adminId = `mcp-board-admin-${suffix}`;
  editorId = `mcp-board-editor-${suffix}`;
  outsiderId = `mcp-board-outsider-${suffix}`;
  await db
    .insert(tables.users)
    .values([ownerId, adminId, editorId, outsiderId].map((id) => ({ id, email: `${id}@example.test`, name: id })));
  [gym] = await db
    .insert(tables.gyms)
    .values({
      uuid: randomUUID(),
      slug: `mcp-board-gym-${suffix}`,
      name: 'Board management QA gym',
      ownerId,
      isPublic: true,
      isListed: false,
    })
    .returning();
  await db.insert(tables.gymMembers).values([
    { gymId: gym.id, userId: adminId, role: 'admin' },
    { gymId: gym.id, userId: editorId, role: 'editor' },
  ]);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.delete(tables.userBoards).where(inArray(tables.userBoards.ownerId, [ownerId, adminId]));
  await db.delete(tables.gyms).where(eq(tables.gyms.ownerId, ownerId));
  await db.delete(tables.users).where(inArray(tables.users.id, [ownerId, adminId, editorId, outsiderId]));
});

describe('gym MCP board writes through the normal resolvers', () => {
  it('creates Quantum XL at the canonical gym and returns a shareable slug without pairing credentials', async () => {
    const aliasUuid = randomUUID();
    await db.insert(tables.gyms).values({
      uuid: aliasUuid,
      slug: `mcp-board-alias-${aliasUuid}`,
      name: 'Old QA gym listing',
      ownerId,
      deletedAt: new Date(),
      mergedIntoGymId: gym.id,
    });

    const saved = await createBoard({ gymUuid: aliasUuid, serialNumber: 'QA-QUANTUM-XL' });

    expect(saved).toMatchObject({ ...quantumSetup, name: 'Quantum QA XL', gymUuid: gym.uuid, ownerId });
    expect(saved.slug).toBeTruthy();
    expect(saved).not.toHaveProperty('serialNumber');
    expect(saved).not.toHaveProperty('boardId');
    const [stored] = await db.select().from(tables.userBoards).where(eq(tables.userBoards.uuid, saved.uuid));
    expect(stored).toMatchObject({ ...quantumSetup, gymId: gym.id, ownerId, serialNumber: 'QA-QUANTUM-XL' });
    const [unchangedGym] = await db.select().from(tables.gyms).where(eq(tables.gyms.id, gym.id));
    expect(unchangedGym.isListed).toBe(false);
  });

  it('allows a gym admin to create a board owned by their own account', async () => {
    const saved = await createBoard({}, adminId);
    const [stored] = await db.select().from(tables.userBoards).where(eq(tables.userBoards.uuid, saved.uuid));
    expect(stored).toMatchObject({ ownerId: adminId, gymId: gym.id });
  });

  it.each(['owner', 'admin'])(
    'allows the gym %s to modify an existing board through the shared writer',
    async (role) => {
      const saved = await createBoard();
      const slug = `updated-quantum-${randomUUID()}`;
      const updated = await runTool(
        'update_gym_board',
        {
          gymUuid: gym.uuid,
          boardUuid: saved.uuid,
          idempotencyKey: randomUUID(),
          changes: { name: 'Quantum QA L', slug, description: 'Updated QA setup', sizeId: 9202, angle: 35 },
        },
        role === 'owner' ? ownerId : adminId,
      );

      expect(updated.updateBoard).toMatchObject({
        uuid: saved.uuid,
        name: 'Quantum QA L',
        slug,
        description: 'Updated QA setup',
        boardType: 'quantum',
        layoutId: 9101,
        sizeId: 9202,
        setIds: '1',
        angle: 35,
        ownerId,
        gymUuid: gym.uuid,
      });
      const [stored] = await db.select().from(tables.userBoards).where(eq(tables.userBoards.uuid, saved.uuid));
      expect(stored).toMatchObject({ name: 'Quantum QA L', slug, sizeId: 9202, angle: 35, ownerId, gymId: gym.id });
    },
  );

  it.each(['editor', 'outsider'])('keeps existing create and edit restrictions for a gym %s', async (role) => {
    const actorId = role === 'editor' ? editorId : outsiderId;
    await expect(createBoard({ name: 'Unauthorized Quantum board' }, actorId)).rejects.toThrow('Not authorized');
    const saved = await createBoard();
    await expect(
      runTool(
        'update_gym_board',
        {
          gymUuid: gym.uuid,
          boardUuid: saved.uuid,
          idempotencyKey: randomUUID(),
          changes: { name: 'Unauthorized rename' },
        },
        actorId,
      ),
    ).rejects.toThrow('Not authorized');
    const stored = await db.select().from(tables.userBoards).where(eq(tables.userBoards.gymId, gym.id));
    expect(stored).toHaveLength(1);
    expect(stored[0]!.name).toBe('Quantum QA XL');
  });

  it('refuses invalid Quantum configurations on both creation and editing', async () => {
    await expect(createBoard({ sizeId: 9204 })).rejects.toMatchObject({
      extensions: { code: 'UNKNOWN_BOARD_CONFIG', field: 'sizeId' },
    });
    const saved = await createBoard();
    await expect(
      runTool('update_gym_board', {
        gymUuid: gym.uuid,
        boardUuid: saved.uuid,
        idempotencyKey: randomUUID(),
        changes: { setIds: '2' },
      }),
    ).rejects.toMatchObject({ extensions: { code: 'UNKNOWN_BOARD_CONFIG', field: 'setIds' } });
    const [stored] = await db.select().from(tables.userBoards).where(eq(tables.userBoards.uuid, saved.uuid));
    expect(stored).toMatchObject(quantumSetup);
  });

  it('retains the normal duplicate-board guard without inserting a second record', async () => {
    const saved = await createBoard();
    await expect(createBoard({ name: 'An accidental second copy' })).rejects.toMatchObject({
      extensions: { code: 'BOARD_DUPLICATE_CONFIG', existingBoardUuid: saved.uuid },
    });
    const stored = await db.select().from(tables.userBoards).where(eq(tables.userBoards.gymId, gym.id));
    expect(stored).toHaveLength(1);
  });

  it('checks other owners’ existing walls by default and honors an explicit separate-wall acknowledgement', async () => {
    const saved = await createBoard();
    await expect(createBoard({ name: 'The same XL from another account' }, adminId)).rejects.toMatchObject({
      extensions: { code: 'BOARD_EXISTING_WALLS', candidates: [{ boardUuid: saved.uuid, matchKind: 'EXACT' }] },
    });
    const beforeConfirmation = await db.select().from(tables.userBoards).where(eq(tables.userBoards.gymId, gym.id));
    expect(beforeConfirmation).toHaveLength(1);

    const separate = await createBoard(
      {
        name: 'A confirmed second physical XL',
        existingWallCheck: 'CONFIRMED_SEPARATE',
        acknowledgedWallUuids: [saved.uuid],
        confirm: true,
      },
      adminId,
    );
    expect(separate.uuid).not.toBe(saved.uuid);
    const stored = await db.select().from(tables.userBoards).where(eq(tables.userBoards.gymId, gym.id));
    expect(stored).toHaveLength(2);
  });

  it('rejects an edit that supplies another gym instead of the board’s current gym', async () => {
    const saved = await createBoard();
    const [otherGym] = await db
      .insert(tables.gyms)
      .values({ uuid: randomUUID(), slug: `other-qa-${randomUUID()}`, name: 'Another gym', ownerId })
      .returning();
    await expect(
      runTool('update_gym_board', {
        gymUuid: otherGym.uuid,
        boardUuid: saved.uuid,
        idempotencyKey: randomUUID(),
        changes: { name: 'Wrong gym rename' },
      }),
    ).rejects.toMatchObject({ extensions: { code: 'NOT_FOUND' } });
    const [stored] = await db.select().from(tables.userBoards).where(eq(tables.userBoards.uuid, saved.uuid));
    expect(stored).toMatchObject({ name: 'Quantum QA XL', gymId: gym.id });
  });

  it('commits delegated coordinate creation and editing when PostGIS is unavailable', async () => {
    const geographyColumns = await db.execute<{ column_name: string }>(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'user_boards'
        AND column_name IN ('latitude', 'longitude', 'location')
      ORDER BY column_name
    `);
    expect(Array.from(geographyColumns).map(({ column_name }) => column_name)).toEqual(['latitude', 'longitude']);
    const warnings = vi.spyOn(logger, 'warn');

    const saved = await createBoard({ latitude: 47, longitude: 8 });
    await runTool('update_gym_board', {
      gymUuid: gym.uuid,
      boardUuid: saved.uuid,
      idempotencyKey: randomUUID(),
      changes: { latitude: 47.1, longitude: 8.2 },
    });

    const [stored] = await db.select().from(tables.userBoards).where(eq(tables.userBoards.uuid, saved.uuid));
    expect(stored).toMatchObject({ latitude: 47.1, longitude: 8.2, gymId: gym.id });
    expect(warnings).toHaveBeenCalledWith(
      'Failed to sync location geography; leaving the column as-is',
      expect.objectContaining({ table: 'user_boards', operation: 'createBoard' }),
    );
    expect(warnings).toHaveBeenCalledWith(
      'Failed to sync location geography; leaving the column as-is',
      expect.objectContaining({ table: 'user_boards', operation: 'updateBoard' }),
    );
  });
});
