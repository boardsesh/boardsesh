import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { upsertClimbOpinion } from '@boardsesh/db/queries';
import { boardseshTicks } from '@boardsesh/db/schema';
import { saveTickOpinion } from '../graphql/resolvers/ticks/climb-opinion-writes';
import { effectiveQualityAtLeastCondition } from '../graphql/resolvers/shared/sql-expressions';
import { and, eq, sql } from 'drizzle-orm';
import type { ConnectionContext, SaveTickInput, Tick } from '@boardsesh/shared-schema';
import { setupWorkerDatabase } from './worker-db';
import { db } from '../db/client';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { recomputeClimbStatsNow } from '../graphql/resolvers/ticks/debounced-climb-stats-publisher';
import { tickQueries } from '../graphql/resolvers/ticks/queries';
import * as inferredSessions from '@boardsesh/db/queries/sessions/inferred';
import { syncQueries } from '../graphql/resolvers/sync/queries';

vi.mock('../utils/rate-limiter', () => ({ checkRateLimit: vi.fn(), resetAllRateLimits: vi.fn() }));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => undefined),
}));
vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));
vi.mock('../services/analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

const userId = 'tick-opinion-user';
const owner: ConnectionContext = { connectionId: 'tick-opinion-conn', isAuthenticated: true, userId };
const route = { boardType: 'moonboard', climbUuid: 'OPINION-CLIMB', angle: 40 };
const retired = 'OPINION-RETIRED';
const intermediate = 'OPINION-INTERMEDIATE';
const first = '2025-02-14T12:00:00.000Z';
const second = '2025-02-15T12:00:00.000Z';
const third = '2025-02-16T12:00:00.000Z';

function save(fields: Partial<SaveTickInput>) {
  const input: SaveTickInput = {
    ...route,
    isMirror: false,
    status: 'attempt',
    attemptCount: 3,
    isBenchmark: false,
    comment: '',
    climbedAt: first,
    ...fields,
  };
  return tickMutations.saveTick(undefined, { input }, owner) as Promise<Tick>;
}

function edit(uuid: string, input: Partial<SaveTickInput>) {
  return tickMutations.updateTick(undefined, { uuid, input }, owner) as Promise<Tick>;
}

const read = (angle = route.angle, ctx = owner) => tickQueries.getMyClimbOpinion(undefined, { ...route, angle }, ctx);
const remove = (uuid: string) => tickMutations.deleteTick(undefined, { uuid }, owner);

describe('one current opinion per climber, climb and angle', () => {
  beforeAll(async () => {
    await setupWorkerDatabase();
    await db.execute(sql`
      INSERT INTO users (id, email, name, created_at, updated_at)
      VALUES (${userId}, 'opinion@test.com', 'Opinion', now(), now()) ON CONFLICT (id) DO NOTHING
    `);
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, description, frames, is_listed)
      VALUES (${route.climbUuid}, ${route.boardType}, 1, 'setter', 'Opinion', '', 'p1r1', true),
        (${retired}, ${route.boardType}, 1, 'setter', 'Oldest', '', 'p1r1', true),
        (${intermediate}, ${route.boardType}, 1, 'setter', 'Retired', '', 'p1r1', true)
      ON CONFLICT (uuid) DO NOTHING
    `);
  });

  beforeEach(() => {
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'read');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await db.execute(sql`DELETE FROM boardsesh_ticks WHERE user_id = ${userId}`);
    await db.execute(sql`DELETE FROM board_climb_ratings WHERE user_id = ${userId}`);
  });

  afterAll(async () => {
    await db.execute(
      sql`DELETE FROM board_climb_aliases WHERE board_type = ${route.boardType} AND alias_uuid IN (${retired}, ${intermediate})`,
    );
    await db.execute(sql`DELETE FROM board_climbs WHERE uuid IN (${route.climbUuid}, ${intermediate}, ${retired})`);
    await db.execute(sql`DELETE FROM users WHERE id = ${userId}`);
  });

  it('includes attempts immediately, separates angles and owners, and retains tick history', async () => {
    const vote = { quality: 3, difficulty: 17 };
    await save({ ...vote, qualityEdited: true, difficultyEdited: true, opinionAt: first });
    expect(await read()).toEqual({
      ...route,
      ...vote,
      ratingUpdatedAt: first,
      difficultyUpdatedAt: first,
      updatedAt: expect.any(String),
    });
    expect(await read(25)).toMatchObject({ angle: 25, quality: null, difficulty: null });
    const other = { ...owner, userId: 'other' };
    const emptyClocks = { ratingUpdatedAt: null, difficultyUpdatedAt: null, updatedAt: null };
    const emptyOpinion = { ...emptyClocks, quality: null, difficulty: null };
    expect(await read(40, other)).toEqual({ ...route, ...emptyOpinion });
    const unknown = { ...route, climbUuid: 'UNKNOWN-CLIMB' };
    expect(await tickQueries.getMyClimbOpinion(undefined, unknown, other)).toEqual({ ...unknown, ...emptyOpinion });
    await expect(read(40, { ...owner, isAuthenticated: false, userId: undefined })).rejects.toThrow();

    await save({
      quality: 5,
      difficulty: 16,
      qualityEdited: true,
      difficultyEdited: false,
      opinionAt: second,
      status: 'send',
      climbedAt: second,
      isMirror: true,
    });
    const currentOpinion = { quality: 5, difficulty: 17 };
    expect(await read()).toMatchObject({ ...currentOpinion, ratingUpdatedAt: second, difficultyUpdatedAt: first });
    const logbook = await tickQueries.ticks(undefined, { input: { boardType: route.boardType } }, owner);
    expect(logbook).toMatchObject([
      { quality: 5, difficulty: 16, currentOpinion },
      { quality: 3, difficulty: 17, currentOpinion },
    ]);
  });

  it('rolls back the new tick and both decisions if a later step in the transaction fails', async () => {
    const original = await save({ quality: 3, difficulty: 17 });
    const reconciliation = vi
      .spyOn(inferredSessions, 'reconcileInferredSessions')
      .mockRejectedValueOnce(new Error('session assignment failed'));
    try {
      await expect(
        save({ quality: 5, difficulty: null, qualityEdited: true, difficultyEdited: true, opinionAt: second }),
      ).rejects.toThrow('session assignment failed');
    } finally {
      reconciliation.mockRestore();
    }
    expect(await read()).toMatchObject({
      quality: 3,
      difficulty: 17,
      ratingUpdatedAt: first,
      difficultyUpdatedAt: first,
    });
    const ticks = await tickQueries.ticks(undefined, { input: { boardType: route.boardType } }, owner);
    expect(ticks).toMatchObject([{ uuid: original.uuid, quality: 3, difficulty: 17 }]);
  });

  it('updates only explicitly changed votes on older ticks, including withdrawals', async () => {
    const old = await save({ quality: 1, difficulty: 15 });
    await save({ quality: 4, difficulty: 18, climbedAt: second });
    await edit(old.uuid, { quality: 1, difficulty: 15, comment: 'Legacy edit' });
    expect(await read()).toMatchObject({ quality: 4, difficulty: 18 });
    await edit(old.uuid, {
      quality: 1,
      qualityEdited: true,
      difficulty: 15,
      difficultyEdited: false,
      opinionAt: third,
    });
    expect(await read()).toMatchObject({ quality: 1, difficulty: 18, difficultyUpdatedAt: second });
    await edit(old.uuid, { difficulty: null, difficultyEdited: true, opinionAt: third });
    expect(await read()).toMatchObject({ quality: 1, difficulty: null, difficultyUpdatedAt: third });
    await edit(old.uuid, { quality: null, qualityEdited: true });
    expect(await read()).toMatchObject({ quality: null, difficulty: null });
  });

  it('keeps a newer move and snapshot when another device replays an unrelated note', async () => {
    const snapshot = { quality: 1, difficulty: 15 };
    const old = await save(snapshot);
    const later = { angle: 25, quality: 4, difficulty: 20, opinionAt: third };
    await edit(old.uuid, { ...later, qualityEdited: true, difficultyEdited: true });
    const stale = { ...snapshot, difficultyEdited: true, opinionAngle: 40 };
    await expect(edit(old.uuid, stale)).rejects.toThrow('another angle');
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', '');
    await expect(edit(old.uuid, stale)).rejects.toThrow('another angle');
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'read');
    const note = { ...snapshot, comment: 'Note', opinionAt: second };
    const tick = await edit(old.uuid, { ...note, qualityEdited: false, difficultyEdited: false });
    expect(tick).toMatchObject({ angle: 25, quality: 4, difficulty: 20, comment: 'Note' });
    expect(await read(25)).toMatchObject({ quality: 4, difficulty: 20 });
  });

  it('ignores repeated saves and late offline choices independently for each field', async () => {
    const uuid = randomUUID();
    await save({ uuid, quality: 3, difficulty: 17, climbedAt: first });
    await save({ quality: null, difficulty: null, climbedAt: second });
    expect(await read()).toMatchObject({ quality: 3, difficulty: 17 });
    await save({ quality: null, qualityEdited: true, opinionAt: third });
    await save({ quality: 5, difficulty: 19, qualityEdited: true, difficultyEdited: true, opinionAt: second });
    await save({ uuid, quality: 4, difficulty: 21, qualityEdited: true, difficultyEdited: true });
    expect(await read()).toMatchObject({
      quality: null,
      difficulty: 19,
      ratingUpdatedAt: third,
      difficultyUpdatedAt: second,
    });
  });

  it('withdraws after the final logical tick, even when another tick supplied the opinion', async () => {
    const attempt = await save({ quality: 3, difficulty: 17 });
    const send = await save({ status: 'send', climbedAt: second });
    await remove(attempt.uuid);
    expect(await read()).toMatchObject({ quality: 3, difficulty: 17 });
    await remove(send.uuid);
    expect(await read()).toMatchObject({ quality: null, difficulty: null });
    // An old replay cannot restore the withdrawn opinion.
    await save({ quality: 5, difficulty: 20, climbedAt: first });
    expect(await read()).toMatchObject({ quality: null, difficulty: null });
    // A newer offline send must survive a delete delivered in the same drain.
    await save({
      quality: 5,
      difficulty: 20,
      climbedAt: third,
      opinionAt: third,
      qualityEdited: true,
      difficultyEdited: true,
    });
    expect(await read()).toMatchObject({ quality: 5, difficulty: 20 });
  });

  async function saveRetiredTick() {
    const old = await save({ quality: 2, difficulty: 17 });
    await db.execute(sql`
      INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES (${route.boardType}, ${retired}, ${intermediate}, 'moonboard-angle-dedup'),
        (${route.boardType}, ${intermediate}, ${route.climbUuid}, 'moonboard-angle-dedup')
      ON CONFLICT (board_type, alias_uuid) DO UPDATE SET canonical_uuid = excluded.canonical_uuid
    `);
    await db.execute(sql`UPDATE boardsesh_ticks SET climb_uuid = ${retired} WHERE uuid = ${old.uuid}`);
    return old;
  }

  it('allows deletion of an existing tick even when its aliases now form a loop', async () => {
    const old = await saveRetiredTick();
    await db.execute(sql`UPDATE board_climb_aliases SET canonical_uuid = ${retired}
      WHERE board_type = 'moonboard' AND alias_uuid = ${intermediate}`);
    await remove(old.uuid);
    expect(await db.select().from(boardseshTicks).where(eq(boardseshTicks.uuid, old.uuid))).toEqual([]);
    expect(recomputeClimbStatsNow).toHaveBeenCalledWith(route.boardType, retired, route.angle);
  });

  it('withdraws a vote when its only tick uses a twice-retired ID', async () => {
    const old = await saveRetiredTick();
    await remove(old.uuid);
    expect(await read()).toMatchObject({ quality: null, difficulty: null });
  });

  it('keeps a shared vote until the last of the canonical and retired ticks is gone', async () => {
    const old = await saveRetiredTick();
    const canonical = await save({ climbedAt: second });
    // The sync cutoff uses the database clock. A tick stamped by the app
    // can land just ahead of it, even with the stability window set to zero.
    await vi.waitFor(async () => {
      const pulled = await syncQueries.syncTicks(undefined, { limit: 10 }, owner);
      expect(pulled.documents).toMatchObject([{ climb_uuid: route.climbUuid }, { climb_uuid: route.climbUuid }]);
    });
    expect(await tickQueries.getMyClimbOpinion(undefined, { ...route, climbUuid: retired }, owner)).toMatchObject(
      route,
    );
    for (const climbUuid of [route.climbUuid, intermediate, retired]) {
      const log = await tickQueries.ticks(
        undefined,
        { input: { boardType: route.boardType, climbUuids: [climbUuid] } },
        owner,
      );
      expect(log).toMatchObject([
        { ...route, uuid: canonical.uuid },
        { ...route, uuid: old.uuid, currentOpinion: { ...route, quality: 2, difficulty: 17 } },
      ]);
    }
    await edit(old.uuid, { quality: 5, qualityEdited: true, opinionAt: third });
    expect(recomputeClimbStatsNow).toHaveBeenCalledWith(route.boardType, retired, route.angle);
    expect(recomputeClimbStatsNow).toHaveBeenCalledWith(route.boardType, route.climbUuid, route.angle);
    expect(await read()).toMatchObject({ quality: 5, difficulty: 17 });
    await remove(canonical.uuid);
    expect(await read()).toMatchObject({ quality: 5, difficulty: 17 });
    await edit(old.uuid, { angle: 25, difficulty: 20, difficultyEdited: true });
    expect(await read()).toMatchObject({ quality: null, difficulty: null });
    expect(await read(25)).toMatchObject({ quality: null, difficulty: 20 });
    vi.mocked(recomputeClimbStatsNow).mockClear();
    await remove(old.uuid);
    expect(recomputeClimbStatsNow).toHaveBeenCalledWith(route.boardType, retired, 25);
    expect(await read(25)).toMatchObject({ quality: null, difficulty: null });
    expect(recomputeClimbStatsNow).toHaveBeenLastCalledWith(route.boardType, route.climbUuid, 25);
    const page = await syncQueries.syncClimbOpinions(undefined, { limit: 10 }, owner);
    expect(page.documents).toHaveLength(2);
    expect(page.documents).toMatchObject([{ climb_uuid: route.climbUuid }, { climb_uuid: route.climbUuid }]);
  });

  it.each(['write', 'read'])('keeps history and filters separate from later attempts in %s mode', async (mode) => {
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', mode);
    const send = await save({ status: 'send' });
    await save({ quality: 4, climbedAt: second });
    const history = await tickQueries.ticks(undefined, { input: { boardType: route.boardType } }, owner);
    expect(history).toMatchObject([
      { effectiveQuality: 4 },
      {
        uuid: send.uuid,
        quality: null,
        effectiveQuality: null,
        currentOpinion: mode === 'read' ? { quality: 4 } : null,
      },
    ]);
    const visible = await db
      .select({ uuid: boardseshTicks.uuid })
      .from(boardseshTicks)
      .where(and(eq(boardseshTicks.uuid, send.uuid), effectiveQualityAtLeastCondition(4)));
    expect(visible).toEqual([]);
  });

  it.each(['return', 'new'])('keeps a later offline vote at a vacated angle on %s', async (action) => {
    const old = await save({ quality: 2, difficulty: 17 });
    await edit(old.uuid, { angle: 25, opinionAt: second });
    expect(await read()).toMatchObject({
      quality: null,
      difficulty: null,
      ratingUpdatedAt: second,
      difficultyUpdatedAt: second,
    });
    const opinion = {
      angle: 40,
      quality: 5,
      difficulty: 22,
      qualityEdited: true,
      difficultyEdited: true,
      opinionAt: third,
    };
    if (action === 'return') {
      await edit(old.uuid, opinion);
    } else {
      await save({ ...opinion, climbedAt: third });
    }
    expect(await read()).toMatchObject({
      quality: 5,
      difficulty: 22,
      ratingUpdatedAt: third,
      difficultyUpdatedAt: third,
    });
  });

  it('requires a grade on a first spray send or angle move only while ungraded', async () => {
    const spray = { ...route, boardType: 'spray', userId };
    const [attempt] = await db
      .insert(boardseshTicks)
      .values({ ...spray, uuid: randomUUID(), status: 'attempt', attemptCount: 1, climbedAt: first })
      .returning();
    const send = { ...attempt, status: 'send' as const };
    const error = { extensions: { code: 'BAD_USER_INPUT', reason: 'SPRAY_CLIMB_GRADE_REQUIRED' } };
    await expect(db.transaction((tx) => saveTickOpinion(tx, send, {}, attempt))).rejects.toMatchObject(error);
    // An imported personal grade cannot satisfy the public first-send rule.
    await upsertClimbOpinion(db, { ...spray, origin: 'json_import', difficulty: 19, decidedAt: new Date(first) });
    await expect(
      db.transaction((tx) => saveTickOpinion(tx, send, { difficulty: 20, difficultyEdited: false })),
    ).rejects.toMatchObject(error);
    await db.transaction((tx) => saveTickOpinion(tx, attempt, { difficulty: 20, difficultyEdited: true }));
    await db.transaction((tx) => saveTickOpinion(tx, send, {}, attempt));
    const clear = { difficulty: null, difficultyEdited: true };
    await db.transaction((tx) => saveTickOpinion(tx, send, clear, attempt));
    await expect(db.transaction((tx) => saveTickOpinion(tx, send, clear, attempt))).rejects.toMatchObject(error);
    await expect(db.transaction((tx) => saveTickOpinion(tx, { ...send, angle: 25 }, {}, send))).rejects.toMatchObject(
      error,
    );
    await db.transaction((tx) =>
      saveTickOpinion(tx, { ...send, angle: 25 }, { difficulty: 21, difficultyEdited: true }, send),
    );
    await db.update(boardseshTicks).set({ status: 'send' }).where(eq(boardseshTicks.uuid, send.uuid));
    await db.transaction((tx) => saveTickOpinion(tx, send, { difficulty: null, difficultyEdited: true }, send));
    await db.transaction((tx) => saveTickOpinion(tx, { ...send, uuid: randomUUID() }, {}));
  });

  it('does not re-date earlier stars when a rejected send is corrected on another day', async () => {
    await save({ quality: 5, qualityEdited: true, opinionAt: second });
    await save({
      quality: 4,
      qualityEdited: true,
      difficulty: 22,
      difficultyEdited: true,
      opinionAt: third,
      qualityOpinionAt: first,
    });
    expect(await read()).toMatchObject({
      quality: 5,
      ratingUpdatedAt: second,
      difficulty: 22,
      difficultyUpdatedAt: third,
    });
  });

  it('never publishes legacy stars without a verified decision time', async () => {
    await db.execute(sql`
      INSERT INTO board_climb_ratings (board_type, climb_uuid, angle, user_id, rating)
      VALUES (${route.boardType}, ${route.climbUuid}, ${route.angle}, ${userId}, 5)
    `);
    expect(await read()).toMatchObject({ quality: null, ratingUpdatedAt: null });
    const page = await syncQueries.syncClimbOpinions(undefined, { limit: 10 }, owner);
    expect(page.documents).toMatchObject([{ quality: null, rating_updated_at: null }]);
  });

  it('removes a grouped Aurora attempt before counting the remaining ticks', async () => {
    const survivor = randomUUID();
    const twin = randomUUID();
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, attempt_count,
        climbed_at, origin, aurora_type, aurora_id, updated_at, aurora_synced_at)
      VALUES
        (${survivor}, ${userId}, ${route.boardType}, ${route.climbUuid}, 40, 'attempt', 2,
         ${first}, 'aurora_pull', 'bids', 'opinion-twin-a', ${first}, ${first}),
        (${twin}, ${userId}, ${route.boardType}, ${route.climbUuid}, 40, 'attempt', 2,
         ${first}, 'aurora_pull', 'bids', 'opinion-twin-b', ${first}, ${first})
    `);
    await edit(survivor, { quality: 3, qualityEdited: true, difficulty: 17, difficultyEdited: true });
    expect(await read()).toMatchObject({ quality: 3, difficulty: 17 });
    await remove(survivor);
    expect(await read()).toMatchObject({ quality: null, difficulty: null });
  });

  it('hides a detached Kilter vote without hiding a local decision for the other field', async () => {
    await save({ quality: 3, difficulty: 17 });
    await db.execute(sql`
      UPDATE board_climb_ratings SET rating_origin = 'kilter_pull', kilter_detached_at = now()
      WHERE user_id = ${userId}
    `);
    expect(await read()).toMatchObject({ quality: null, difficulty: 17 });
    const page = await syncQueries.syncClimbOpinions(undefined, { limit: 10 }, owner);
    expect(page.documents).toMatchObject([{ quality: null, difficulty: 17 }]);
  });

  it('preserves both decisions across concurrent submissions at the same key', async () => {
    await Promise.all([
      save({ quality: 5, difficulty: 19, qualityEdited: true, difficultyEdited: false, opinionAt: second }),
      save({ quality: 1, difficulty: 16, qualityEdited: false, difficultyEdited: true, opinionAt: first }),
    ]);
    expect(await read()).toMatchObject({
      quality: 5,
      difficulty: 16,
      ratingUpdatedAt: second,
      difficultyUpdatedAt: first,
    });
  });

  it('clears a vacated angle without overwriting untouched votes at the destination', async () => {
    const attempt = await save({ quality: 3, difficulty: 17 });
    await save({ angle: 25, quality: 2, difficulty: 14 });
    await edit(attempt.uuid, { angle: 25, quality: 4, qualityEdited: true, difficulty: 17, difficultyEdited: false });
    expect(await read()).toMatchObject({ quality: null, difficulty: null });
    expect(await read(25)).toMatchObject({ quality: 4, difficulty: 14 });
  });

  it('exposes no reads during dual writes and no writes when disabled', async () => {
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'write');
    await save({ quality: 3, difficulty: 17 });
    expect(await read()).toBeNull();
    const page = await syncQueries.syncClimbOpinions(undefined, { limit: 10 }, owner);
    expect(page.documents).toEqual([]);
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'off');
    await save({ quality: 4, difficulty: 19, climbedAt: second });
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'read');
    expect(await read()).toMatchObject({ quality: 3, difficulty: 17 });
  });

  it('pulls owner-only decisions and withdrawals after the last cursor, without provider metadata', async () => {
    const tick = await save({ quality: 3, difficulty: 17 });
    await db.execute(
      sql`UPDATE board_climb_ratings SET updated_at = '2025-10-01 12:34:56.123450' WHERE user_id = ${userId}`,
    );
    const revision = '2025-10-01T12:34:56.123450Z';
    expect(await read()).toMatchObject({ updatedAt: revision });
    const page = await syncQueries.syncClimbOpinions(undefined, { limit: 10 }, owner);
    expect(page.documents).toEqual([
      {
        user_id: userId,
        board_type: route.boardType,
        climb_uuid: route.climbUuid,
        angle: 40,
        quality: 3,
        difficulty: 17,
        rating_updated_at: expect.any(String),
        difficulty_updated_at: expect.any(String),
        updated_at: revision,
      },
    ]);
    expect(
      (await syncQueries.syncClimbOpinions(undefined, { limit: 10 }, { ...owner, userId: 'other' })).documents,
    ).toEqual([]);
    await remove(tick.uuid);
    const cleared = await syncQueries.syncClimbOpinions(undefined, { limit: 10, cursor: page.cursor }, owner);
    expect(cleared.documents).toMatchObject([{ quality: null, difficulty: null }]);
  });
});
