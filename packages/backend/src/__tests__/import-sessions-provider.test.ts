import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { applyAuroraAscents, applyAuroraBids } from '@boardsesh/aurora-sync/apply-user-logbook';
import { applyLogs, type PowerSyncOp } from '@boardsesh/kilter-sync';
import { db } from '../db/client';
import {
  BACKDATED,
  EVENING,
  HOUR,
  expectAllInExplicitSession,
  expectEveningAndBackdatedSessions,
  expectImportKeptWithoutSessions,
  expectNoSessions,
  groupingSnapshot,
  insertExplicitSession,
  removeClimber,
  seedClimber,
  storedClimbedAt,
  tickGrouping,
  whileNewSessionsAreRefused,
} from './helpers/imported-sessions';

/**
 * The provider pulls group what they write into inferred sessions (epic #8761).
 * Before this, 79% of kilter_pull and 47% of aurora_pull ticks had no session.
 * Each case runs the real applier in its own transaction, as a sync flush or page
 * does, against the real database: the grouping is SQL plus the reconciler.
 */

const KILTER_USER = 'import-sessions-kilter';
const AURORA_USER = 'import-sessions-aurora';
const CLIMB_UUID = 'import-sessions-climb';
const OTHER_CLIMB_UUID = 'import-sessions-other-climb';
const noLog = () => {};

type ApplyTx = Parameters<typeof applyLogs>[0];
type AuroraTx = Parameters<typeof applyAuroraAscents>[0];

function kilterLog(logUuid: string, climbedAtMs: number): PowerSyncOp {
  return {
    op_id: '1',
    op: 'PUT',
    object_type: 'logs',
    object_id: logUuid,
    data: {
      id: logUuid,
      log_uuid: logUuid,
      climb_uuid: CLIMB_UUID,
      user_uuid: 'import-sessions-sub',
      gym_uuid: null,
      wall_uuid: null,
      product_layout_uuid: null,
      angle: 40,
      flashed: 0,
      topped: 1,
      attempts: 2,
      created_at: new Date(climbedAtMs).toISOString(),
    },
  };
}

/** One Kilter flush: the logs, in one transaction, as syncKilterUserData runs them. */
const pullKilter = (ops: PowerSyncOp[]) =>
  db.transaction((tx) => applyLogs(tx as unknown as ApplyTx, KILTER_USER, ops, new Map(), noLog));

const kilterImport = [
  kilterLog('import-sessions-log-1', EVENING + HOUR),
  kilterLog('import-sessions-log-2', BACKDATED),
  kilterLog('import-sessions-log-3', EVENING),
];

function auroraRow(uuid: string, climbedAtMs: number) {
  const climbedAt = storedClimbedAt(climbedAtMs).slice(0, 19);
  return {
    uuid,
    climb_uuid: CLIMB_UUID,
    angle: 40,
    is_mirror: false,
    attempt_id: 2,
    bid_count: 3,
    quality: 3,
    difficulty: 20,
    is_benchmark: false,
    is_listed: true,
    comment: '',
    climbed_at: climbedAt,
    created_at: climbedAt,
  };
}

/** One Aurora page: ascents then bids in one transaction, as syncUserData runs them. */
const pullAurora = (ascents: ReturnType<typeof auroraRow>[], bids: ReturnType<typeof auroraRow>[] = []) =>
  db.transaction(async (tx) => {
    await applyAuroraAscents(tx as unknown as AuroraTx, 'tension', AURORA_USER, ascents);
    await applyAuroraBids(tx as unknown as AuroraTx, 'tension', AURORA_USER, bids);
  });

const auroraAscents = [
  auroraRow('import-sessions-ascent-1', EVENING),
  auroraRow('import-sessions-ascent-2', BACKDATED),
];
const auroraBids = [auroraRow('import-sessions-bid-1', EVENING + HOUR)];

describe('provider pulls group imported ticks into sessions', () => {
  beforeEach(async () => {
    vi.stubEnv('INFERRED_SESSIONS_ENABLED', 'true');
    for (const userId of [KILTER_USER, AURORA_USER]) {
      await removeClimber(userId);
      await seedClimber(userId);
    }
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const userId of [KILTER_USER, AURORA_USER]) {
      await removeClimber(userId);
    }
  });

  describe('Kilter (kilter_pull)', () => {
    it('groups a back-dated pull by the eight-hour gap', async () => {
      await pullKilter(kilterImport);
      expectEveningAndBackdatedSessions(await tickGrouping(KILTER_USER));
    });

    it('changes nothing when the same logbook is pulled again', async () => {
      await pullKilter(kilterImport);
      const before = await groupingSnapshot(KILTER_USER);
      await pullKilter(kilterImport);
      expect(await groupingSnapshot(KILTER_USER)).toEqual(before);
    });

    it('puts a pulled climb inside an explicit session into that session', async () => {
      const explicitId = await insertExplicitSession(KILTER_USER, 'kilter', OTHER_CLIMB_UUID, EVENING - HOUR / 2);
      await pullKilter([kilterImport[0], kilterImport[2]]);
      await expectAllInExplicitSession(KILTER_USER, explicitId);
    });

    it('writes no sessions while INFERRED_SESSIONS_ENABLED is off', async () => {
      vi.stubEnv('INFERRED_SESSIONS_ENABLED', 'false');
      await pullKilter(kilterImport);
      expectNoSessions(await tickGrouping(KILTER_USER));
    });

    it('regroups a climb Kilter moved to another evening', async () => {
      await pullKilter(kilterImport);
      const moved = kilterLog('import-sessions-log-1', BACKDATED + HOUR);
      await pullKilter([moved]);
      const [backdated, movedTick, evening] = await tickGrouping(KILTER_USER);
      expect(movedTick.sessionId).toBe(backdated.sessionId);
      expect(evening.sessionId).not.toBe(backdated.sessionId);
    });

    it('keeps the flush when the grouping fails inside its transaction', async () => {
      const logged: string[] = [];
      await whileNewSessionsAreRefused(KILTER_USER, () =>
        db.transaction((tx) =>
          applyLogs(tx as unknown as ApplyTx, KILTER_USER, kilterImport, new Map(), (line) => logged.push(line)),
        ),
      );
      await expectImportKeptWithoutSessions(KILTER_USER, 3);
      expect(logged.some((line) => line.includes('ungrouped'))).toBe(true);
    });
  });

  describe('Aurora (aurora_pull)', () => {
    it('groups a back-dated page by the eight-hour gap, ascents and bids together', async () => {
      await pullAurora(auroraAscents, auroraBids);
      expectEveningAndBackdatedSessions(await tickGrouping(AURORA_USER));
    });

    it('changes nothing when the same page is pulled again', async () => {
      await pullAurora(auroraAscents, auroraBids);
      const before = await groupingSnapshot(AURORA_USER);
      await pullAurora(auroraAscents, auroraBids);
      expect(await groupingSnapshot(AURORA_USER)).toEqual(before);
    });

    it('puts a pulled climb inside an explicit session into that session', async () => {
      const explicitId = await insertExplicitSession(AURORA_USER, 'tension', OTHER_CLIMB_UUID, EVENING - HOUR / 2);
      await pullAurora([auroraAscents[0]], auroraBids);
      await expectAllInExplicitSession(AURORA_USER, explicitId);
    });

    it('writes no sessions while INFERRED_SESSIONS_ENABLED is off', async () => {
      vi.stubEnv('INFERRED_SESSIONS_ENABLED', 'false');
      await pullAurora(auroraAscents, auroraBids);
      expectNoSessions(await tickGrouping(AURORA_USER));
    });

    it('keeps the page when the grouping fails inside its transaction', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await whileNewSessionsAreRefused(AURORA_USER, () => pullAurora(auroraAscents, auroraBids));
        expect(warn).toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
      await expectImportKeptWithoutSessions(AURORA_USER, 3);
    });

    it('groups a new climb on the far side of a climb the same page removed', async () => {
      // Late climb, small-hours climb, mid-morning climb: seven hours apart each, so
      // the middle one is all that joins the two ends. Aurora then removes it.
      const lateEvening = Date.UTC(2026, 2, 4, 20);
      const bridge = auroraRow('import-sessions-ascent-bridge', lateEvening + 7 * HOUR);
      await pullAurora([bridge]);
      await pullAurora([
        auroraRow('import-sessions-ascent-late', lateEvening),
        { ...bridge, is_listed: false },
        auroraRow('import-sessions-ascent-morning', lateEvening + 14 * HOUR),
      ]);
      const grouping = await tickGrouping(AURORA_USER);
      expect(grouping).toHaveLength(2);
      const [late, morning] = grouping;
      expect(grouping.every((tick) => tick.origin === 'inferred')).toBe(true);
      expect(morning.sessionId).not.toBe(late.sessionId);
    });
  });
});
