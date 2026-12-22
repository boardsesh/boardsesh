import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import {
  boardClimbAliases,
  boardClimbHolds,
  boardClimbs,
  boardClimbStats,
  boardSharedSyncs,
  boardseshTicks,
} from '@boardsesh/db/schema';
import type { EwallsIdentifiedRecord } from '@boardsesh/quantum-sync';
import { db } from '../db/client';
import { prepareQuantumFixture, quantumCatalogFixture } from './__tests__/quantum-catalog-fixture';
import { quantumCanonicalClimbUuid } from './ewalls-catalog-mapping';
import { loadEwallsCatalogState } from './ewalls-catalog-state';
import { importPreparedEwallsCatalog, QuantumRouteGeometryDriftError } from './quantum-catalog-import';

const ACCOUNT = 'catalogue-service';
const FIRST = '2026-12-01T00:00:00.000Z';
const EDIT = '2026-12-02T00:00:00.000Z';
const RESTORE = '2026-12-03T00:00:00.000Z';
const ROUTE = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const UUID = quantumCanonicalClimbUuid(9101, ROUTE);

function route(updatedAt: string | undefined, step: 1 | 2, routeId = ROUTE): EwallsIdentifiedRecord {
  const fixture = quantumCatalogFixture({ routeId, minVariant: 'small', steps: [step] });
  return { ...fixture.routes[0]!, updatedAt };
}

function state(forcedType: string) {
  return loadEwallsCatalogState(db, { board: '', forcedType }, ACCOUNT);
}

async function apply(forcedType: string, checkpoint: string, routes: EwallsIdentifiedRecord[]) {
  const { batch, ...prepared } = prepareQuantumFixture({ ...quantumCatalogFixture(), forcedType, routes, checkpoint });
  const prior = await state(forcedType);
  return importPreparedEwallsCatalog({
    ...prepared,
    batch: prior ? { ...batch, kind: 'delta', baseCheckpoint: prior.checkpoint } : batch,
    upstreamAccountId: ACCOUNT,
    expectedCheckpoint: prior?.checkpoint ?? null,
  });
}

async function storedRoute() {
  const [stored] = await db.select().from(boardClimbs).where(eq(boardClimbs.uuid, UUID));
  return stored;
}

describe('Quantum hold edits under a published controller identity', () => {
  beforeEach(async () => {
    await db.delete(boardseshTicks).where(eq(boardseshTicks.boardType, 'quantum'));
    await db.delete(boardClimbHolds).where(eq(boardClimbHolds.boardType, 'quantum'));
    await db.delete(boardClimbStats).where(eq(boardClimbStats.boardType, 'quantum'));
    await db.delete(boardClimbs).where(eq(boardClimbs.boardType, 'quantum'));
    await db.delete(boardSharedSyncs).where(eq(boardSharedSyncs.boardType, 'quantum'));
  });

  it('withdraws a newer edit across scopes while importing unaffected routes and preserving history', async () => {
    await apply('big', 'XL1', [route(FIRST, 1)]);
    await apply('medium', 'L1', [route(FIRST, 1)]);
    const original = await storedRoute();
    const holds = () => db.select().from(boardClimbHolds).where(eq(boardClimbHolds.climbUuid, UUID));
    const aliases = () =>
      db
        .select()
        .from(boardClimbAliases)
        .where(eq(boardClimbAliases.canonicalUuid, UUID))
        .orderBy(boardClimbAliases.aliasUuid);
    const originalHolds = await holds();
    const originalAliases = await aliases();
    await db.insert(boardseshTicks).values({
      uuid: 'quantum-hold-edit-send',
      userId: 'user-123',
      boardType: 'quantum',
      climbUuid: UUID,
      angle: 40,
      status: 'send',
      climbedAt: FIRST,
    });

    await expect(apply('big', 'XL2', [route(EDIT, 2), route(EDIT, 1, OTHER)])).resolves.toMatchObject({
      geometryWithdrawals: 1,
      climbsUpserted: 1,
      statsUpserted: 1,
      holdsUpserted: 1,
    });
    await expect(storedRoute()).resolves.toMatchObject({
      isListed: false,
      frames: original.frames,
      controllerRouteUuid: ROUTE,
      sourceMetadata: original.sourceMetadata,
    });
    await expect(holds()).resolves.toEqual(originalHolds);
    await expect(aliases()).resolves.toEqual(originalAliases);
    await expect(db.select().from(boardseshTicks).where(eq(boardseshTicks.climbUuid, UUID))).resolves.toMatchObject([
      { status: 'send' },
    ]);
    await expect(state('big')).resolves.toMatchObject({
      checkpoint: 'XL2',
      routeIds: [OTHER],
      visibilityWithdrawals: { [ROUTE]: EDIT },
    });
    await expect(state('medium')).resolves.toMatchObject({ checkpoint: 'L1', routeIds: [] });
    await expect(
      db.select().from(boardClimbs).where(eq(boardClimbs.controllerRouteUuid, OTHER)),
    ).resolves.toMatchObject([{ isListed: true }]);

    await expect(apply('medium', 'L2', [route(EDIT, 2)])).resolves.toMatchObject({ geometryWithdrawals: 0 });
    await apply('medium', 'L3', [route(FIRST, 1)]);
    await apply('medium', 'L4', [route(EDIT, 1)]);
    await expect(state('medium')).resolves.toMatchObject({ checkpoint: 'L4', routeIds: [] });
    await expect(storedRoute()).resolves.toMatchObject({ isListed: false });

    await apply('medium', 'L5', [route(RESTORE, 1)]);
    await expect(state('medium')).resolves.toMatchObject({ checkpoint: 'L5', routeIds: [ROUTE] });
    await expect(storedRoute()).resolves.toMatchObject({ isListed: true, frames: original.frames });
    await expect(holds()).resolves.toEqual(originalHolds);

    await expect(apply('medium', 'L6', [route(undefined, 2)])).rejects.toBeInstanceOf(QuantumRouteGeometryDriftError);
    await expect(state('medium')).resolves.toMatchObject({ checkpoint: 'L5', routeIds: [ROUTE] });
  });

  it('ignores delayed changes to older public revisions', async () => {
    await apply('big', 'XL1', [route(EDIT, 1)]);
    const original = await storedRoute();
    await expect(apply('medium', 'L1', [route(FIRST, 2)])).resolves.toMatchObject({
      geometryWithdrawals: 0,
      climbsUpserted: 0,
    });
    await expect(storedRoute()).resolves.toEqual(original);
    await expect(state('medium')).resolves.toMatchObject({ checkpoint: 'L1', routeIds: [] });
    await apply('big', 'XL2', [route(FIRST, 2)]);
    await expect(state('big')).resolves.toMatchObject({ checkpoint: 'XL2', routeIds: [ROUTE] });
  });

  it.each([
    [FIRST, undefined],
    [undefined, EDIT],
    [FIRST, FIRST],
    [FIRST, 'malformed'],
  ])('rolls back ambiguous changes dated %s to %s', async (previous, incoming) => {
    await apply('big', 'XL1', [route(previous, 1)]);
    await expect(apply('big', 'XL2', [route(incoming, 2)])).rejects.toBeInstanceOf(QuantumRouteGeometryDriftError);
    await expect(state('big')).resolves.toMatchObject({ checkpoint: 'XL1', routeIds: [ROUTE] });
    await expect(storedRoute()).resolves.toMatchObject({ isListed: true });
  });

  it('does not let an edit bypass a conflicting source alias', async () => {
    await apply('big', 'XL1', [route(FIRST, 1), route(FIRST, 1, OTHER)]);
    await db
      .update(boardClimbAliases)
      .set({ canonicalUuid: quantumCanonicalClimbUuid(9101, OTHER) })
      .where(eq(boardClimbAliases.aliasUuid, ROUTE));
    await expect(apply('big', 'XL2', [route(EDIT, 2)])).rejects.toBeInstanceOf(QuantumRouteGeometryDriftError);
    await expect(state('big')).resolves.toMatchObject({ checkpoint: 'XL1' });
    await expect(storedRoute()).resolves.toMatchObject({ isListed: true });
  });
});
