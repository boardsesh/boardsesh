/**
 * Beta rows and account deletion, replanned through the writers that change
 * them (#8409, plan 5.5 hooks 1, 4 and 5; `science-alignment.md` 2.2.3): a
 * climber's beta insert, its audience, the thumbnail and username enrichment,
 * a tick delete that detaches beta, the climb cleanup that deletes beta rows,
 * the Aurora shared sync (listing toggles included), and account deletion.
 * Real test Postgres; each writer drops its key and the worker applies it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, inArray, like } from 'drizzle-orm';
import { boardBetaLinks, boardClimbs, contentPrivacy, users } from '@boardsesh/db/schema';
import { upsertBetaLinks } from '@boardsesh/aurora-sync/sync';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../../../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../../../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => {}),
}));
vi.mock('../../../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../../../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { persistEnrichedBetaLink } from '../../../graphql/resolvers/beta-videos/persist-enriched';
import { deleteClimbDependentRows } from '../../../graphql/resolvers/climbs/climb-cleanup';
import { tickMutations } from '../../../graphql/resolvers/ticks/mutations';
import { betaPrivacyEntityId, setContentPrivacy } from '../../privacy';
import {
  ALL_USERS,
  ANGLE,
  BOARD,
  CLIMBS,
  deleteAccountOf,
  dirtyKeys,
  insertPastSend,
  ledgerRows,
  postUserBeta,
  resetLedger,
  saveThirdSetterSend,
  seedAccountsAndClimbs,
  SENDER,
  senderContext,
  sendFirstTwoSetters,
  SETTERS,
  settleAndRun,
  totalsByUser,
  type TestBetaLink,
} from './fixtures';

const THIRD_CLIMB = CLIMBS[2];
const BETA_KEY = `beta:${BOARD}:${THIRD_CLIMB}`;
const LINK = 'https://www.instagram.com/reel/CpHookBeta1/';

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  await db
    .delete(contentPrivacy)
    .where(and(eq(contentPrivacy.entityType, 'beta'), like(contentPrivacy.entityId, `${BOARD}:cp-climb-%`)));
  await seedAccountsAndClimbs();
  for (const [index, climbUuid] of CLIMBS.entries()) {
    await db.update(boardClimbs).set({ userId: SETTERS[index] }).where(eq(boardClimbs.uuid, climbUuid));
  }
  await resetLedger();
});

afterAll(async () => {
  await resetLedger();
  await db.delete(users).where(inArray(users.id, ALL_USERS));
});

/** The sender's three-setter sends, worked, and the third send's uuid. */
async function earnSettingRows(): Promise<string> {
  await sendFirstTwoSetters();
  const tickUuid = await saveThirdSetterSend(null);
  await settleAndRun();
  return tickUuid;
}

function senderBeta(tickUuid: string, overrides: Partial<TestBetaLink> = {}): TestBetaLink {
  return {
    boardType: BOARD,
    climbUuid: THIRD_CLIMB,
    link: LINK,
    tickUuid,
    boardId: null,
    angle: ANGLE,
    thumbnail: 'https://example.com/thumb.jpg',
    foreignUsername: null,
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    createdByUserId: SENDER,
    ...overrides,
  };
}

/** `[earner, kind, points, revoked, reason]` of every beta row. */
async function betaRows() {
  return (await ledgerRows())
    .filter((row) => row.kind.startsWith('help_beta_'))
    .map((row) => [row.userId, row.kind, row.points, row.revoked, row.revokeReason]);
}

const FIRST = 'help_beta_first';
const ALTERNATIVE = 'help_beta_alternative';

describe('beta replanned by beta writers', () => {
  it('pays on a beta insert, takes it back when the video goes private and restores it', async () => {
    const tickUuid = await earnSettingRows();
    expect(await postUserBeta(senderBeta(tickUuid))).toBe(true);
    expect(await dirtyKeys()).toEqual([BETA_KEY]);
    await settleAndRun();
    expect(await betaRows()).toEqual([[SENDER, FIRST, 20, false, null]]);

    // A re-submission is a no-op and drops no key.
    expect(await postUserBeta(senderBeta(tickUuid))).toBe(false);
    expect(await dirtyKeys()).toEqual([]);

    const entityId = betaPrivacyEntityId(BOARD, THIRD_CLIMB, LINK);
    await db.transaction((tx) => setContentPrivacy(tx, SENDER, 'beta', entityId, 'only_me', 0));
    expect(await dirtyKeys()).toEqual([BETA_KEY]);
    await settleAndRun();
    expect(await betaRows()).toEqual([[SENDER, FIRST, 20, true, 'video_removed']]);

    await db.transaction((tx) => setContentPrivacy(tx, SENDER, 'beta', entityId, 'followers', 0));
    const restored = await settleAndRun();
    expect([restored.inserted, restored.restored]).toEqual([0, 1]);
    expect(await betaRows()).toEqual([[SENDER, FIRST, 20, false, null]]);
  });

  it('pays once enrichment verifies the video, and an enrichment that changes nothing writes no key', async () => {
    const tickUuid = await earnSettingRows();
    await postUserBeta(senderBeta(tickUuid, { thumbnail: null }));
    await settleAndRun();
    // An Instagram video with neither a thumbnail nor a username is not verified.
    expect(await betaRows()).toEqual([]);

    const [stored] = await db.select().from(boardBetaLinks).where(eq(boardBetaLinks.link, LINK));
    await persistEnrichedBetaLink(stored, 'https://bucket.example.com/beta/CpHookBeta1.jpg', null);
    expect(await dirtyKeys()).toEqual([BETA_KEY]);
    await settleAndRun();
    expect(await betaRows()).toEqual([[SENDER, FIRST, 20, false, null]]);

    const [enriched] = await db.select().from(boardBetaLinks).where(eq(boardBetaLinks.link, LINK));
    await persistEnrichedBetaLink(enriched, null, 'climber_handle');
    expect(await dirtyKeys()).toEqual([]);
  });

  it('pays an earlier video once deleting the private attempt it sat on reveals it', async () => {
    const tickUuid = await earnSettingRows();
    const earlierPoster = SETTERS[0];
    const attemptUuid = await insertPastSend({
      climbUuid: THIRD_CLIMB,
      daysAgo: 1,
      status: 'attempt',
      userId: earlierPoster,
    });
    await db.transaction((tx) => setContentPrivacy(tx, earlierPoster, 'tick', attemptUuid, 'only_me', 0));
    const earlierVideo = {
      link: 'https://www.instagram.com/reel/CpHookBeta0/',
      tickUuid: attemptUuid,
      createdByUserId: earlierPoster,
      createdAt: new Date(Date.now() - 120_000).toISOString(),
    };
    await postUserBeta(senderBeta(tickUuid, earlierVideo));
    await postUserBeta(senderBeta(tickUuid));
    await settleAndRun();
    // The earlier video is listed, so it is first and the sender's is an alternative.
    // It sits on a private attempt, so it earns nothing (D5).
    expect(await betaRows()).toEqual([[SENDER, ALTERNATIVE, 10, false, null]]);

    // The delete detaches the video and drops the climb's beta key.
    await tickMutations.deleteTick(undefined, { uuid: attemptUuid }, { ...senderContext(), userId: earlierPoster });
    expect(await dirtyKeys()).toEqual([BETA_KEY]);
    await settleAndRun();
    // No own send is needed: the detached video is visible now and earns first.
    expect(await betaRows()).toEqual([
      [SENDER, ALTERNATIVE, 10, false, null],
      [earlierPoster, FIRST, 20, false, null],
    ]);
  });

  it('takes beta back when the climb cleanup deletes the beta rows', async () => {
    const tickUuid = await earnSettingRows();
    const helpBefore = (await totalsByUser()).get(SENDER)?.help;
    await postUserBeta(senderBeta(tickUuid));
    await settleAndRun();

    await db.transaction((tx) => deleteClimbDependentRows(tx, BOARD, [THIRD_CLIMB]));
    expect(await dirtyKeys()).toEqual([BETA_KEY]);
    await settleAndRun();
    expect(await betaRows()).toEqual([[SENDER, FIRST, 20, true, 'video_removed']]);
    expect((await totalsByUser()).get(SENDER)?.help).toBe(helpBefore);
  });

  it('moves first beta to an earlier Aurora video, and an identical re-send writes no key', async () => {
    const tickUuid = await earnSettingRows();
    await postUserBeta(senderBeta(tickUuid));
    await settleAndRun();
    const auroraRow = {
      climb_uuid: THIRD_CLIMB,
      link: 'https://www.instagram.com/p/CpAuroraFirst/',
      foreign_username: 'upstream',
      angle: ANGLE,
      thumbnail: null,
      is_listed: true,
      created_at: '2020-01-01 00:00:00.000000',
    };
    const auroraOnly = { ...auroraRow, climb_uuid: CLIMBS[0], link: 'https://www.instagram.com/p/CpAuroraOnly/' };

    await db.transaction((tx) => upsertBetaLinks(tx, 'kilter', [auroraRow, auroraOnly]));
    // Every changed climb gets a key: a climber's video may sit on another alias of it.
    expect(await dirtyKeys()).toEqual([`beta:${BOARD}:${CLIMBS[0]}`, BETA_KEY]);
    await settleAndRun();
    expect(await betaRows()).toEqual([
      [SENDER, ALTERNATIVE, 10, false, null],
      [SENDER, FIRST, 20, true, 'corrected'],
    ]);

    await db.transaction((tx) => upsertBetaLinks(tx, 'kilter', [auroraRow, auroraOnly]));
    expect(await dirtyKeys()).toEqual([]);

    // Unlisting the Aurora video takes it out of the competition: first comes back.
    await db.transaction((tx) => upsertBetaLinks(tx, 'kilter', [{ ...auroraRow, is_listed: false }]));
    expect(await dirtyKeys()).toEqual([BETA_KEY]);
    await settleAndRun();
    expect(await betaRows()).toEqual([
      [SENDER, ALTERNATIVE, 10, true, 'corrected'],
      [SENDER, FIRST, 20, false, null],
    ]);
  });
});

describe('contribution points after an account deletion', () => {
  it('keeps the senders’ rows when a setter’s account goes', async () => {
    await earnSettingRows();
    const senderRows = (await ledgerRows()).filter((row) => row.userId === SENDER);
    await deleteAccountOf(SETTERS[0]);
    // No sender guard reads the setter any more, so only the account key is written.
    expect(await dirtyKeys()).toEqual([`account:${SETTERS[0]}`]);
    await settleAndRun();

    const rows = await ledgerRows();
    const otherSetters: readonly string[] = SETTERS.slice(1);
    expect(rows.some((row) => row.userId === SETTERS[0])).toBe(false);
    expect(rows.filter((row) => row.userId === SENDER)).toEqual(senderRows);
    expect(rows.filter((row) => otherSetters.includes(row.userId)).every((row) => !row.revoked)).toBe(true);
  });

  it('keeps a deleted poster’s withdrawn video first, so the next poster stays an alternative', async () => {
    const tickUuid = await earnSettingRows();
    const nextPoster = SETTERS[0];
    const nextPosterSend = await insertPastSend({ climbUuid: THIRD_CLIMB, daysAgo: 1, userId: nextPoster });
    await postUserBeta(senderBeta(tickUuid));
    const laterVideo = {
      link: 'https://www.instagram.com/reel/CpHookBeta2/',
      tickUuid: nextPosterSend,
      createdByUserId: nextPoster,
      createdAt: new Date().toISOString(),
    };
    await postUserBeta(senderBeta(tickUuid, laterVideo));
    await settleAndRun();
    expect(await betaRows()).toEqual([
      [SENDER, FIRST, 20, false, null],
      [nextPoster, ALTERNATIVE, 10, false, null],
    ]);

    await deleteAccountOf(SENDER);
    expect(await dirtyKeys()).toContain(BETA_KEY);
    await settleAndRun();
    // The sender's row went with the account. Their video is withdrawn to only_me
    // but still listed, and a listed row blocks "first" whoever posted it (2.2.3).
    expect(await betaRows()).toEqual([[nextPoster, ALTERNATIVE, 10, false, null]]);
  });
});
