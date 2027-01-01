// Everywhere that shows a beta link, against one rule: a video that an admin took off
// is nowhere, NOT_THE_CLIMB is about that climb only, and a climber never sees a link
// again that they reported. Nothing deletes the rows, so every case is a read of the
// same two links. Real Postgres throughout.
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';

vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => {}),
}));
vi.mock('../graphql/resolvers/sessions/debounced-stats-publisher', () => ({ publishDebouncedSessionStats: vi.fn() }));
vi.mock('../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));
vi.mock('../utils/instagram-beta-validation', async () => ({
  ...(await vi.importActual<typeof import('../utils/instagram-beta-validation')>('../utils/instagram-beta-validation')),
  validateInstagramBetaLink: vi.fn(async () => ({ mediaId: null, username: 'climber', imageUrl: null })),
}));

import { db } from '../db/client';
import { countClimbs, searchClimbs } from '../db/queries/climbs';
import {
  betaLinkQueries,
  getStoredPublicBetaLinks,
  invalidateRecentBetaLinksCache,
} from '../graphql/resolvers/beta-videos/queries';
import { instagramBetaImportQueries } from '../graphql/resolvers/beta-videos/instagram-beta-import';
import { sessionFeedQueries } from '../graphql/resolvers/social/session-feed';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { tickQueries } from '../graphql/resolvers/ticks/queries';

const { betaLinkRemovals, betaLinkReports, boardBetaLinks, boardseshTicks } = schema;

const AUTHOR = 'taken-off-author';
const PUBLIC_BOARD = 'taken-off-public-board';
const VIEWER = 'taken-off-viewer';
const OTHER = 'taken-off-other';
const FIRST = 'taken-off-first';
const SECOND = 'taken-off-second';
const CLIMBS = [FIRST, SECOND];
const SESSIONS = ['taken-off-session-1', 'taken-off-session-2'];
const VIDEO = 'instagram:DAbc_12-xyZ';
// One video on two climbs. A row of our own has its identity, one that a sync wrote has none.
const LINKS = {
  [FIRST]: 'https://www.instagram.com/reel/DAbc_12-xyZ/',
  [SECOND]: 'https://instagram.com/p/DAbc_12-xyZ/?igsh=MzRlODBiNWFlZA%3D%3D',
};
const BOARD: Parameters<typeof searchClimbs>[0] = {
  board_name: 'kilter',
  layout_id: 1,
  size_id: 10,
  set_ids: [1, 20],
  angle: 40,
};
const WITH_BETA = { onlyWithBetaVideos: true };

const signedIn = (userId: string) => ({ userId, isAuthenticated: true, connectionId: userId }) as ConnectionContext;
const contextOf = (viewer: string | null) =>
  viewer ? signedIn(viewer) : ({ isAuthenticated: false, connectionId: 'nobody' } as ConnectionContext);

const climbs = (rows: { climbUuid: string }[]) => rows.map(({ climbUuid }) => climbUuid);
type LogItem = { climbUuid: string; hasBetaVideo: boolean };
/** The logs themselves always stay. */
function withVideoMark(logs: LogItem[]): string[] {
  expect(climbs(logs).sort()).toEqual(CLIMBS);
  return climbs(logs.filter(({ hasBetaVideo }) => hasBetaVideo));
}
async function feedCards(viewer: string | null, sessionsNamed: string) {
  // Guests can see these cards on the public board. Profile session lists need sign-in.
  const scope = viewer ? { userId: AUTHOR } : { boardUuid: PUBLIC_BOARD };
  const { sessions } = await sessionFeedQueries.sessionGroupedFeed(
    null,
    { input: { ...scope, includeDailyHighlights: true } },
    contextOf(viewer),
  );
  const cards = sessions.filter(({ sessionId }) => sessionId.startsWith(sessionsNamed));
  // The card itself always stays: it is about the climbing, not about the clip.
  expect(cards).toHaveLength(2);
  return climbs(cards.flatMap(({ featuredBeta }) => featuredBeta?.betaLink ?? []));
}

/** Each place a link can show up, as the climbs that have it there for this viewer. */
const PLACES: Record<string, (viewer: string | null) => Promise<string[]>> = {
  "a climb's Beta Videos": async (viewer) => {
    const lists = CLIMBS.map((climbUuid) =>
      betaLinkQueries.betaLinks(null, { boardType: 'kilter', climbUuid }, contextOf(viewer)),
    );
    return climbs((await Promise.all(lists)).flat());
  },
  'recent beta': async (viewer) =>
    climbs((await betaLinkQueries.recentBetaLinks(null, {}, contextOf(viewer))).map(({ betaLink }) => betaLink)),
  "a profile's beta": async (viewer) =>
    climbs(
      (await betaLinkQueries.userBetaLinks(null, { userId: AUTHOR }, contextOf(viewer))).map(
        ({ betaLink }) => betaLink,
      ),
    ),
  'the video mark in a logbook': async (viewer) => {
    const { items } = await tickQueries.userAscentsFeed(null, { userId: AUTHOR }, contextOf(viewer));
    return withVideoMark(items as LogItem[]);
  },
  'the video mark in a logbook by day': async (viewer) => {
    const { groups } = await tickQueries.userGroupedAscentsFeed(null, { userId: AUTHOR }, contextOf(viewer));
    return withVideoMark((groups as { items: LogItem[] }[]).flatMap(({ items }) => items));
  },
  'a session page': async (viewer) => {
    const pages = SESSIONS.map((sessionId) => sessionFeedQueries.sessionDetail(null, { sessionId }, contextOf(viewer)));
    return climbs(
      (await Promise.all(pages)).flatMap((page) => page!.ticks).flatMap(({ betaLinks }) => betaLinks ?? []),
    );
  },
  'the card of a session': async (viewer) => feedCards(viewer, 'taken-off-session'),
  'the card of a day': async (viewer) => {
    await db.update(boardseshTicks).set({ sessionId: null });
    return feedCards(viewer, 'daily:');
  },
};

/** The places that are the same for everybody. A report by one climber changes nothing there. */
const PUBLIC_PLACES: Record<string, () => Promise<string[]>> = {
  "www's climb page": async () => {
    const pages = await Promise.all(CLIMBS.map((climbUuid) => getStoredPublicBetaLinks('kilter', climbUuid)));
    return CLIMBS.filter((_, index) => pages[index]!.links.length > 0);
  },
  'the "With beta videos" filter': async () => {
    const found = (await searchClimbs(BOARD, WITH_BETA)).climbs.map(({ uuid }) => uuid);
    expect(await countClimbs(BOARD, WITH_BETA)).toBe(found.length);
    return found;
  },
};

const EVERY_PLACE = Object.entries({ ...PLACES, ...PUBLIC_PLACES }).map(([place, read]) => ({ place, read }));
const PERSONAL_PLACES = Object.entries(PLACES).map(([place, read]) => ({ place, read }));
type Reason = (typeof schema.BETA_LINK_REPORT_REASONS)[number];
const takeOff = (reason: Reason, climbUuid = FIRST) =>
  db.insert(betaLinkRemovals).values({ videoIdentity: VIDEO, boardType: 'kilter', climbUuid, reason });
const report = (reason: Reason, climbUuid = FIRST) =>
  db.insert(betaLinkReports).values({
    videoIdentity: VIDEO,
    boardType: 'kilter',
    climbUuid,
    link: LINKS[FIRST],
    reporterId: VIEWER,
    reason,
  });

/** A row as `attachBetaLink` leaves it, with a thumbnail, or nothing on the home screen would have it. */
const clip = (climbUuid: string): typeof boardBetaLinks.$inferInsert => ({
  boardType: 'kilter',
  climbUuid,
  link: climbUuid === FIRST ? LINKS[FIRST] : LINKS[SECOND],
  videoIdentity: climbUuid === FIRST ? VIDEO : null,
  foreignUsername: 'climber',
  angle: 40,
  thumbnail: '/static/beta-link-thumbnails/instagram/x.jpg',
  isListed: true,
  createdAt: '2026-10-01T00:00:00.000Z',
  createdByUserId: AUTHOR,
  tickUuid: climbUuid === FIRST ? 'taken-off-tick-1' : 'taken-off-tick-2',
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE board_sessions, boardsesh_ticks, board_climbs, board_climb_stats, board_climb_grades,
    board_beta_links, beta_link_removals, beta_link_reports, users RESTART IDENTITY CASCADE`);
  await invalidateRecentBetaLinksCache();
  await db
    .insert(schema.users)
    .values([AUTHOR, VIEWER, OTHER].map((id) => ({ id, name: id, email: `${id}@example.test` })));
  await db.insert(schema.boardClimbs).values(
    [...CLIMBS, 'taken-off-without'].map((uuid) => ({
      uuid,
      boardType: 'kilter',
      layoutId: 1,
      name: uuid,
      setterUsername: 'setter',
      frames: 'p1r12',
      framesCount: 1,
      isListed: true,
      isDraft: false,
      compatibleSizeIds: [10],
      requiredSetIds: [1],
    })),
  );
  await db.insert(schema.boardClimbStats).values(
    CLIMBS.map((climbUuid) => ({
      boardType: 'kilter',
      climbUuid,
      angle: 40,
      displayDifficulty: 16,
      ascensionistCount: 3,
    })),
  );
  await db
    .insert(schema.boardSessions)
    .values(SESSIONS.map((id) => ({ id, boardPath: 'kilter/1/10/1,20/40', createdByUserId: AUTHOR, isPublic: true })));
  const [board] = await db
    .insert(schema.userBoards)
    .values({
      uuid: PUBLIC_BOARD,
      slug: PUBLIC_BOARD,
      ownerId: AUTHOR,
      name: 'Public gym',
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      isPublic: true,
    })
    .returning({ id: schema.userBoards.id });
  await db.insert(boardseshTicks).values(
    CLIMBS.map((climbUuid, index) => ({
      uuid: `taken-off-tick-${index + 1}`,
      climbUuid,
      sessionId: SESSIONS[index],
      boardId: board.id,
      // The card stays discoverable independently of whether the video survives.
      comment: 'Used the heel hook',
      climbedAt: `2026-10-0${index + 1} 10:00:00`,
      userId: AUTHOR,
      boardType: 'kilter',
      angle: 40,
      status: 'send' as const,
    })),
  );
  await db.insert(boardBetaLinks).values(CLIMBS.map(clip));
});

describe.each(EVERY_PLACE)('$place', ({ read }) => {
  const shown = async (viewer: string | null = null) => (await read(viewer)).sort();

  it('shows a link until an admin takes it off', async () => {
    expect(await shown()).toEqual(CLIMBS);
    await takeOff('SPAM');
    expect(await shown()).toEqual([]);
    // Nor does whoever added it see it, or anybody else who is signed in.
    expect(await shown(AUTHOR)).toEqual([]);
    expect(await shown(VIEWER)).toEqual([]);
    // It is a rule for reading. The rows are as they were.
    expect(await db.select().from(boardBetaLinks)).toHaveLength(2);
  });

  it.each(CLIMBS)('loses it on one climb when it only was not the climb: %s', async (climbUuid) => {
    await takeOff('NOT_THE_CLIMB', climbUuid);
    expect(await shown()).toEqual(CLIMBS.filter((other) => other !== climbUuid));
  });

  it('leaves it off when a sync writes the row again, under another address', async () => {
    await takeOff('NOT_THE_CLIMB', SECOND);
    await db
      .update(boardBetaLinks)
      .set({ link: `${LINKS[FIRST]}?utm_source=ig_web_copy_link`, videoIdentity: null, isListed: true })
      .where(eq(boardBetaLinks.climbUuid, SECOND));
    expect(await shown()).toEqual([FIRST]);
  });
});

describe.each(PERSONAL_PLACES)('$place', ({ read }) => {
  const shown = async (viewer: string | null = null) => (await read(viewer)).sort();

  it('hides a link from whoever reported it, and from nobody else', async () => {
    await report('ABUSE');
    expect(await shown(VIEWER)).toEqual([]);
    for (const somebodyElse of [null, AUTHOR, OTHER]) {
      expect(await shown(somebodyElse)).toEqual(CLIMBS);
    }
    // The answer to the report doesn't bring it back.
    await db.update(betaLinkReports).set({ resolvedAt: new Date(), outcome: 'LEAVE_ON' });
    expect(await shown(VIEWER)).toEqual([]);
  });

  it('hides it on that climb only from whoever said it was not the climb', async () => {
    await report('NOT_THE_CLIMB', SECOND);
    expect(await shown(VIEWER)).toEqual([FIRST]);
    expect(await shown(OTHER)).toEqual(CLIMBS);
  });
});

describe('recent beta', () => {
  it('drops a link that is still in its cached rows', async () => {
    const recent = async () =>
      climbs((await betaLinkQueries.recentBetaLinks(null, {}, contextOf(null))).map(({ betaLink }) => betaLink)).sort();
    expect(await recent()).toEqual(CLIMBS);
    await takeOff('NOT_THE_CLIMB');
    // Nothing emptied the cache here. In production the resolver does, on one machine.
    expect(await recent()).toEqual([SECOND]);
  });
});

const NEW_CLIMB = 'taken-off-without';
const attach = (climbUuid: string, link = LINKS[SECOND]) =>
  tickMutations.attachBetaLink(null, { input: { boardType: 'kilter', climbUuid, link, angle: 40 } }, signedIn(OTHER));

/** Logs a send with the video on it. Gives back how many logs that left, which is one. */
async function logWithVideo(climbUuid: string): Promise<number> {
  const uuid = randomUUID();
  await tickMutations.saveTick(
    null,
    {
      input: {
        uuid,
        boardType: 'kilter',
        climbUuid,
        angle: 40,
        isMirror: false,
        status: 'send',
        attemptCount: 1,
        isBenchmark: false,
        comment: '',
        climbedAt: '2026-10-03T10:00:00.000Z',
        videoUrl: LINKS[FIRST],
      },
    },
    signedIn(OTHER),
  );
  return (await db.select().from(boardseshTicks).where(eq(boardseshTicks.uuid, uuid))).length;
}

describe('adding a video that is off', () => {
  beforeEach(async () => {
    // Only the rules about removals are in the way, not "it is on another climb already".
    await db.delete(boardBetaLinks);
  });

  it('is refused on every climb, in words that an app shows as they are', async () => {
    await takeOff('ABUSE');
    await takeOff('NOT_THE_CLIMB', NEW_CLIMB);
    for (const climbUuid of [FIRST, NEW_CLIMB]) {
      await expect(attach(climbUuid)).rejects.toMatchObject({
        message: "We took this video off Boardsesh, so it can't go on a climb.",
        extensions: { code: 'BETA_LINK_TAKEN_OFF' },
      });
    }
    expect(await db.select().from(boardBetaLinks)).toEqual([]);
  });

  it('is refused on the climb that it does not show, and goes on the right one', async () => {
    await takeOff('NOT_THE_CLIMB');
    await expect(attach(FIRST)).rejects.toMatchObject({
      message: "This video doesn't show this climb, so we took it off. Add it to the climb it shows.",
      extensions: { code: 'BETA_LINK_NOT_THIS_CLIMB' },
    });
    await attach(NEW_CLIMB);
    expect(await db.select().from(boardBetaLinks)).toMatchObject([{ climbUuid: NEW_CLIMB, videoIdentity: VIDEO }]);
  });

  it.each<[Reason]>([['SPAM'], ['NOT_THE_CLIMB']])('never costs a climber the log: %s', async (reason) => {
    await takeOff(reason);
    expect(await logWithVideo(FIRST)).toBe(1);
    expect(await db.select().from(boardBetaLinks)).toEqual([]);
  });

  it('goes on a climb of another board that has the same id', async () => {
    await db.insert(betaLinkRemovals).values({
      videoIdentity: VIDEO,
      boardType: 'tension',
      climbUuid: FIRST,
      reason: 'NOT_THE_CLIMB',
    });
    await attach(FIRST);
    expect(await db.select().from(boardBetaLinks)).toMatchObject([{ boardType: 'kilter', climbUuid: FIRST }]);
  });
});

// Taking a link off leaves its row, and nobody sees that row. So it may not answer for
// the video: "already on another climb" would name a climb where the link isn't, and it
// makes saving a log fail.
describe('adding a video that is off, while its old row is still there', () => {
  it('says that it was taken off, not that it is on another climb', async () => {
    await takeOff('SPAM');
    await expect(attach(NEW_CLIMB)).rejects.toMatchObject({ extensions: { code: 'BETA_LINK_TAKEN_OFF' } });
  });

  it('saves the log on another climb', async () => {
    await takeOff('SPAM');
    expect(await logWithVideo(NEW_CLIMB)).toBe(1);
    expect(climbs(await db.select().from(boardBetaLinks)).sort()).toEqual(CLIMBS);
  });

  it('is not "already linked" for the scan of an Instagram profile', async () => {
    const scan = async () => {
      const { alreadyLinked, missing } = await instagramBetaImportQueries.instagramBetaScan(
        null,
        { input: { boardType: 'kilter', posts: [{ shortcode: 'DAbc_12-xyZ', caption: `"${NEW_CLIMB}" @ 40°` }] } },
        signedIn(OTHER),
      );
      return { alreadyLinked: climbs(alreadyLinked), missing: climbs(missing) };
    };
    // On one climb it is off, on the other it is still to be seen.
    await takeOff('NOT_THE_CLIMB', FIRST);
    expect(await scan()).toEqual({ alreadyLinked: [NEW_CLIMB], missing: [] });
    // Off both, so the climb it does show can have it.
    await takeOff('NOT_THE_CLIMB', SECOND);
    expect(await scan()).toEqual({ alreadyLinked: [], missing: [NEW_CLIMB] });
  });
});
