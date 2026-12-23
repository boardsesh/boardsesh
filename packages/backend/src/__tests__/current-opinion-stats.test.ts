import { beforeAll, afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import {
  protectGradeBaseline,
  recordGradeGuardSeen,
  rebuildOpinionStats,
  recomputeClimbStats,
  recomputeClimbStatsBulk,
  rowsOf,
  upsertClimbOpinion,
} from '@boardsesh/db/queries';
import { setupWorkerDatabase } from './worker-db';
import { db } from '../db/client';

const key = { boardType: 'spray', climbUuid: 'unique-spray-vote', angle: 40 };
const userId = 'user-123';
const other = 'stats-vote-user';
async function read() {
  return rowsOf<Record<string, unknown>>(
    await db.execute(sql`SELECT
   ascensionist_count::int AS sends,fa_username,quality_average AS stars,display_difficulty AS grade,
   difficulty_average AS difficulty, upstream_quality_average AS upstream,
   boardsesh_quality_sum AS star_sum, boardsesh_quality_count::int AS voters,
   boardsesh_difficulty_sum AS grade_sum, boardsesh_difficulty_count::int AS graders
   FROM board_climb_stats WHERE climb_uuid=${key.climbUuid} AND angle=40`),
  )[0];
}
describe('current opinions drive climb stats', () => {
  beforeAll(async () => {
    await setupWorkerDatabase();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const table of ['board_climb_ratings', 'board_climb_stats', 'boardsesh_ticks']) {
      await db.execute(sql`DELETE FROM ${sql.identifier(table)} WHERE climb_uuid=${key.climbUuid}`);
    }
    await db.execute(sql`DELETE FROM board_climbs WHERE uuid=${key.climbUuid}`);
    await db.execute(sql`DELETE FROM users WHERE id=${other}`);
  });
  async function setup(owned = true) {
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'read');
    await db.execute(
      sql`INSERT INTO users(id,email,name,created_at,updated_at) VALUES (${other},'stats-vote@example.org','Test',now(),now()) ON CONFLICT DO NOTHING`,
    );
    await db.execute(sql`INSERT INTO board_climbs(uuid,board_type,user_id,layout_id,setter_username,name,description,frames,is_listed)
   VALUES (${key.climbUuid},${owned ? 'spray' : 'kilter'},${owned ? userId : null},1,'test','Test','','p1r1',true)`);
  }
  it('previews without changing stats and applies the same keys, including a withdrawn rating', async () => {
    await setup();
    await db.transaction(async (tx) => {
      await recordGradeGuardSeen(tx);
      await protectGradeBaseline(tx);
      await upsertClimbOpinion(tx, { ...key, userId, rating: 3, difficulty: 21, status: 'attempt' });
      const preview = await rebuildOpinionStats(tx);
      expect(preview).toContainEqual(
        expect.objectContaining({ board: 'spray', angle: 40, newGrades: 1, changedStars: 1 }),
      );
      const inside = rowsOf(await tx.execute(sql`SELECT 1 FROM board_climb_stats WHERE climb_uuid=${key.climbUuid}`));
      expect(inside).toHaveLength(0);
      await expect(rebuildOpinionStats(tx, true)).rejects.toThrow(/finish the climb opinion backfill/i);
      await tx.execute(sql`UPDATE board_shared_syncs SET metadata='{"historyLoaded":true}'
        WHERE table_name='__local_climb_opinion_baseline__'`);
      expect(await rebuildOpinionStats(tx, true)).toEqual(preview);
      await upsertClimbOpinion(tx, { ...key, userId, rating: null });
      expect(await rebuildOpinionStats(tx, true)).toContainEqual(
        // Both paths now see no stars. Only the current path sees the attempt grade.
        expect.objectContaining({ board: 'spray', angle: 40, changedStars: 0, newGrades: 1 }),
      );
      await tx.execute(sql`DELETE FROM board_shared_syncs WHERE table_name='__local_climb_opinion_baseline__'`);
    });
    expect(await read()).toMatchObject({ stars: null, grade: 21, sends: 0 });
  });
  for (const bulk of [false, true]) {
    it(`counts an attempt before any sends and keeps one vote through repeats (bulk ${bulk})`, async () => {
      await setup();
      const recompute = () =>
        bulk ? recomputeClimbStatsBulk(db, [key]) : recomputeClimbStats(db, key.boardType, key.climbUuid, key.angle);
      await db.execute(sql`INSERT INTO boardsesh_ticks(uuid,board_type,climb_uuid,angle,user_id,status,quality,difficulty,climbed_at)
     VALUES ('first-attempt','spray',${key.climbUuid},40,${userId},'attempt',4,20,now())`);
      await upsertClimbOpinion(db, { ...key, userId, rating: 4, difficulty: 20, status: 'attempt' });
      await recompute();
      expect(await read()).toMatchObject({ sends: 0, fa_username: null, stars: 4, grade: 20 });
      await db.execute(sql`INSERT INTO boardsesh_ticks(uuid,board_type,climb_uuid,angle,user_id,status,quality,difficulty,climbed_at)
      SELECT 'repeat-'||n,'spray',${key.climbUuid},40,${userId},'send',1,17,now() FROM generate_series(1,10) n`);
      await upsertClimbOpinion(db, { ...key, userId: other, rating: 2, difficulty: 24, status: 'attempt' });
      await recompute();
      const result = await read();
      expect(result).toMatchObject({
        sends: 1,
        stars: 3,
        grade: 22,
        star_sum: 6,
        voters: 2,
        grade_sum: 44,
        graders: 2,
      });
      expect(result.fa_username).not.toBeNull();
      await upsertClimbOpinion(db, { ...key, userId, rating: null, difficulty: null });
      await recompute();
      expect(await read()).toMatchObject({ sends: 1, stars: 2, grade: 24 });
      await upsertClimbOpinion(db, { ...key, userId: other, rating: null, difficulty: null });
      await recompute();
      expect(await read()).toMatchObject({
        sends: 1,
        stars: null,
        grade: null,
        star_sum: null,
        voters: null,
        grade_sum: null,
        graders: null,
      });
    });
    it(`keeps imported fields private and counts native fields independently (bulk ${bulk})`, async () => {
      await setup();
      const recompute = () =>
        bulk ? recomputeClimbStatsBulk(db, [key]) : recomputeClimbStats(db, key.boardType, key.climbUuid, key.angle);
      const imported = { ...key, origin: 'aurora_pull' as const, decidedAt: new Date('2025-01-01') };
      await upsertClimbOpinion(db, { ...imported, userId, rating: 2, difficulty: 12 });
      await upsertClimbOpinion(db, { ...imported, userId: other, rating: 3, difficulty: 14 });
      await recompute();
      expect(await read()).toBeUndefined();
      await upsertClimbOpinion(db, { ...key, userId, rating: 5, status: 'attempt' });
      await upsertClimbOpinion(db, { ...key, userId: other, difficulty: 22, status: 'attempt' });
      await recompute();
      expect(await read()).toMatchObject({
        sends: 0,
        stars: 5,
        grade: 22,
        star_sum: 5,
        voters: 1,
        grade_sum: 22,
        graders: 1,
      });
      await upsertClimbOpinion(db, { ...key, userId, rating: null });
      await recompute();
      expect(await read()).toMatchObject({
        stars: null,
        star_sum: null,
        voters: null,
        grade: 22,
        grade_sum: 22,
        graders: 1,
      });
      vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'write');
      await recompute();
      expect(await read()).toMatchObject({ grade: null, grade_sum: null, graders: null });
    });
  }
  it('keeps manufacturer grades and excludes upstream copies from the blend', async () => {
    await setup(false);
    const catalog = { ...key, boardType: 'kilter' };
    await db.execute(sql`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,display_difficulty,difficulty_average,upstream_ascensionist_count,upstream_quality_average)
     VALUES ('kilter',${key.climbUuid},40,19,19,100,2)`);
    await upsertClimbOpinion(db, { ...catalog, userId, rating: 4, difficulty: 23, status: 'attempt' });
    await upsertClimbOpinion(db, {
      ...catalog,
      userId: other,
      rating: 1,
      difficulty: 26,
      status: 'send',
      origin: 'aurora_pull',
      decidedAt: new Date(),
    });
    await recomputeClimbStatsBulk(db, [catalog]);
    expect(await read()).toMatchObject({
      grade: 19,
      difficulty: 19,
      grade_sum: 23,
      graders: 1,
      stars: 3.4,
      upstream: 2,
      star_sum: 4,
      voters: 1,
      sends: 100,
    });
  });
});
