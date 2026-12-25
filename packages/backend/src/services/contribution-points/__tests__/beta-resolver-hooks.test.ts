/**
 * Beta keys written by the resolvers themselves (#8409, plan 5.5 hook 4), not by
 * fixtures that copy their steps: `saveTick` with a video, `attachBetaLink`, a
 * take-off that lands while `saveTick` asks Instagram about the post, and an
 * admin taking a video off (`resolveBetaLinkReports`). Real test Postgres; only
 * Instagram, the thumbnail cache and the rate limit are stubbed.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, inArray, like } from 'drizzle-orm';
import {
  betaLinkRemovals,
  betaLinkReports,
  boardBetaLinks,
  boardClimbs,
  boardseshTicks,
  communityRoles,
  contentPrivacy,
  users,
} from '@boardsesh/db/schema';
import { betaLinkIdentity } from '@boardsesh/shared-schema';

const { onInstagramFetch } = vi.hoisted(() => ({ onInstagramFetch: { current: async () => {} } }));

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
vi.mock('../../../utils/instagram-beta-validation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/instagram-beta-validation')>()),
  // The post is real and has a username, so the video counts as verified.
  validateInstagramBetaLink: vi.fn(async () => {
    await onInstagramFetch.current();
    return { mediaId: 'CpHookBeta1', username: 'climber', imageUrl: null };
  }),
}));
vi.mock('../../../lib/beta-link-thumbnails', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/beta-link-thumbnails')>()),
  cacheInstagramThumbnail: vi.fn(),
  isS3Configured: vi.fn(() => false),
}));
vi.mock('../../../graphql/resolvers/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../graphql/resolvers/shared/helpers')>()),
  applyRateLimit: vi.fn(async () => {}),
}));

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { betaLinkDecisionMutations } from '../../../graphql/resolvers/beta-link-reports/decide';
import { tickMutations } from '../../../graphql/resolvers/ticks/mutations';
import {
  ALL_USERS,
  ANGLE,
  BOARD,
  CLIMBS,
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
} from './fixtures';

const THIRD_CLIMB = CLIMBS[2];
const BETA_KEY = `beta:${BOARD}:${THIRD_CLIMB}`;
const LINK = 'https://www.instagram.com/reel/CpHookBeta1/';
const ADMIN = 'cp-beta-admin';
const FIRST = 'help_beta_first';
const ALTERNATIVE = 'help_beta_alternative';

beforeAll(async () => {
  await setupWorkerDatabase();
  await db
    .insert(users)
    .values({ id: ADMIN, email: `${ADMIN}@test.com`, name: ADMIN })
    .onConflictDoNothing();
  await db.delete(communityRoles).where(eq(communityRoles.userId, ADMIN));
  await db.insert(communityRoles).values({ userId: ADMIN, role: 'admin', boardType: null });
});

beforeEach(async () => {
  onInstagramFetch.current = async () => {};
  await db
    .delete(contentPrivacy)
    .where(and(eq(contentPrivacy.entityType, 'beta'), like(contentPrivacy.entityId, `${BOARD}:cp-climb-%`)));
  await db.delete(betaLinkReports).where(inArray(betaLinkReports.climbUuid, [...CLIMBS]));
  await seedAccountsAndClimbs();
  for (const [index, climbUuid] of CLIMBS.entries()) {
    await db.update(boardClimbs).set({ userId: SETTERS[index] }).where(eq(boardClimbs.uuid, climbUuid));
  }
  await resetLedger();
});

afterAll(async () => {
  await db.delete(betaLinkReports).where(inArray(betaLinkReports.climbUuid, [...CLIMBS]));
  await resetLedger();
  await db.delete(users).where(inArray(users.id, [...ALL_USERS, ADMIN]));
});

/** `[earner, kind, points, revoked, reason]` of every beta row. */
async function betaRows() {
  return (await ledgerRows())
    .filter((row) => row.kind.startsWith('help_beta_'))
    .map((row) => [row.userId, row.kind, row.points, row.revoked, row.revokeReason]);
}

/** The sender's send on the third setter's climb through `saveTick`, with a video. */
async function saveSendWithVideo(): Promise<void> {
  const input = {
    boardType: BOARD,
    climbUuid: THIRD_CLIMB,
    angle: ANGLE,
    isMirror: false,
    status: 'send',
    attemptCount: 1,
    quality: null,
    difficulty: 17,
    isBenchmark: false,
    comment: '',
    climbedAt: new Date().toISOString(),
    videoUrl: LINK,
  };
  await tickMutations.saveTick(undefined, { input }, senderContext());
}

const betaOnThirdClimb = () => db.select().from(boardBetaLinks).where(eq(boardBetaLinks.climbUuid, THIRD_CLIMB));

describe('beta keys from the resolvers', () => {
  it('writes the beta key when saveTick saves a send with a video', async () => {
    await sendFirstTwoSetters();
    await settleAndRun();
    await saveSendWithVideo();
    expect(await dirtyKeys()).toEqual([BETA_KEY]);
    await settleAndRun();
    expect(await betaRows()).toEqual([[SENDER, FIRST, 20, false, null]]);
  });

  it('writes the beta key when attachBetaLink puts a video on a send', async () => {
    await sendFirstTwoSetters();
    const tickUuid = await saveThirdSetterSend(null);
    await settleAndRun();
    const input = { boardType: BOARD, climbUuid: THIRD_CLIMB, link: LINK, tickUuid };
    expect(await tickMutations.attachBetaLink(undefined, { input }, senderContext())).toBe(true);
    expect(await dirtyKeys()).toEqual([BETA_KEY]);
    await settleAndRun();
    expect(await betaRows()).toEqual([[SENDER, FIRST, 20, false, null]]);
  });

  it('saves the send without its video, and writes no key, when an admin took the video off meanwhile', async () => {
    await sendFirstTwoSetters();
    await settleAndRun();
    // The first look for a take-off found none. This one lands while Instagram answers.
    onInstagramFetch.current = async () => {
      await db.insert(betaLinkRemovals).values({
        boardType: BOARD,
        climbUuid: THIRD_CLIMB,
        videoIdentity: betaLinkIdentity(LINK),
        reason: 'SPAM',
        removedBy: ADMIN,
      });
    };
    await saveSendWithVideo();
    const sends = await db.select().from(boardseshTicks).where(eq(boardseshTicks.climbUuid, THIRD_CLIMB));
    expect(sends).toHaveLength(1);
    expect(await betaOnThirdClimb()).toEqual([]);
    expect(await dirtyKeys()).toEqual([]);
  });
});

describe('an admin taking a video off', () => {
  /** A waiting report on the video, and the admin's answer up to it. */
  async function takeOff(reason: 'SPAM' | 'NOT_THE_CLIMB') {
    const [report] = await db
      .insert(betaLinkReports)
      .values({
        boardType: BOARD,
        climbUuid: THIRD_CLIMB,
        videoIdentity: betaLinkIdentity(LINK),
        link: LINK,
        reporterId: SETTERS[1],
        reason,
        note: reason === 'NOT_THE_CLIMB' ? 'This is another climb' : null,
      })
      .returning({ id: betaLinkReports.id });
    const input = { boardType: BOARD, climbUuid: THIRD_CLIMB, link: LINK, decision: 'TAKE_OFF', upTo: `${report.id}` };
    const adminContext = { ...senderContext(), userId: ADMIN };
    return betaLinkDecisionMutations.resolveBetaLinkReports(undefined, { input }, adminContext);
  }

  /** The sender's first beta on the third climb, then a later poster's video on it. */
  async function postFirstAndLaterBeta(): Promise<string> {
    await sendFirstTwoSetters();
    const tickUuid = await saveThirdSetterSend(null);
    const laterPoster = SETTERS[0];
    const laterSend = await insertPastSend({ climbUuid: THIRD_CLIMB, daysAgo: 1, userId: laterPoster });
    const beta = {
      boardType: BOARD,
      climbUuid: THIRD_CLIMB,
      boardId: null,
      angle: ANGLE,
      thumbnail: 'https://example.com/thumb.jpg',
      foreignUsername: null,
    };
    const earlier = new Date(Date.now() - 60_000).toISOString();
    await postUserBeta({ ...beta, link: LINK, tickUuid, createdAt: earlier, createdByUserId: SENDER });
    await postUserBeta({
      ...beta,
      link: 'https://www.instagram.com/reel/CpHookBeta2/',
      tickUuid: laterSend,
      createdAt: new Date().toISOString(),
      createdByUserId: laterPoster,
    });
    await settleAndRun();
    expect(await betaRows()).toEqual([
      [SENDER, FIRST, 20, false, null],
      [laterPoster, ALTERNATIVE, 10, false, null],
    ]);
    return laterPoster;
  }

  it('replans every climb holding the video, so the later poster becomes first', async () => {
    const laterPoster = await postFirstAndLaterBeta();
    // The same video, as a sync wrote it on another climb: nobody's, without its identity.
    await db.insert(boardBetaLinks).values({
      boardType: BOARD,
      climbUuid: CLIMBS[0],
      link: 'https://www.instagram.com/p/CpHookBeta1/',
      isListed: true,
      angle: ANGLE,
    });

    expect(await takeOff('SPAM')).toBe(true);
    expect(await dirtyKeys()).toEqual([`beta:${BOARD}:${CLIMBS[0]}`, BETA_KEY]);
    await settleAndRun();
    const rows = await betaRows();
    expect(rows).toContainEqual([SENDER, FIRST, 20, true, 'video_removed']);
    expect(rows).toContainEqual([laterPoster, FIRST, 20, false, null]);
    expect(rows.filter(([, , , revoked]) => !revoked)).toEqual([[laterPoster, FIRST, 20, false, null]]);
  });

  it('replans the one climb when the video shows another climb', async () => {
    const laterPoster = await postFirstAndLaterBeta();
    expect(await takeOff('NOT_THE_CLIMB')).toBe(true);
    expect(await dirtyKeys()).toEqual([BETA_KEY]);
    await settleAndRun();
    const rows = await betaRows();
    expect(rows).toContainEqual([SENDER, FIRST, 20, true, 'video_removed']);
    expect(rows.filter(([, , , revoked]) => !revoked)).toEqual([[laterPoster, FIRST, 20, false, null]]);
  });
});
