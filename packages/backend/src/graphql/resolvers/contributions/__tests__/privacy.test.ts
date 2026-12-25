/**
 * The privacy rules of the contribution reads (#8409), end
 * to end: sends saved through the real resolvers, the real worker writing the
 * ledger, and the two queries reading it back.
 *
 * - An `only_me` send never earns its setter anything, never counts as the
 *   sender's own first send, and a video attached to it never earns first beta.
 * - When another climber's send stops counting, the setter reads "Send
 *   removed", never why.
 * - No answer carries another climber's id or name, and the schema has no
 *   field or argument that could.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { inArray } from 'drizzle-orm';
import { makeExecutableSchema } from '@graphql-tools/schema';
import { isObjectType } from 'graphql';
import { typeDefs } from '@boardsesh/shared-schema';
import { users } from '@boardsesh/db/schema';
import type { ContributionHistoryGroup, ContributionKindGroup } from '@boardsesh/shared-schema/generated';

vi.mock('../../../../services/analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../../../../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../../ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => {}),
}));
vi.mock('../../sessions/debounced-stats-publisher', () => ({ publishDebouncedSessionStats: vi.fn() }));
vi.mock('../../board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

import { db } from '../../../../db/client';
import { setupWorkerDatabase } from '../../../../__tests__/worker-db';
import { __resetContributionPointsFlagForTests } from '../../../../services/contribution-points/read-flag';
import { setContentPrivacy } from '../../../../services/privacy';
import {
  ALL_USERS,
  ANGLE,
  BOARD,
  CLIMBS,
  ledgerRows,
  postUserBeta,
  resetLedger,
  saveThirdSetterSend,
  seedAccountsAndClimbs,
  SENDER,
  sendFirstTwoSetters,
  SETTERS,
  settleAndRun,
} from '../../../../services/contribution-points/__tests__/fixtures';
import { contributionQueries } from '../queries';
import { contextFor } from './ledger-seed';

const THIRD_SETTER = SETTERS[2];

async function standingOf(userId: string) {
  const standing = await contributionQueries.myContributionStanding(undefined, undefined, contextFor(userId));
  if (!standing) {
    throw new Error(`expected a standing for ${userId}`);
  }
  return standing;
}

async function historyOf(userId: string) {
  const page = await contributionQueries.myContributionHistory(undefined, { first: 50 }, contextFor(userId));
  if (!page) {
    throw new Error(`expected a history page for ${userId}`);
  }
  return page.groups;
}

/** Live items of one kind across the history's groups. */
const countOf = (groups: readonly ContributionHistoryGroup[], kind: ContributionKindGroup) =>
  groups.filter((group) => group.kind === kind && !group.revoked).reduce((sum, group) => sum + group.count, 0);

const shareThirdSend = (tickUuid: string, audience: 'public' | 'only_me') =>
  db.transaction((tx) => setContentPrivacy(tx, SENDER, 'tick', tickUuid, audience, 0));

/** The sender's sends on all three setters' climbs, the third saved but not yet worked. */
async function sendAllThree(): Promise<string> {
  await sendFirstTwoSetters();
  return saveThirdSetterSend(null);
}

beforeAll(async () => {
  await setupWorkerDatabase();
  await seedAccountsAndClimbs();
});

beforeEach(async () => {
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'contribution-points');
  __resetContributionPointsFlagForTests();
  await seedAccountsAndClimbs();
  await resetLedger();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await resetLedger();
  await db.delete(users).where(inArray(users.id, ALL_USERS));
});

describe('only_me never earns', () => {
  it('pays nothing for an only_me send, and nothing for a video on it', async () => {
    const tickUuid = await sendAllThree();
    await shareThirdSend(tickUuid, 'only_me');
    await postUserBeta({
      boardType: BOARD,
      climbUuid: CLIMBS[2],
      link: 'https://www.instagram.com/reel/CpReadOnlyMe1/',
      tickUuid,
      boardId: null,
      angle: ANGLE,
      thumbnail: 'https://example.com/thumb.jpg',
      foreignUsername: null,
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      createdByUserId: SENDER,
    });
    await settleAndRun();

    expect(await standingOf(THIRD_SETTER)).toMatchObject({ lifetimePoints: 0, settingPoints: 0 });
    expect(await historyOf(THIRD_SETTER)).toEqual([]);
    // The sender's two shared sends still earn their own climbing (active weeks and first sends), and
    // nothing else. Their days are relative to now, so the weeks and days they fall in vary.
    const before = await historyOf(SENDER);
    expect(await standingOf(SENDER)).toMatchObject({ helpPoints: 0, settingPoints: 0 });
    expect(new Set(before.map((group) => group.kind))).toEqual(new Set(['activeWeek', 'firstSends']));
    expect(countOf(before, 'firstSends')).toBe(2);

    // The same send shared: the setter earns, it is the sender's third first send, its grade is a
    // rating, and the video is first beta, so the zeros above were the audience.
    await shareThirdSend(tickUuid, 'public');
    await settleAndRun();
    expect((await standingOf(THIRD_SETTER)).settingPoints).toBeGreaterThan(0);
    // Help is 20 for first beta plus the send's grade rating: 2 for the field and 1 while it is scarce.
    expect(await standingOf(SENDER)).toMatchObject({ helpPoints: 23 });
    const after = await historyOf(SENDER);
    expect(countOf(after, 'firstSends')).toBe(3);
    expect(after.filter((group) => group.kind === 'betaFirst').map((group) => [group.count, group.points])).toEqual([
      [1, 20],
    ]);
  });
});

describe('another climber’s choice', () => {
  it('reads "Send removed" when the sender makes their send private, never the stored reason', async () => {
    const tickUuid = await sendAllThree();
    await settleAndRun();
    const live = await historyOf(THIRD_SETTER);
    expect(live.map((group) => [group.kind, group.count, group.revoked])).toEqual([['settingEarly', 1, false]]);
    expect(live[0].climb).toMatchObject({ uuid: CLIMBS[2], boardType: BOARD });

    await shareThirdSend(tickUuid, 'only_me');
    await settleAndRun();
    const stored = (await ledgerRows()).filter((row) => row.userId === THIRD_SETTER);
    expect(new Set(stored.map((row) => row.revokeReason))).toEqual(new Set(['send_private']));

    const revoked = await historyOf(THIRD_SETTER);
    expect(revoked.map((group) => [group.kind, group.revoked, group.revokeReason])).toEqual([
      ['settingEarly', true, 'sendRemoved'],
    ]);
    expect(await standingOf(THIRD_SETTER)).toMatchObject({ lifetimePoints: 0, pointsThisMonth: 0 });
  });

  it('never returns the sender’s id or name, and the schema has no field or argument that could', async () => {
    await sendAllThree();
    await settleAndRun();
    for (const setterId of SETTERS) {
      const answer = JSON.stringify([await standingOf(setterId), await historyOf(setterId)]);
      expect(answer).not.toContain(SENDER);
      expect(answer).not.toContain('tick');
    }

    const schema = makeExecutableSchema({ typeDefs });
    const exposedFields = ['ContributionStanding', 'ContributionHistoryGroup', 'ContributionClimbSummary'].flatMap(
      (typeName) => {
        const type = schema.getType(typeName);
        if (!isObjectType(type)) {
          throw new Error(`missing type ${typeName}`);
        }
        return Object.keys(type.getFields());
      },
    );
    for (const forbidden of [/actor/i, /user/i, /tick/i, /source/i, /sender/i, /username/i, /displayName/i]) {
      expect(exposedFields.filter((field) => forbidden.test(field))).toEqual([]);
    }
    const queryFields = schema.getQueryType()?.getFields() ?? {};
    expect(queryFields.myContributionStanding.args.map((arg) => arg.name)).toEqual([]);
    expect(queryFields.myContributionHistory.args.map((arg) => arg.name)).toEqual(['first', 'after']);
  });
});
