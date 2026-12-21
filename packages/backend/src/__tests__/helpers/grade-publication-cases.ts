import { expect, it } from 'vite-plus/test';
import { eq, inArray, sql } from 'drizzle-orm';
import { runRefreshClimbGrades, type JobDatabase, type JobTransact } from '@boardsesh/db/jobs';
import { protectGradeBaseline, recordGradeGuardSeen } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { KILTER_CLIMBS } from './batch-job-fixture';

const silentLog = { info: () => {}, warn: () => {} };

// Run in the batch suite with its seeded climbs and benchmark holdout stub.
// Successful publication populates the shared fixture for the MoonBoard cases.
export function registerGradePublicationCases() {
  it.each(['before computation', 'before publication'])('refresh-climb-grades holds when prepared %s', async (when) => {
    const grades = () =>
      db
        .select()
        .from(dbSchema.boardClimbGrades)
        .where(inArray(dbSchema.boardClimbGrades.climbUuid, KILTER_CLIMBS))
        .orderBy(dbSchema.boardClimbGrades.climbUuid, dbSchema.boardClimbGrades.angle);
    const before = await grades();
    const coefficientsBefore = await db.$count(dbSchema.boardGradeCoefficients);
    await recordGradeGuardSeen(db);
    try {
      if (when === 'before computation') {
        await protectGradeBaseline(db);
      }
      let batches = 0;
      const result = await runRefreshClimbGrades({
        db,
        signal: new AbortController().signal,
        log: silentLog,
        transact: async (callback) => {
          batches++;
          await protectGradeBaseline(db);
          return db.transaction((tx) => callback(tx));
        },
        refit: true,
        dryRun: false,
        validateOnly: false,
        allowEmptyBacktest: true,
        publishCrossAngleEstimates: false,
      });
      expect(result).toMatchObject({ mode: 'held', published: [] });
      expect(batches).toBe(when === 'before computation' ? 0 : 1);
      expect(await grades()).toEqual(before);
      expect(await db.$count(dbSchema.boardGradeCoefficients)).toBe(coefficientsBefore);
    } finally {
      await db.execute(sql`DELETE FROM board_shared_syncs WHERE board_type='boardsesh'
        AND table_name IN ('__local_climb_opinion_baseline__','__local_grade_guard_seen__')`);
    }
  });

  it('refresh-climb-grades publishes coefficients, gates and grades in one batch', async () => {
    const database: JobDatabase = db;
    const gateRunsBefore = await db.$count(
      dbSchema.boardGradeCoefficients,
      eq(dbSchema.boardGradeCoefficients.kind, 'gate_results'),
    );
    const transacts = { calls: 0 };
    const transact: JobTransact = (callback) => {
      transacts.calls += 1;
      return database.transaction((transaction) => callback(transaction));
    };
    const result = await runRefreshClimbGrades({
      db: database,
      signal: new AbortController().signal,
      transact,
      log: silentLog,
      refit: false,
      dryRun: false,
      validateOnly: false,
      allowEmptyBacktest: true,
      publishCrossAngleEstimates: false,
    });
    expect(result.mode).toBe('published');
    expect(
      await db.$count(dbSchema.boardSharedSyncs, eq(dbSchema.boardSharedSyncs.tableName, '__local_grade_guard_seen__')),
    ).toBe(1);
    // The publish is the only fenced batch; the honesty report is a plain read.
    expect(transacts.calls).toBe(1);
    const grades = await db
      .select()
      .from(dbSchema.boardClimbGrades)
      .where(inArray(dbSchema.boardClimbGrades.climbUuid, KILTER_CLIMBS));
    expect(grades).toHaveLength(KILTER_CLIMBS.length);
    expect(
      await db.$count(dbSchema.boardGradeCoefficients, eq(dbSchema.boardGradeCoefficients.kind, 'gate_results')),
    ).toBe(gateRunsBefore + 1);
  });
}
