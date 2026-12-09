import { afterAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, like } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '@boardsesh/db/schema';
import { withSerialPlan } from '@boardsesh/db/queries';
import { db } from '../db/client';
import {
  buildBoardLevelBestSendQuery,
  buildBoardLevelRecentSendsQuery,
  resolveBoardLevel,
} from '../graphql/resolvers/playlists/helpers/board-level';

const PREFIX = 'board-level-reader-';
const OWNER = `${PREFIX}owner`;
const OTHER = `${PREFIX}other`;
const BOARD = { boardType: 'kilter', layoutId: 1 };
const NOW = new Date('2026-12-09T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

type SendFixture = {
  name: string;
  userId?: string;
  boardType?: string;
  layoutId?: number;
  angle?: number;
  setAngle?: number | null;
  grade?: number | null;
  localGrade?: number | null;
  confidence?: string;
  catalogDifficulty?: number;
  benchmarkDifficulty?: number;
  personalDifficulty?: number;
  status?: 'flash' | 'send' | 'attempt';
  climbedAt?: string;
  origin?: 'native' | 'aurora_pull' | 'json_import' | 'moonboard_import';
  alias?: boolean;
  isMirror?: boolean;
  private?: boolean;
};

async function insertSend(fixture: SendFixture): Promise<void> {
  const boardType = fixture.boardType ?? BOARD.boardType;
  const angle = fixture.angle ?? 40;
  const climbUuid = `${PREFIX}climb-${fixture.name}`;
  const tickUuid = `${PREFIX}tick-${fixture.name}`;
  await db.insert(schema.boardClimbs).values({
    uuid: climbUuid,
    boardType,
    layoutId: fixture.layoutId ?? BOARD.layoutId,
    angle: fixture.setAngle === undefined ? angle : fixture.setAngle,
    name: fixture.name,
    frames: 'p1r1',
    isListed: true,
    isDraft: false,
  });
  if (fixture.grade !== undefined || fixture.localGrade !== undefined || fixture.confidence !== undefined) {
    await db.insert(schema.boardClimbGrades).values({
      boardType,
      climbUuid,
      angle,
      localGrade: fixture.localGrade ?? fixture.grade,
      universalGrade: fixture.grade,
      confidence: fixture.confidence ?? 'confirmed',
      modelVersion: 'board-level-test',
      coeffVersion: 'board-level-test',
    });
  }
  if (fixture.catalogDifficulty !== undefined || fixture.benchmarkDifficulty !== undefined) {
    await db.insert(schema.boardClimbStats).values({
      boardType,
      climbUuid,
      angle,
      displayDifficulty: fixture.catalogDifficulty,
      benchmarkDifficulty: fixture.benchmarkDifficulty,
    });
  }
  const aliasUuid = `${PREFIX}alias-${fixture.name}`;
  if (fixture.alias) {
    await db.insert(schema.boardClimbAliases).values({
      boardType,
      aliasUuid,
      canonicalUuid: climbUuid,
      source: 'board-level-test',
    });
  }
  await db.insert(schema.boardseshTicks).values({
    uuid: tickUuid,
    userId: fixture.userId ?? OWNER,
    boardType,
    climbUuid: fixture.alias ? aliasUuid : climbUuid,
    angle,
    status: fixture.status ?? 'send',
    difficulty: fixture.personalDifficulty,
    climbedAt: fixture.climbedAt ?? daysAgo(1),
    createdAt: NOW.toISOString(),
    origin: fixture.origin ?? 'native',
    isMirror: fixture.isMirror ?? false,
  });
  if (fixture.private) {
    await db.insert(schema.contentPrivacy).values({
      entityType: 'tick',
      entityId: tickUuid,
      ownerId: fixture.userId ?? OWNER,
      audience: 'only_me',
    });
  }
}

async function clearFixture(): Promise<void> {
  await db.delete(schema.contentPrivacy).where(like(schema.contentPrivacy.entityId, `${PREFIX}%`));
  await db.delete(schema.boardseshTicks).where(like(schema.boardseshTicks.uuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbGrades).where(like(schema.boardClimbGrades.climbUuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbStats).where(like(schema.boardClimbStats.climbUuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbs).where(like(schema.boardClimbs.uuid, `${PREFIX}%`));
  await db.delete(schema.users).where(like(schema.users.id, `${PREFIX}%`));
}

beforeEach(async () => {
  await clearFixture();
  await db.insert(schema.users).values([OWNER, OTHER].map((id) => ({ id, email: `${id}@test.com`, name: id })));
});

afterAll(clearFixture);

const resolve = (board = BOARD) => withSerialPlan(db, (executor) => resolveBoardLevel(OWNER, board, executor, NOW));

describe('board-level logbook reader', () => {
  it('uses trusted crowd grades instead of the climber’s own difficulty', async () => {
    await insertSend({ name: 'own-grade', grade: 20, personalDifficulty: 30 });
    expect(await resolve()).toMatchObject({
      source: 'best_send',
      minDifficultyId: 16,
      maxDifficultyId: 22,
      bestDifficultyId: 20,
    });
  });

  it('keeps other layouts, other board types and other climbers out', async () => {
    await insertSend({ name: 'own-layout', grade: 18 });
    await insertSend({ name: 'other-layout', layoutId: 2, grade: 30 });
    await insertSend({ name: 'other-type', boardType: 'tension', grade: 31 });
    await insertSend({ name: 'other-owner', userId: OTHER, grade: 32 });
    expect(await resolve()).toMatchObject({ bestDifficultyId: 18 });
    expect(await resolve({ boardType: 'moonboard', layoutId: 1 })).toBeNull();
  });

  it('resolves an alias before reading its layout and angle-specific grade', async () => {
    await insertSend({ name: 'alias', alias: true, angle: 50, grade: 22 });
    expect(await resolve()).toMatchObject({ source: 'best_send', bestDifficultyId: 22 });
  });

  it('never borrows a trusted grade from another angle of the climb', async () => {
    await insertSend({ name: 'different-angle', angle: 40, grade: 22 });
    await db
      .update(schema.boardClimbGrades)
      .set({ angle: 50 })
      .where(eq(schema.boardClimbGrades.climbUuid, `${PREFIX}climb-different-angle`));
    expect(await resolve()).toBeNull();
  });

  it('accepts a provisional local grade when no universal grade exists', async () => {
    await insertSend({ name: 'local', grade: null, localGrade: 18, confidence: 'provisional' });
    expect(await resolve()).toMatchObject({ bestDifficultyId: 18 });
  });

  it('prefers the universal grade over a differing local grade', async () => {
    await insertSend({ name: 'universal', grade: 20, localGrade: 24 });
    expect(await resolve()).toMatchObject({ bestDifficultyId: 20 });
  });

  it('rejects untrusted tiers, ungraded sends, attempts and future sends', async () => {
    for (const confidence of ['setter_only', 'cross_angle_estimate', 'moonboard_angle_estimate', 'unknown']) {
      await insertSend({ name: confidence, grade: 28, confidence });
    }
    await insertSend({ name: 'personal-only', personalDifficulty: 30, catalogDifficulty: 30 });
    await insertSend({ name: 'attempt', grade: 30, status: 'attempt' });
    await insertSend({ name: 'future', grade: 30, climbedAt: daysAgo(-1) });
    expect(await resolve()).toBeNull();
  });

  it('rejects NaN and infinite model grades before the all-time maximum', async () => {
    await insertSend({ name: 'valid', grade: 18 });
    await insertSend({ name: 'nan', grade: Number.NaN });
    await insertSend({ name: 'infinity', grade: Number.POSITIVE_INFINITY });
    expect(await resolve()).toMatchObject({ bestDifficultyId: 18 });
  });

  it('includes the owner’s private and mirrored sends', async () => {
    await insertSend({ name: 'private-mirror', grade: 20, private: true, isMirror: true });
    expect(await resolve()).toMatchObject({ source: 'best_send', bestDifficultyId: 20 });
  });

  it('builds the usual range from climbed dates and includes imports', async () => {
    for (let sendIndex = 0; sendIndex < 12; sendIndex += 1) {
      const dayIndex = Math.floor(sendIndex / 4);
      await insertSend({
        name: `recent-${sendIndex}`,
        grade: [18, 20, 22][dayIndex],
        climbedAt: daysAgo(dayIndex + 1),
        origin: 'json_import',
      });
    }
    // This send was imported today but happened outside the usual-range window.
    await insertSend({ name: 'old-import', grade: 28, origin: 'json_import', climbedAt: daysAgo(100) });
    expect(await resolve()).toMatchObject({
      source: 'usual_range',
      minDifficultyId: 18,
      maxDifficultyId: 22,
      bestDifficultyId: 28,
    });
  });

  it('uses an all-time trusted send when no recent range exists', async () => {
    await insertSend({ name: 'old-send', grade: 22, climbedAt: daysAgo(365) });
    expect(await resolve()).toMatchObject({
      source: 'best_send',
      minDifficultyId: 18,
      maxDifficultyId: 23,
      bestDifficultyId: 22,
    });
  });

  it('keeps UTC climbing days intact on a server in Australia/Sydney', async () => {
    const dates = ['2026-12-07T23:30:00Z', '2026-12-08T23:30:00Z', '2026-12-09T00:30:00Z'];
    for (let sendIndex = 0; sendIndex < 12; sendIndex += 1) {
      const dayIndex = Math.floor(sendIndex / 4);
      await insertSend({ name: `utc-${sendIndex}`, grade: [18, 20, 22][dayIndex], climbedAt: dates[dayIndex] });
    }
    vi.stubEnv('TZ', 'Australia/Sydney');
    try {
      expect(new Date('2026-12-09T00:30:00Z').getHours()).toBe(11);
      expect(await resolve()).toMatchObject({
        source: 'usual_range',
        minDifficultyId: 18,
        maxDifficultyId: 22,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('uses a MoonBoard benchmark’s catalogue grade only at its set angle', async () => {
    await insertSend({
      name: 'moon-benchmark',
      boardType: 'moonboard',
      layoutId: 2,
      setAngle: 40,
      angle: 40,
      catalogDifficulty: 16,
      benchmarkDifficulty: 16,
      personalDifficulty: 30,
    });
    await insertSend({
      name: 'moon-wrong-angle',
      boardType: 'moonboard',
      layoutId: 2,
      setAngle: 25,
      angle: 40,
      catalogDifficulty: 30,
      benchmarkDifficulty: 30,
    });
    expect(await resolve({ boardType: 'moonboard', layoutId: 2 })).toMatchObject({
      bestDifficultyId: 16,
      minDifficultyId: 10,
      maxDifficultyId: 17,
    });
  });

  it('refuses a MoonBoard non-benchmark or nonfinite benchmark marker', async () => {
    await insertSend({ name: 'moon-ordinary', boardType: 'moonboard', catalogDifficulty: 22 });
    await insertSend({
      name: 'moon-nan-benchmark',
      boardType: 'moonboard',
      catalogDifficulty: 22,
      benchmarkDifficulty: Number.NaN,
    });
    await insertSend({
      name: 'moon-infinite-benchmark',
      boardType: 'moonboard',
      catalogDifficulty: 22,
      benchmarkDifficulty: Number.POSITIVE_INFINITY,
    });
    expect(await resolve({ boardType: 'moonboard', layoutId: 1 })).toBeNull();
  });
});

describe('board-level SQL bounds', () => {
  it('bounds recent rows before aggregation and keeps the all-time fallback separate', () => {
    const dialect = new PgDialect();
    const recent = dialect.sqlToQuery(buildBoardLevelRecentSendsQuery(OWNER, BOARD, NOW));
    const best = dialect.sqlToQuery(buildBoardLevelBestSendQuery(OWNER, BOARD, NOW));
    expect(recent.params).toContain(daysAgo(90));
    expect(best.params).not.toContain(daysAgo(90));
    expect(best.sql).toContain('max(');
    for (const query of [recent.sql, best.sql]) {
      expect(query).not.toContain('"boardsesh_ticks"."difficulty"');
      expect(query).toContain('"board_climbs"."layout_id"');
      expect(query).toContain('"board_climb_aliases"');
    }
  });
});
