import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { boardClimbRatings, boardseshTicks } from '@boardsesh/db/schema';
import { syncImportedTickOpinions, upsertClimbOpinion } from '@boardsesh/db/queries';
import { applyClimbRatings } from '@boardsesh/kilter-sync/sync';
import type { PowerSyncOp } from '@boardsesh/kilter-sync/api';
import { db } from '../db/client';

const key = { userId: 'user-123', climbUuid: 'provider-opinions', angle: 35, boardType: 'kilter' };
const current = async () =>
  (await db.select().from(boardClimbRatings).where(eq(boardClimbRatings.climbUuid, key.climbUuid)))[0];
const put = (createdAt: string, rating: number | null, grade: number) =>
  ({
    op: 'PUT',
    object_id: 'provider-1',
    object_type: 'climb_ratings',
    data: {
      id: 'provider-1',
      climb_rating_uuid: 'provider-1',
      user_uuid: 'member',
      climb_uuid: key.climbUuid,
      angle: key.angle,
      rating,
      difficulty_grade_id: grade,
      comment: 'upstream',
      created_at: createdAt,
    },
  }) as unknown as PowerSyncOp;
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
    await sync({ op: 'REMOVE', object_id: 'provider-1', object_type: 'climb_ratings' } as PowerSyncOp);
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
    const older = put('2024-02-01T00:00:00Z', 4, 18);
    const stars = {
      ...older,
      object_id: 'provider-2',
      data: { ...older.data, climb_rating_uuid: 'provider-2' },
    } as PowerSyncOp;
    await db.transaction((tx) => applyClimbRatings(tx, key.userId, [grade, stars], new Map(), () => {}));
    expect(await current()).toMatchObject({
      rating: 4,
      difficulty: 24,
      kilterId: 'provider-1',
      ratingUpdatedAt: new Date('2024-02-01'),
    });
    const middle = put('2024-02-15T00:00:00Z', 5, 21);
    await sync({
      ...middle,
      object_id: 'provider-2',
      data: { ...middle.data, climb_rating_uuid: 'provider-2' },
    } as PowerSyncOp);
    expect(await current()).toMatchObject({ rating: 5, difficulty: 24, kilterId: 'provider-1' });
    await sync(put('2024-04-01T00:00:00Z', 0, 24));
    expect(await current()).toMatchObject({ rating: null, difficulty: 24, ratingUpdatedAt: new Date('2024-04-01') });
    await sync(stars);
    expect((await current()).rating).toBeNull();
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
