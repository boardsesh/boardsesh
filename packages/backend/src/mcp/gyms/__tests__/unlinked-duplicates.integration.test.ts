import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import * as tables from '@boardsesh/db/schema';
import { lockBoardSerialWrite } from '@boardsesh/db/queries';
import { db, runWithDatabaseTransaction } from '../../../db/client';
import { boardRepairStateHash } from '../../../services/board-repair-state';
import { authorizeAdminMergeReplay, inspectGymDuplicates } from '../admin-domain';
import { gymMcpAdminTools } from '../admin-tools';

const setup = { boardType: 'kilter', layoutId: 8, sizeId: 23, setIds: '26,27,28,29' };
const userIds: string[] = [];
let adminId: string;
let ownerId: string;
let serialNumber: string;
let gym: typeof tables.gyms.$inferSelect;
let wall: typeof tables.userBoards.$inferSelect;
let copies: (typeof tables.userBoards.$inferSelect)[];
const context = () => ({ connectionId: randomUUID(), userId: adminId, isAuthenticated: true });

beforeEach(async () => {
  userIds.push(...Array.from({ length: 8 }, () => randomUUID()));
  [adminId, ownerId] = [userIds[0]!, userIds[1]!];
  serialNumber = randomUUID();
  await db.insert(tables.users).values(userIds.map((id) => ({ id, name: 'Climber', email: id + '@example.test' })));
  await db.insert(tables.communityRoles).values({ userId: adminId, role: 'admin', boardType: null });
  [gym] = await db
    .insert(tables.gyms)
    .values({ uuid: randomUUID(), slug: randomUUID(), ownerId, name: 'Test gym' })
    .returning();
  [wall] = await db
    .insert(tables.userBoards)
    .values({
      ...setup,
      uuid: randomUUID(),
      slug: randomUUID(),
      ownerId,
      gymId: gym.id,
      name: 'Kilter',
      hideLocation: true,
    })
    .returning();
  copies = await db
    .insert(tables.userBoards)
    .values(
      userIds.slice(2).map((creator) => ({
        ...setup,
        uuid: randomUUID(),
        slug: randomUUID(),
        ownerId: creator,
        name: 'Personal label',
        serialNumber,
        setIds: '29,28,27,26',
        hideLocation: true,
        isOwned: false,
      })),
    )
    .returning();
});

afterEach(async () => {
  await db.delete(tables.users).where(inArray(tables.users.id, userIds.splice(0)));
});

async function observe(userId: string, controller = serialNumber) {
  await db.insert(tables.userBoardSerials).values({
    userId,
    serialNumber: controller,
    boardUuid: wall.uuid,
    boardName: setup.boardType,
    layoutId: setup.layoutId,
    sizeId: setup.sizeId,
    setIds: setup.setIds,
  });
}

async function inspect() {
  return (await inspectGymDuplicates([gym.uuid], context())).gyms[0]!;
}

async function mergeInput() {
  const result = await inspect();
  const selected = [...result.boards, ...result.unlinkedBoardCandidates];
  return {
    gymUuid: gym.uuid,
    canonicalBoardUuid: wall.uuid,
    duplicateBoardUuids: result.unlinkedBoardCandidates.map((entry) => entry.boardUuid),
    expectedStates: selected.map(({ boardUuid, stateHash }) => ({ boardUuid, stateHash })),
    confirm: true,
    samePhysicalWall: true,
    allowOwnershipChange: true,
    idempotencyKey: randomUUID(),
    reason: 'Operator confirmed the controller and exact setup on site.',
  };
}

function merge(input: Awaited<ReturnType<typeof mergeInput>>) {
  return runWithDatabaseTransaction(() =>
    gymMcpAdminTools.find((tool) => tool.name === 'merge_duplicate_gym_boards')!.run(input, context()),
  );
}

describe('unlinked public controller copies', () => {
  it('moves six explicit copies and the controller onto a paired gym wall without renaming it', async () => {
    await observe(ownerId);
    await observe(adminId);
    await db.insert(tables.userBoardSerials).values(
      copies.map((copy) => ({
        userId: copy.ownerId,
        serialNumber,
        boardUuid: copy.uuid,
        boardName: setup.boardType,
        layoutId: setup.layoutId,
        sizeId: setup.sizeId,
        setIds: setup.setIds,
      })),
    );
    await db.insert(tables.boardseshTicks).values(
      copies.map((copy) => ({
        uuid: randomUUID(),
        userId: copy.ownerId,
        boardType: setup.boardType,
        climbUuid: randomUUID(),
        angle: 40,
        status: 'send' as const,
        climbedAt: new Date().toISOString(),
        boardId: copy.id,
      })),
    );
    // Same serial, another physical setup. The seventh record must stay active.
    const [other] = await db
      .insert(tables.userBoards)
      .values({
        ...setup,
        sizeId: 18,
        ownerId: adminId,
        name: 'Another wall',
        serialNumber,
        uuid: randomUUID(),
        slug: randomUUID(),
      })
      .returning();
    const result = await inspect();
    expect(result.boards).toHaveLength(1);
    expect(result.unlinkedBoardCandidates).toHaveLength(6);
    expect(result.unlinkedBoardCandidates[0]).toMatchObject({
      ownerId: copies[0]!.ownerId,
      ownerDisplayName: 'Climber',
      canonicalBoardUuid: wall.uuid,
      ticks: 1,
    });
    expect(JSON.stringify(result)).not.toContain(serialNumber);
    const input = await mergeInput();
    await expect(merge({ ...input, allowOwnershipChange: false })).rejects.toThrow('ownership');
    const receipt = await merge(input);
    expect(receipt).toMatchObject({
      canonicalBoardUuid: wall.uuid,
      canonicalOwnerId: ownerId,
      counts: { ticksMoved: 6 },
    });
    expect(JSON.stringify(receipt)).not.toContain(serialNumber);
    const after = await inspect();
    expect(after.unlinkedBoardCandidates).toEqual([]);
    expect(after.boards).toMatchObject([
      { boardUuid: wall.uuid, name: wall.name, hideLocation: true, ticks: 6, followers: 6 },
    ]);
    const active = await db
      .select()
      .from(tables.userBoards)
      .where(and(eq(tables.userBoards.serialNumber, serialNumber), isNull(tables.userBoards.deletedAt)));
    expect(active.map((board) => board.uuid).sort()).toEqual([wall.uuid, other!.uuid].sort());
    const pins = await db
      .select()
      .from(tables.userBoardSerials)
      .where(eq(tables.userBoardSerials.boardUuid, wall.uuid));
    expect(pins).toHaveLength(8);
    await authorizeAdminMergeReplay('board', wall.uuid, input.duplicateBoardUuids, context());
  });

  it('requires consistent observations and rechecks them at write time', async () => {
    expect((await inspect()).unlinkedBoardCandidates).toEqual([]);
    await observe(ownerId);
    expect((await inspect()).unlinkedBoardCandidates).toEqual([]);
    await observe(adminId);
    const input = await mergeInput();
    expect(input.duplicateBoardUuids).toHaveLength(6);
    await observe(ownerId, randomUUID());
    expect((await inspect()).unlinkedBoardCandidates).toEqual([]);
    await expect(merge(input)).rejects.toThrow('controller evidence');
    expect((await inspect()).boards[0]?.hasSerialNumber).toBe(false);
  });

  it('refuses stale, restricted, located and cross-gym copies even with a saved serial', async () => {
    await db.update(tables.userBoards).set({ serialNumber }).where(eq(tables.userBoards.id, wall.id));
    const input = await mergeInput();
    expect(input.duplicateBoardUuids).toHaveLength(6);
    const [anotherGym] = await db
      .insert(tables.gyms)
      .values({ uuid: randomUUID(), ownerId, name: 'Another gym' })
      .returning();
    await db.update(tables.userBoards).set({ gymId: anotherGym!.id }).where(eq(tables.userBoards.id, copies[0]!.id));
    await db.update(tables.userBoards).set({ isUnlisted: true }).where(eq(tables.userBoards.id, copies[1]!.id));
    await db.update(tables.userBoards).set({ isPublic: false }).where(eq(tables.userBoards.id, copies[2]!.id));
    await db.update(tables.userBoards).set({ locationName: 'Home' }).where(eq(tables.userBoards.id, copies[3]!.id));
    await db.update(tables.userBoards).set({ serialNumber: null }).where(eq(tables.userBoards.id, copies[4]!.id));
    await db.insert(tables.resourcePrivacy).values({
      kind: 'board',
      ownerId: copies[5]!.ownerId,
      resourceId: copies[5]!.uuid,
      audience: 'only_me',
    });
    expect((await inspect()).unlinkedBoardCandidates).toEqual([]);
    for (const copy of copies) {
      const selected = [wall.uuid, copy.uuid];
      await expect(
        merge({
          ...input,
          duplicateBoardUuids: [copy.uuid],
          expectedStates: input.expectedStates.filter((row) => selected.includes(row.boardUuid)),
        }),
      ).rejects.toMatchObject({ extensions: { code: 'CONFLICT' } });
    }
    const remaining = await db
      .select()
      .from(tables.userBoards)
      .where(and(inArray(tables.userBoards.uuid, input.duplicateBoardUuids), isNull(tables.userBoards.deletedAt)));
    expect(remaining).toHaveLength(6);
  });

  it('binds the candidate state to the inspected survivor', async () => {
    await observe(ownerId);
    await observe(adminId);
    const input = await mergeInput();
    const copy = copies[0]!;
    input.expectedStates.find((entry) => entry.boardUuid === copy.uuid)!.stateHash = boardRepairStateHash(
      copy,
      undefined,
      randomUUID(),
    );
    await expect(merge(input)).rejects.toThrow('changed after inspection');
  });

  it('stops if the gym becomes private before the merge', async () => {
    await observe(adminId);
    await observe(ownerId);
    const input = await mergeInput();
    await db.update(tables.gyms).set({ isPublic: false }).where(eq(tables.gyms.id, gym.id));
    expect((await inspect()).unlinkedBoardCandidates).toEqual([]);
    await expect(merge(input)).rejects.toThrow('public gym');
  });

  it('rechecks that the inspected wall is still the only matching target', async () => {
    await observe(adminId);
    await observe(ownerId);
    const input = await mergeInput();
    await db.insert(tables.userBoards).values({
      ...setup,
      uuid: randomUUID(),
      slug: randomUUID(),
      ownerId,
      gymId: gym.id,
      name: 'New gym board',
      serialNumber,
    });
    expect((await inspect()).unlinkedBoardCandidates).toEqual([]);
    await expect(merge(input)).rejects.toThrow('unambiguous controller evidence');
  });

  it('marks a truncated search as incomplete, never offering a partial set', async () => {
    await db.update(tables.userBoards).set({ serialNumber }).where(eq(tables.userBoards.id, wall.id));
    const creators = Array.from({ length: 95 }, () => randomUUID());
    userIds.push(...creators);
    await db.insert(tables.users).values(creators.map((id) => ({ id, name: 'Climber', email: id + '@example.test' })));
    await db.insert(tables.userBoards).values(
      creators.map((creator) => ({
        ...setup,
        ownerId: creator,
        name: 'Shared',
        serialNumber,
        uuid: randomUUID(),
        slug: randomUUID(),
      })),
    );
    expect(await inspect()).toMatchObject({ unlinkedCandidatesIncomplete: true, unlinkedBoardCandidates: [] });
  });

  it('returns a conflict without waiting for a creator holding the controller lock', async () => {
    await observe(adminId);
    await observe(ownerId);
    const input = await mergeInput();
    await db.transaction(async (writer) => {
      await lockBoardSerialWrite(writer, serialNumber);
      await expect(merge(input)).rejects.toThrow('controller is being updated');
    });
    expect((await inspect()).unlinkedBoardCandidates).toHaveLength(6);
  });
});
