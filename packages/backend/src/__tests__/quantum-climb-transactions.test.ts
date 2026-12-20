import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as schema from '@boardsesh/db/schema';
import { fingerprintFromHolds } from '@boardsesh/kilter-sync/sync';
import { parseFramesToHoldEntries } from '@boardsesh/db/queries';
import { db } from '../db/client';
import { climbMutations } from '../graphql/resolvers/climbs/mutations';
import {
  importFixture,
  quantumCatalogFixture,
  QUANTUM_FIXTURE_SHARED_PLACEMENT,
  QUANTUM_FIXTURE_XL_ONLY_PLACEMENTS,
} from '../services/__tests__/quantum-catalog-fixture';

const hooks = vi.hoisted(() => ({
  afterPlacementCheck: null as (() => Promise<void>) | null,
  failAfterStats: false,
}));

// Pause both requests after they loaded the same climb, before either row lock.
// The actual placement query, row locks, transactions and stale guard stay real.
vi.mock('../graphql/resolvers/climbs/climb-authoring', async (importOriginal) => {
  const original = await importOriginal<typeof import('../graphql/resolvers/climbs/climb-authoring')>();
  return {
    ...original,
    assertClimbCatalogPlacements: async (...parameters: Parameters<typeof original.assertClimbCatalogPlacements>) => {
      await original.assertClimbCatalogPlacements(...parameters);
      await hooks.afterPlacementCheck?.();
    },
  };
});

// Inject a failure after the last supporting write, proving that earlier row,
// hold, stats and receipt changes all roll back on the same connection.
vi.mock('../graphql/resolvers/climbs/climb-persistence', async (importOriginal) => {
  const original = await importOriginal<typeof import('../graphql/resolvers/climbs/climb-persistence')>();
  return {
    ...original,
    seedClimbStats: async (...parameters: Parameters<typeof original.seedClimbStats>) => {
      await original.seedClimbStats(...parameters);
      if (hooks.failAfterStats) {
        throw new Error('Injected stats persistence failure');
      }
    },
  };
});
vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../lib/web-revalidate', () => ({ notifyClimbRevalidated: vi.fn(async () => undefined) }));

const OWNER = 'quantum-transaction-owner';
const context: ConnectionContext = { connectionId: OWNER, userId: OWNER, isAuthenticated: true };
const [firstHold, secondHold, thirdHold] = QUANTUM_FIXTURE_XL_ONLY_PLACEMENTS;
const originalFrames = `p${QUANTUM_FIXTURE_SHARED_PLACEMENT}r12p${firstHold}r14`;
const editedFrames = `p${secondHold}r12p${thirdHold}r14`;
const otherFrames = `p${firstHold}r12p${secondHold}r14`;

function createInput(overrides: Record<string, unknown> = {}) {
  return {
    uuid: randomUUID().replaceAll('-', '').toUpperCase(),
    boardType: 'quantum',
    layoutId: 9101,
    sizeId: 9201,
    name: 'Quantum transaction climb',
    frames: originalFrames,
    angle: 40,
    isDraft: true,
    ...overrides,
  };
}

async function storedClimb(uuid: string) {
  const [climb] = await db.select().from(schema.boardClimbs).where(eq(schema.boardClimbs.uuid, uuid));
  const holds = await db
    .select()
    .from(schema.boardClimbHolds)
    .where(eq(schema.boardClimbHolds.climbUuid, uuid))
    .orderBy(schema.boardClimbHolds.holdId);
  const stats = await db
    .select()
    .from(schema.boardClimbStats)
    .where(eq(schema.boardClimbStats.climbUuid, uuid))
    .orderBy(schema.boardClimbStats.angle);
  return { climb, holds, stats };
}

beforeAll(async () => {
  await db.insert(schema.users).values({ id: OWNER, name: 'Quantum setter', email: `${OWNER}@example.test` });
  await importFixture(quantumCatalogFixture());
});
afterEach(() => {
  hooks.afterPlacementCheck = null;
  hooks.failAfterStats = false;
});

describe('Quantum climb transaction boundaries', () => {
  it('rejects missing physical placements on create and update without changing supporting rows', async () => {
    const invalidFrames = 'p1999998r12p1999999r14';
    const invalidInput = createInput({ frames: invalidFrames });
    await expect(climbMutations.saveClimb({}, { input: invalidInput }, context)).rejects.toMatchObject({
      extensions: { code: 'BAD_USER_INPUT' },
    });
    expect(await storedClimb(invalidInput.uuid)).toEqual({ climb: undefined, holds: [], stats: [] });

    const saved = await climbMutations.saveClimb({}, { input: createInput() }, context);
    const before = await storedClimb(saved.uuid);
    await expect(
      climbMutations.updateClimb(
        {},
        { input: { uuid: saved.uuid, boardType: 'quantum', frames: invalidFrames, isDraft: false } },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
    expect(await storedClimb(saved.uuid)).toEqual(before);
  });

  it('rolls back a failed create after holds and stats were written, then accepts its stable retry', async () => {
    const input = createInput({ isDraft: false, frames: `p${secondHold}r12p${thirdHold}r13` });
    hooks.failAfterStats = true;
    await expect(climbMutations.saveClimb({}, { input }, context)).rejects.toThrow(
      'Injected stats persistence failure',
    );
    expect(await storedClimb(input.uuid)).toEqual({ climb: undefined, holds: [], stats: [] });
    expect(
      await db
        .select()
        .from(schema.climbMutationReceipts)
        .where(eq(schema.climbMutationReceipts.climbUuid, input.uuid)),
    ).toEqual([]);
    hooks.failAfterStats = false;
    await expect(climbMutations.saveClimb({}, { input }, context)).resolves.toMatchObject({
      uuid: input.uuid,
      synced: true,
    });
    expect((await storedClimb(input.uuid)).stats).toHaveLength(1);
  });

  it('rolls back a failed publish with hold replacement and stats, including its offline receipt', async () => {
    const saved = await climbMutations.saveClimb({}, { input: createInput() }, context);
    const before = await storedClimb(saved.uuid);
    const input = {
      uuid: saved.uuid,
      boardType: 'quantum',
      frames: `p${firstHold}r13p${thirdHold}r14`,
      angle: 45,
      isDraft: false,
      clientMutationId: randomUUID(),
    };
    hooks.failAfterStats = true;
    await expect(climbMutations.updateClimb({}, { input }, context)).rejects.toThrow(
      'Injected stats persistence failure',
    );
    expect(await storedClimb(saved.uuid)).toEqual(before);
    expect(
      await db
        .select()
        .from(schema.climbMutationReceipts)
        .where(eq(schema.climbMutationReceipts.operationKey, `update:${input.clientMutationId}`)),
    ).toEqual([]);
    hooks.failAfterStats = false;
    await expect(climbMutations.updateClimb({}, { input }, context)).resolves.toMatchObject({
      uuid: saved.uuid,
      isDraft: false,
    });
    const after = await storedClimb(saved.uuid);
    expect(after.climb).toMatchObject({
      frames: input.frames,
      controllerRouteUuid: before.climb.controllerRouteUuid,
      synced: true,
    });
    expect(after.stats).toMatchObject([{ angle: 45 }]);
  });

  it('refuses one concurrent edit and keeps the winning frames, holds and fingerprint together', async () => {
    const saved = await climbMutations.saveClimb({}, { input: createInput() }, context);
    let arrivals = 0;
    let releaseEdits = () => {};
    const bothLoaded = new Promise<void>((resolve) => {
      releaseEdits = resolve;
    });
    hooks.afterPlacementCheck = async () => {
      arrivals += 1;
      if (arrivals === 2) {
        releaseEdits();
      }
      await bothLoaded;
    };
    const outcomes = await Promise.allSettled(
      [editedFrames, otherFrames].map((frames) =>
        climbMutations.updateClimb({}, { input: { uuid: saved.uuid, boardType: 'quantum', frames } }, context),
      ),
    );
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find((outcome) => outcome.status === 'rejected')).toMatchObject({
      reason: { extensions: { code: 'CLIMB_EDIT_CONFLICT' } },
    });
    const winningFrames = outcomes[0].status === 'fulfilled' ? editedFrames : otherFrames;
    const after = await storedClimb(saved.uuid);
    const expectedHolds = parseFramesToHoldEntries('quantum', winningFrames);
    expect(after.climb).toMatchObject({ frames: winningFrames, holdFingerprint: fingerprintFromHolds(expectedHolds) });
    expect(after.holds.map(({ holdId, holdState, frameNumber }) => ({ holdId, holdState, frameNumber }))).toEqual(
      [...expectedHolds].sort((left, right) => left.holdId - right.holdId),
    );
  });

  it('serializes create and edit retries while preserving later edits and the controller identity', async () => {
    const input = createInput();
    const creates = await Promise.all([1, 2].map(() => climbMutations.saveClimb({}, { input }, context)));
    expect(creates.filter((result) => result.replayed)).toHaveLength(1);
    expect(creates[0].controllerRouteUuid).toBe(creates[1].controllerRouteUuid);
    const edit = { uuid: input.uuid, boardType: 'quantum', frames: editedFrames, clientMutationId: randomUUID() };
    const edits = await Promise.all([1, 2].map(() => climbMutations.updateClimb({}, { input: edit }, context)));
    expect(edits[0]).toEqual(edits[1]);
    await climbMutations.updateClimb(
      {},
      { input: { uuid: input.uuid, boardType: 'quantum', frames: otherFrames } },
      context,
    );
    await climbMutations.saveClimb({}, { input }, context);
    await climbMutations.updateClimb({}, { input: edit }, context);
    expect((await storedClimb(input.uuid)).climb).toMatchObject({
      frames: otherFrames,
      controllerRouteUuid: creates[0].controllerRouteUuid,
    });
    expect(
      await db
        .select()
        .from(schema.climbMutationReceipts)
        .where(
          and(
            eq(schema.climbMutationReceipts.climbUuid, input.uuid),
            eq(schema.climbMutationReceipts.operationKey, `update:${edit.clientMutationId}`),
          ),
        ),
    ).toHaveLength(1);
  });
});
