import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { boardClimbAliases, boardClimbRatings, boardClimbs, boardseshTicks, users } from '@boardsesh/db/schema';
import { syncImportedTickOpinions, upsertClimbOpinion } from '@boardsesh/db/queries';
import { applyClimbRatings, applyLogs } from '@boardsesh/kilter-sync/sync';
import type { PowerSyncOp } from '@boardsesh/kilter-sync/api';
import { db } from '../db/client';
import { getMyClimbOpinion } from '../graphql/resolvers/ticks/climb-opinion-reads';

const key = { userId: 'user-123', climbUuid: 'provider-opinions', angle: 35, boardType: 'kilter' };
const current = async () =>
  (await db.select().from(boardClimbRatings).where(eq(boardClimbRatings.climbUuid, key.climbUuid)))[0];
const put = (createdAt: string, rating: number | null, grade: number | null, id = 'provider-1'): PowerSyncOp => ({
  op_id: '1',
  op: 'PUT',
  object_id: id,
  object_type: 'climb_ratings',
  data: {
    id,
    climb_rating_uuid: id,
    user_uuid: 'member',
    climb_uuid: key.climbUuid,
    angle: key.angle,
    rating,
    difficulty_grade_id: grade,
    comment: 'upstream',
    created_at: createdAt,
  },
});
const remove = (id: string, objectType = 'climb_ratings'): PowerSyncOp => ({
  op_id: '2',
  op: 'REMOVE',
  object_id: id,
  object_type: objectType,
});
const read = (angle = key.angle) =>
  getMyClimbOpinion(
    undefined,
    { ...key, angle },
    {
      connectionId: 'provider-test',
      userId: key.userId,
      isAuthenticated: true,
    },
  );
const sync = (operation: PowerSyncOp) =>
  db.transaction((tx) => applyClimbRatings(tx, key.userId, [operation], new Map(), () => {}));
describe('connected opinions', () => {
  beforeEach(async () => {
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'write');
    await db.delete(boardClimbRatings).where(eq(boardClimbRatings.climbUuid, key.climbUuid));
    await db.delete(boardseshTicks).where(eq(boardseshTicks.climbUuid, key.climbUuid));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it('relinks an older Kilter snapshot without undoing a withdrawal and accepts a newer grade alone', async () => {
    const older = put('2024-01-01T00:00:00Z', 3, 17);
    await sync(older);
    expect(await current()).toMatchObject({ rating: 3, difficulty: 17 });
    await upsertClimbOpinion(db, { ...key, rating: null, difficulty: 20, decidedAt: new Date('2024-01-02') });
    await sync(remove('provider-1'));
    expect((await current()).kilterDetachedAt).not.toBeNull();
    await sync(older);
    expect(await current()).toMatchObject({
      rating: null,
      difficulty: 20,
      kilterId: 'provider-1',
      kilterDetachedAt: null,
    });
    await sync(put('invalid', 4, 21));
    expect(await current()).toMatchObject({ rating: null, difficulty: 20 });
    const newer = put('2024-02-01T00:00:00Z', null, 22);
    await sync(newer);
    const accepted = await current();
    expect(accepted).toMatchObject({ rating: null, difficulty: 22, difficultyOrigin: 'kilter_pull' });
    await sync(newer);
    expect(await current()).toEqual(accepted);
  });
  it('merges split surrogate records independently and treats a newer zero as an explicit withdrawal', async () => {
    const grade = put('2024-03-01T00:00:00Z', null, 24);
    const stars = put('2024-02-01T00:00:00Z', 4, 18, 'provider-2');
    await db.transaction((tx) => applyClimbRatings(tx, key.userId, [grade, stars], new Map(), () => {}));
    expect(await current()).toMatchObject({
      rating: 4,
      difficulty: 24,
      kilterId: 'provider-1',
      ratingUpdatedAt: new Date('2024-02-01'),
    });
    await sync(put('2024-02-15T00:00:00Z', 5, 21, 'provider-2'));
    expect(await current()).toMatchObject({ rating: 5, difficulty: 24, kilterId: 'provider-1' });
    await sync(put('2024-04-01T00:00:00Z', 0, 24));
    expect(await current()).toMatchObject({ rating: null, difficulty: 24, ratingUpdatedAt: new Date('2024-04-01') });
    await sync(stars);
    expect((await current()).rating).toBeNull();
  });
  it.each(['same flush', 'grade first', 'stars first'])(
    'detaches and reattaches each Kilter source independently (%s)',
    async (ordering) => {
      vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'read');
      const stars = put('2024-02-01T00:00:00Z', 4, null, 'stars');
      const grade = put('2024-03-01T00:00:00Z', null, 22, 'grade');
      const claims = new Map<string, { kilterId: string; createdAtMs: number }>();
      const flush = async (...ops: PowerSyncOp[]) => {
        const applied = await db.transaction((tx) =>
          applyClimbRatings(tx, key.userId, ops, new Map(), () => {}, claims),
        );
        for (const [identity, claim] of applied) {
          claims.set(identity, claim);
        }
      };
      if (ordering === 'same flush') {
        await flush(stars, grade);
      } else {
        await flush(ordering === 'grade first' ? grade : stars);
        await flush(ordering === 'grade first' ? stars : grade);
      }
      const linked = {
        rating: 4,
        difficulty: 22,
        ratingKilterId: 'stars',
        difficultyKilterId: 'grade',
        kilterId: 'grade',
      };
      expect(await current()).toMatchObject(linked);
      await flush(remove('stars'));
      expect(await read()).toMatchObject({ quality: null, difficulty: 22 });
      const detached = await current();
      await flush(remove('stars'));
      expect(await current()).toEqual(detached);
      await flush(put('2024-02-01T00:00:00Z', 2, null, 'different'));
      expect(await read()).toMatchObject({ quality: null, difficulty: 22 });
      await flush(stars);
      expect(await current()).toMatchObject(linked);

      await flush(remove('grade'));
      expect(await read()).toMatchObject({ quality: 4, difficulty: null });
      expect(await current()).toMatchObject({ kilterId: 'stars', kilterDetachedAt: null });
      await flush(grade);
      expect(await current()).toMatchObject(linked);
      await flush(remove('grade'), remove('stars'));
      expect(await read()).toMatchObject({ quality: null, difficulty: null });
      expect((await current()).kilterDetachedAt).not.toBeNull();
      await flush(grade);
      expect(await read()).toMatchObject({ quality: null, difficulty: 22 });
      await flush(stars);
      const restored = await current();
      expect(restored).toMatchObject(linked);
      await sync(grade);
      await sync(stars);
      expect(await current()).toEqual(restored);
    },
  );
  it('preserves a native clear on the same clock through split supplier removal and replay', async () => {
    const date = '2024-02-01T00:00:00Z';
    const stars = put(date, 4, null, 'stars');
    const grade = put('2024-03-01T00:00:00Z', null, 22, 'grade');
    await sync(stars);
    await sync(grade);
    await upsertClimbOpinion(db, { ...key, rating: null, decidedAt: new Date(date) });
    await sync(remove('stars'));
    await sync(remove('grade'));
    await sync(stars);
    await sync(grade);
    expect(await current()).toMatchObject({
      rating: null,
      ratingOrigin: 'native',
      ratingKilterId: null,
      difficulty: 22,
    });
  });
  it('repoints a split grade independently and honours the last op in a batch', async () => {
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'read');
    const grade = put('2024-02-01T00:00:00Z', null, 22, 'grade');
    const stars = put('2024-03-01T00:00:00Z', 4, null, 'stars');
    await sync(grade);
    await sync(stars);
    await sync({ ...grade, data: { ...grade.data, angle: 45 } });
    expect(await read()).toMatchObject({ quality: 4, difficulty: null });
    expect(await read(45)).toMatchObject({ quality: null, difficulty: 22 });
    await sync(grade);
    expect(await read(45)).toMatchObject({ quality: null, difficulty: null });
    expect(await read()).toMatchObject({ quality: 4, difficulty: 22 });
    await db.transaction((tx) => applyClimbRatings(tx, key.userId, [stars, remove('stars')], new Map(), () => {}));
    expect(await read()).toMatchObject({ quality: null, difficulty: 22 });
  });
  it.each([key.angle, 45])('keeps a second linked account from claiming a split supplier at %i°', async (angle) => {
    const grade = put('2024-02-01T00:00:00Z', null, 22, 'grade');
    const stars = put('2024-03-01T00:00:00Z', 4, null, 'stars');
    await sync(grade);
    await sync(stars);
    const log = vi.fn();
    const incoming = { ...grade, data: { ...grade.data, angle } };
    await db.transaction((tx) => applyClimbRatings(tx, 'other-user', [incoming], new Map(), log));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('duplicate Kilter account link'));
    await sync(remove('stars'));
    expect(await current()).toMatchObject({ kilterId: 'grade', difficulty: 22, rating: null });
  });
  it.each([true, false])(
    'applies same-date provider corrections once, with a combined flush of %s',
    async (combined) => {
      const date = '2024-02-01T00:00:00Z';
      const correction = put(date, 0, 23);
      await sync(put(date, 4, 21));
      if (combined) {
        await db.transaction((tx) =>
          applyClimbRatings(tx, key.userId, [remove('provider-1'), correction], new Map(), () => {}),
        );
      } else {
        await sync(remove('provider-1'));
        await sync(correction);
      }
      const corrected = await current();
      expect(corrected).toMatchObject({ rating: null, difficulty: 23 });
      await sync(correction);
      expect(await current()).toEqual(corrected);
      await upsertClimbOpinion(db, { ...key, rating: 2, decidedAt: new Date(date) });
      await sync(put(date, 3, 20));
      expect(await current()).toMatchObject({ rating: 2, difficulty: 20 });
    },
  );
  it('ignores future Kilter vote dates without blocking a later valid decision', async () => {
    await sync(put('2099-01-01T00:00:00Z', 5, 24));
    expect(await current()).toMatchObject({
      rating: null,
      ratingUpdatedAt: null,
      difficulty: null,
      difficultyUpdatedAt: null,
    });
    await sync(put('2024-04-01T00:00:00Z', 3, 20));
    expect(await current()).toMatchObject({ rating: 3, difficulty: 20 });
  });
  it('repoints the unique Kilter link from a retired UUID after backfill copied the supplier', async () => {
    const date = '2024-04-01T00:00:00Z';
    const before = put(date, 4, 20, 'source');
    const old = key.climbUuid + '-old';
    await db.insert(boardClimbRatings).values([
      { ...key, climbUuid: old, kilterId: 'source', rating: 4, createdAt: new Date(date) },
      { ...key, rating: 4, ratingOrigin: 'kilter_pull', ratingUpdatedAt: new Date(date), ratingKilterId: 'source' },
    ]);
    try {
      const aliases = new Map<string, string>();
      await db.transaction((tx) => applyClimbRatings(tx, key.userId, [before], aliases, () => {}));
      await sync(put('2024-05-01T00:00:00Z', 5, 22, 'source'));
      expect(await current()).toMatchObject({ kilterId: 'source', rating: 5, difficulty: 22 });
    } finally {
      await db.delete(boardClimbRatings).where(eq(boardClimbRatings.climbUuid, old));
    }
  });
  it('recomputes removals even when every PUT belongs to another account', async () => {
    const date = '2024-04-01T00:00:00Z';
    await sync(put(date, 4, 22));
    const userId = 'kilter-foreign-owner';
    await db.insert(users).values({ id: userId, email: 'kilter-foreign@example.test' }).onConflictDoNothing();
    await db.insert(boardClimbRatings).values({ ...key, userId, kilterId: 'foreign' });
    const ops = [remove('provider-1'), put(date, 5, null, 'foreign')];
    const recompute = vi.fn(async () => {});
    await db.transaction((tx) => applyClimbRatings(tx, key.userId, ops, new Map(), vi.fn(), new Map(), recompute));
    expect(recompute).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ climbUuid: key.climbUuid })]);
  });
  it.each([false, true])('promotes a grade linked to a retired alias (replay: %s)', async (replay) => {
    const { boardType, climbUuid: uuid } = key;
    const aliasUuid = uuid + '-retired';
    const day = '2024-05-01T00:00:00Z';
    const grade = put(day, null, 22, 'alias-grade');
    const original = { rating: 3, comment: 'original', difficultyGradeId: 22, ratingOrigin: 'native' as const };
    await db.insert(boardClimbs).values({ uuid, boardType, layoutId: 1 });
    try {
      await db.insert(boardClimbAliases).values({ boardType, aliasUuid, canonicalUuid: uuid, source: 'kilter' });
      await sync(grade);
      await sync(put('2024-06-01T00:00:00Z', 4, null, 'canonical-stars'));
      await db.insert(boardClimbRatings).values({
        ...key,
        ...original,
        climbUuid: aliasUuid,
        kilterId: 'alias-grade',
        createdAt: new Date(day),
      });
      const ops = [remove('canonical-stars'), ...(replay ? [grade] : [])];
      await db.transaction((tx) => applyClimbRatings(tx, key.userId, ops, new Map(), () => {}));
      const promoted = { kilterId: 'alias-grade', rating: null, difficulty: 22, kilterDetachedAt: null };
      expect(await current()).toMatchObject({
        ...promoted,
        difficultyKilterId: 'alias-grade',
        difficultyUpdatedAt: new Date(day),
      });
      const [retired] = await db.select().from(boardClimbRatings).where(eq(boardClimbRatings.climbUuid, aliasUuid));
      expect(retired).toMatchObject({ ...original, kilterId: null });
      expect(retired.kilterDetachedAt).not.toBeNull();
      await sync(grade);
      expect(await current()).toMatchObject(promoted);
      await sync(remove('alias-grade'));
      expect((await current()).difficulty).toBeNull();
    } finally {
      await db.delete(boardClimbRatings).where(eq(boardClimbRatings.climbUuid, aliasUuid));
      await db.delete(boardClimbs).where(eq(boardClimbs.uuid, uuid));
    }
  });
  const moves = ['last tick', 'another tick', 'transient detach', 'snapshot move', 'split move', 'final remove'];
  it.each([...moves, 'provider stars', 'provider grade', 'provider both'])(
    'handles an adopted Kilter log move (%s)',
    async (scenario) => {
      const climbedAt = '2024-04-01T00:00:00Z';
      const tick = { ...key, quality: 4, difficulty: 22, climbedAt, status: 'send' as const };
      await db.insert(boardseshTicks).values({ ...tick, uuid: 'adopted' });
      await upsertClimbOpinion(db, { ...key, rating: 4, difficulty: 22, decidedAt: new Date(climbedAt) });
      const log = (angle: number): PowerSyncOp => ({
        op_id: '3',
        op: 'PUT',
        object_type: 'logs',
        object_id: 'kilter-log',
        data: { log_uuid: 'kilter-log', climb_uuid: key.climbUuid, angle, created_at: climbedAt, topped: 1 },
      });
      const apply = (operation: PowerSyncOp) =>
        db.transaction((tx) => applyLogs(tx, key.userId, [operation], new Map(), () => {}));
      const adopted = async () => (await db.select().from(boardseshTicks).where(eq(boardseshTicks.uuid, 'adopted')))[0];
      await apply(log(key.angle));
      expect(await adopted()).toMatchObject({ kilterId: 'kilter-log', origin: 'native' });
      if (scenario.startsWith('provider')) {
        const stars = scenario !== 'provider grade';
        const grade = scenario !== 'provider stars';
        const day = '2024-05-01T00:00:00Z';
        const independent = put(day, stars ? 5 : null, grade ? 23 : null);
        await sync(independent);
        await apply(log(45));
        const expected = {
          rating: stars ? 5 : null,
          difficulty: grade ? 23 : null,
          ratingKilterId: stars ? 'provider-1' : null,
          difficultyKilterId: grade ? 'provider-1' : null,
          ...(stars && { ratingUpdatedAt: new Date(day) }),
          ...(grade && { difficultyUpdatedAt: new Date(day) }),
        };
        expect(await current()).toMatchObject(expected);
        await sync(independent);
        expect(await current()).toMatchObject(expected);
        await sync(remove('provider-1'));
        expect(await current()).toMatchObject({ rating: null, difficulty: null });
        return;
      }
      if (scenario === 'another tick') {
        await db.insert(boardseshTicks).values({ ...tick, uuid: 'remaining' });
      }
      if (scenario === 'transient detach' || scenario === 'split move') {
        await apply(remove('kilter-log', 'logs'));
        expect(await current()).toMatchObject({ rating: 4, difficulty: 22 });
        await apply(log(scenario === 'split move' ? 45 : key.angle));
        const detached = { kilterDetachedId: null, kilterDetachedAt: expect.any(String) };
        const linked = { kilterId: 'kilter-log', kilterDetachedAt: null };
        expect(await adopted()).toMatchObject(scenario === 'split move' ? detached : linked);
      } else if (scenario === 'final remove') {
        await db.transaction((tx) =>
          applyLogs(tx, key.userId, [log(45), remove('kilter-log', 'logs')], new Map(), () => {}),
        );
        expect(await adopted()).toMatchObject({
          angle: key.angle,
          kilterId: null,
          kilterDetachedAt: expect.any(String),
        });
      } else {
        if (scenario === 'snapshot move') {
          await db.transaction((tx) =>
            applyLogs(tx, key.userId, [remove('kilter-log', 'logs'), log(45)], new Map(), () => {}),
          );
        } else {
          await apply(log(45));
        }
        expect(await adopted()).toMatchObject({ angle: 45, quality: 4, difficulty: 22 });
      }
      expect(await current()).toMatchObject(
        scenario === 'last tick' || scenario === 'snapshot move' || scenario === 'split move'
          ? { rating: null, difficulty: null, ratingOrigin: 'native', difficultyOrigin: 'native' }
          : { rating: 4, difficulty: 22 },
      );
    },
  );
  it('keeps the vote if a later checkpoint chunk fills the vacated angle', async () => {
    const climbedAt = '2024-04-01T00:00:00Z';
    await db.insert(boardseshTicks).values(
      [
        ['out', key.angle],
        ['in', 50],
      ].map(([id, angle]) => ({
        ...key,
        uuid: String(id),
        kilterId: String(id),
        angle: Number(angle),
        climbedAt,
        status: 'send' as const,
        kilterType: 'logs' as const,
        kilterSyncedAt: climbedAt,
        updatedAt: climbedAt,
      })),
    );
    await upsertClimbOpinion(db, { ...key, rating: 4, difficulty: 22, decidedAt: new Date(climbedAt) });
    const move = (id: string, angle: number): PowerSyncOp => ({
      op_id: '1',
      op: 'PUT',
      object_type: 'logs',
      object_id: id,
      data: { log_uuid: id, climb_uuid: key.climbUuid, angle, created_at: climbedAt, topped: 1 },
    });
    const filler = Array.from({ length: 499 }, (_, index) => remove(`missing-${index}`, 'logs'));
    await db.transaction((tx) =>
      applyLogs(tx, key.userId, [move('out', 45), ...filler, move('in', key.angle)], new Map(), () => {}),
    );
    const rows = await db.select().from(boardseshTicks).where(eq(boardseshTicks.climbUuid, key.climbUuid));
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ uuid: 'out', angle: 45 }),
        expect.objectContaining({ uuid: 'in', angle: key.angle }),
      ]),
    );
    expect(await current()).toMatchObject({ rating: 4, difficulty: 22 });
  });
  it('merges only stored provider rows and resolves each field independently', async () => {
    const ids = ['opinion-a', 'opinion-b', 'opinion-c'];
    await db.insert(boardseshTicks).values(
      ids.map((uuid, index) => ({
        ...key,
        uuid,
        auroraId: uuid,
        climbedAt: `2025-01-0${index + 1} 06:00:00`,
        origin: index === 2 ? ('native' as const) : ('aurora_pull' as const),
        quality: index === 1 ? null : 4,
        difficulty: index === 1 ? 22 : 17,
        status: 'attempt' as const,
      })),
    );
    const apply = () => syncImportedTickOpinions(db, key.userId, key.boardType, 'aurora_pull', ids);
    expect(await apply()).toHaveLength(1);
    expect(await current()).toMatchObject({
      rating: 4,
      difficulty: 22,
      difficultyStatus: 'attempt',
      ratingOrigin: 'aurora_pull',
    });
    expect(await apply()).toEqual([]);
  });
  it.each(['json_import', 'aurora_pull'] as const)(
    'accepts a correction by the same %s tick at its original climb date',
    async (origin) => {
      const uuid = 'opinion-corrected';
      const climbedAt = '2025-01-02T06:00:00Z';
      await db
        .insert(boardseshTicks)
        .values({ ...key, uuid, auroraId: uuid, climbedAt, status: 'attempt', origin, quality: 3, difficulty: 17 });
      await syncImportedTickOpinions(db, key.userId, key.boardType, origin, [uuid]);
      await upsertClimbOpinion(db, { ...key, difficulty: null, decidedAt: new Date(climbedAt) });
      await db.update(boardseshTicks).set({ quality: 4, difficulty: 22 }).where(eq(boardseshTicks.uuid, uuid));
      const pull = () => syncImportedTickOpinions(db, key.userId, key.boardType, 'aurora_pull', [uuid]);
      expect(await pull()).toHaveLength(1);
      expect(await current()).toMatchObject({
        rating: 4,
        ratingOrigin: origin,
        difficulty: null,
        difficultyOrigin: 'native',
      });
      expect(await pull()).toEqual([]);
    },
  );
  it('keeps the per-field timestamp tie winner when a provider replays only the other log', async () => {
    const tick = {
      ...key,
      climbedAt: '2025-01-02T06:00:00Z',
      status: 'attempt' as const,
      origin: 'aurora_pull' as const,
    };
    await db.insert(boardseshTicks).values([
      { ...tick, uuid: 'same-a', auroraId: 'same-a', quality: 2, difficulty: 17 },
      { ...tick, uuid: 'same-z', auroraId: 'same-z', quality: 5, difficulty: null },
    ]);
    const pull = (...ids: string[]) => syncImportedTickOpinions(db, key.userId, key.boardType, 'aurora_pull', ids);
    await pull('same-z', 'same-a');
    expect(await current()).toMatchObject({ rating: 5, difficulty: 17 });
    expect(await pull('same-a')).toEqual([]);
    await db.update(boardseshTicks).set({ quality: 3, difficulty: 20 }).where(eq(boardseshTicks.uuid, 'same-a'));
    await pull('same-a');
    expect(await current()).toMatchObject({ rating: 5, difficulty: 20 });
    expect(await pull('same-z')).toEqual([]);
  });
  it('keeps MoonBoard CSV catalogue grades out of personal votes', async () => {
    const uuid = 'moonboard-opinion';
    await db.insert(boardseshTicks).values({
      ...key,
      boardType: 'moonboard',
      uuid,
      origin: 'moonboard_import',
      climbedAt: '2024-02-01 12:00:00',
      quality: 5,
      difficulty: 18,
      status: 'attempt',
    });
    await syncImportedTickOpinions(db, key.userId, 'moonboard', 'moonboard_csv', [uuid]);
    expect(await current()).toMatchObject({ rating: 5, difficulty: null, ratingUpdatedAt: new Date('2024-02-01') });
  });
});
