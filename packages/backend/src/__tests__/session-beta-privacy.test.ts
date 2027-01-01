// Which clips a session page shows and which one its card picks, for everybody who
// could look. The rules are those of every other list of beta (`betaPrivacyCondition`),
// and where one clip may not be shown, the next one stands in for it. Real Postgres.
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { sessionFeedQueries } from '../graphql/resolvers/social/session-feed';

const { boardBetaLinks, boardClimbs, boardseshTicks, contentPrivacy } = schema;

const AUTHOR = 'session-beta-author';
const FOLLOWER = 'session-beta-follower';
const STRANGER = 'session-beta-stranger';
const SETTER = 'session-beta-setter';
/** Runs the session, and hides nothing. */
const PARTNER = 'session-beta-partner';
const SIGNED_OUT = null;
type Person = string | null;
const EVERYBODY: Person[] = [SIGNED_OUT, STRANGER, FOLLOWER, SETTER, AUTHOR];

const SESSION = 'session-beta-session';
const DAY = `daily:${AUTHOR}:2026-10-01`;
const CLIMB = 'session-beta-climb';
const OTHER_CLIMB = 'session-beta-other-climb';
const OLD_ID = 'session-beta-old-id-of-the-climb';
const LOG = 'session-beta-log';
const OTHER_LOG = 'session-beta-other-log';
/** On the harder send, so it wins the card for whoever may see it. */
const CLIP = 'https://www.instagram.com/p/session-beta-clip/';
const STAND_IN = 'https://www.instagram.com/p/session-beta-stand-in/';
/** What `betaPrivacyEntityId` makes of that clip. */
const CLIP_ID = `kilter:${CLIMB}:${CLIP}`;

const contextOf = (person: Person) =>
  ({ userId: person, isAuthenticated: person !== null, connectionId: person ?? 'nobody' }) as ConnectionContext;

async function clipsOnPage(person: Person, sessionId: string): Promise<string[]> {
  const page = await sessionFeedQueries.sessionDetail(null, { sessionId }, contextOf(person));
  return (page?.ticks ?? [])
    .flatMap(({ betaLinks }) => betaLinks ?? [])
    .map(({ link }) => link)
    .sort();
}

async function clipOnCard(person: Person, sessionId: string): Promise<string | null> {
  const input = sessionId === DAY ? { userId: AUTHOR, includeDailyHighlights: true } : { limit: 20 };
  const { sessions } = await sessionFeedQueries.sessionGroupedFeed(null, { input }, contextOf(person));
  return sessions.find((card) => card.sessionId === sessionId)?.featuredBeta?.betaLink.link ?? null;
}

type Sight = { page: string[]; card: string | null };
const BOTH: Sight = { page: [CLIP, STAND_IN], card: CLIP };
const ONLY_THE_STAND_IN: Sight = { page: [STAND_IN], card: STAND_IN };
const NOTHING: Sight = { page: [], card: null };

async function expectSight(sessionId: string, expected: (person: Person) => Sight) {
  const seen: Record<string, Sight> = {};
  const wanted: Record<string, Sight> = {};
  for (const person of EVERYBODY) {
    const name = person ?? 'signed out';
    seen[name] = { page: await clipsOnPage(person, sessionId), card: await clipOnCard(person, sessionId) };
    wanted[name] = expected(person);
  }
  expect(seen).toEqual(wanted);
}

const hideAuthor = () => db.insert(schema.userProfiles).values({ userId: AUTHOR, isPrivate: true });
const hideLog = (audience: 'followers' | 'only_me') =>
  db.insert(contentPrivacy).values({ entityType: 'tick', entityId: LOG, ownerId: AUTHOR, audience });
const hideClip = (audience: 'followers' | 'only_me') =>
  db.insert(contentPrivacy).values({ entityType: 'beta', entityId: CLIP_ID, ownerId: AUTHOR, audience });
/** The choice of a private climber to show one thing to everybody, made under their account as it is now. */
const showToEverybody = (entityType: 'tick' | 'beta', entityId: string) =>
  db
    .insert(contentPrivacy)
    .values({ entityType, entityId, ownerId: AUTHOR, audience: 'public', publicConsentRevision: 0 });
const showLog = () => showToEverybody('tick', LOG);
const showClip = () => showToEverybody('beta', CLIP_ID);
const changeClimb = (climb: Partial<typeof boardClimbs.$inferInsert>) =>
  db.update(boardClimbs).set(climb).where(eq(boardClimbs.uuid, CLIMB));
const changeClip = (clip: Partial<typeof boardBetaLinks.$inferInsert>) =>
  db.update(boardBetaLinks).set(clip).where(eq(boardBetaLinks.link, CLIP));
const blockStranger = () => db.insert(schema.userBlocks).values({ blockerId: AUTHOR, blockedId: STRANGER });

beforeEach(async () => {
  await db.execute(sql`TRUNCATE board_sessions, boardsesh_ticks, board_climbs, board_climb_stats, board_beta_links,
    beta_link_removals, beta_link_reports, content_privacy, users RESTART IDENTITY CASCADE`);
  await db
    .insert(schema.users)
    .values([AUTHOR, FOLLOWER, STRANGER, SETTER, PARTNER].map((id) => ({ id, name: id, email: `${id}@example.test` })));
  await db.insert(schema.userFollows).values({ followerId: FOLLOWER, followingId: AUTHOR });
  await db.insert(boardClimbs).values(
    [CLIMB, OTHER_CLIMB].map((uuid) => ({
      uuid,
      boardType: 'kilter',
      layoutId: 1,
      name: uuid,
      userId: SETTER,
      frames: 'p1r12',
      framesCount: 1,
      isListed: true,
      isDraft: false,
    })),
  );
  await db
    .insert(schema.boardSessions)
    .values({ id: SESSION, boardPath: 'kilter/1/10/1,20/40', createdByUserId: PARTNER, isPublic: true });
  const log = {
    comment: 'A session note',
    boardType: 'kilter',
    angle: 40,
    status: 'send' as const,
    sessionId: SESSION,
  };
  await db.insert(boardseshTicks).values([
    { ...log, uuid: LOG, userId: AUTHOR, climbUuid: CLIMB, difficulty: 20, climbedAt: '2026-10-01 10:00:00' },
    {
      ...log,
      uuid: OTHER_LOG,
      userId: PARTNER,
      climbUuid: OTHER_CLIMB,
      difficulty: 10,
      climbedAt: '2026-10-01 11:00:00',
    },
  ]);
  const clip = { boardType: 'kilter', angle: 40, isListed: true, createdAt: '2026-10-01T12:00:00.000Z' };
  await db.insert(boardBetaLinks).values([
    { ...clip, climbUuid: CLIMB, link: CLIP, createdByUserId: AUTHOR, tickUuid: LOG },
    { ...clip, climbUuid: OTHER_CLIMB, link: STAND_IN, createdByUserId: PARTNER, tickUuid: OTHER_LOG },
  ]);
});

type Case = { hide: () => Promise<unknown>; seenBy: Person[]; authorHiddenFrom?: Person[] };
const CASES: [string, Case][] = [
  ['nothing hidden', { hide: async () => undefined, seenBy: EVERYBODY }],
  [
    'a private author',
    { hide: hideAuthor, seenBy: [FOLLOWER, AUTHOR], authorHiddenFrom: [SIGNED_OUT, STRANGER, SETTER] },
  ],
  ['a log for followers', { hide: () => hideLog('followers'), seenBy: [FOLLOWER, AUTHOR] }],
  ['a log for its climber alone', { hide: () => hideLog('only_me'), seenBy: [AUTHOR] }],
  ['a clip for followers', { hide: () => hideClip('followers'), seenBy: [FOLLOWER, AUTHOR] }],
  ['a clip for its climber alone', { hide: () => hideClip('only_me'), seenBy: [AUTHOR] }],
  // Nor its climber: a list of beta asks who set the climb, not who climbed it.
  ['an unlisted climb', { hide: () => changeClimb({ isListed: false }), seenBy: [SETTER] }],
  ['a draft', { hide: () => changeClimb({ isDraft: true }), seenBy: [SETTER] }],
  ['a block', { hide: blockStranger, seenBy: [SIGNED_OUT, FOLLOWER, SETTER, AUTHOR], authorHiddenFrom: [STRANGER] }],
];

describe('the clips of a session', () => {
  it.each(CASES)('%s', async (_name, { hide, seenBy }) => {
    await hide();
    await expectSight(SESSION, (person) => (seenBy.includes(person) ? BOTH : ONLY_THE_STAND_IN));
  });

  // Saving a log for everybody says nothing about the clip on it.
  it.each([
    ['the log', showLog, showClip],
    ['the clip', showClip, showLog],
  ])('open directly but stay out of stranger discovery for a private climber (%s first)', async (_, one, other) => {
    await hideAuthor();
    await one();
    await expectSight(SESSION, (person) => (person === FOLLOWER || person === AUTHOR ? BOTH : ONLY_THE_STAND_IN));
    await other();
    await expectSight(SESSION, (person) =>
      person === FOLLOWER || person === AUTHOR ? BOTH : { page: BOTH.page, card: STAND_IN },
    );
  });

  it('follow the log when nobody is down as the author', async () => {
    await changeClip({ createdByUserId: null });
    await expectSight(SESSION, () => BOTH);
    await hideLog('only_me');
    await expectSight(SESSION, (person) => (person === AUTHOR ? BOTH : ONLY_THE_STAND_IN));
  });

  it('are found through an old id of the climb, and follow the climb it became', async () => {
    await db
      .insert(schema.boardClimbAliases)
      .values({ boardType: 'kilter', aliasUuid: OLD_ID, canonicalUuid: CLIMB, source: 'test' });
    await db.update(boardseshTicks).set({ climbUuid: OLD_ID }).where(eq(boardseshTicks.uuid, LOG));
    await expectSight(SESSION, () => BOTH);
    await changeClimb({ isListed: false });
    await expectSight(SESSION, (person) => (person === SETTER ? BOTH : ONLY_THE_STAND_IN));
  });

  it('leave out a synced link, which has no author and no log', async () => {
    await changeClip({ createdByUserId: null, tickUuid: null });
    await expectSight(SESSION, () => ONLY_THE_STAND_IN);
  });
});

// A clip that is on no log stands for a send of its author on that climb. The page
// has only attached clips, so this is about the card.
describe('a guessed clip on the card of a session', () => {
  const onCard = (link: string): Sight => ({ page: [], card: link });

  beforeEach(async () => {
    await db.update(boardBetaLinks).set({ tickUuid: null });
  });

  it('is picked for the harder send', async () => {
    await expectSight(SESSION, () => onCard(CLIP));
  });

  it('makes room when the log it would be shown with is hidden', async () => {
    await hideLog('only_me');
    await expectSight(SESSION, (person) => onCard(person === AUTHOR ? CLIP : STAND_IN));
  });

  it('makes room when the clip itself is hidden', async () => {
    await hideClip('followers');
    await expectSight(SESSION, (person) => onCard(person === AUTHOR || person === FOLLOWER ? CLIP : STAND_IN));
  });
});

// A day has one climber, so here both logs and both clips are the author's.
describe('the clips of a day', () => {
  beforeEach(async () => {
    await db.update(boardseshTicks).set({ sessionId: null, userId: AUTHOR });
    await db.update(boardBetaLinks).set({ createdByUserId: AUTHOR });
  });

  it.each(CASES)('%s', async (_name, { hide, seenBy, authorHiddenFrom = [] }) => {
    await hide();
    await expectSight(DAY, (person) => {
      // Anonymous visitors can open the day directly within the profile preview,
      // but cannot page through the author's daily cards.
      if (authorHiddenFrom.includes(person)) {
        return NOTHING;
      }
      const sight = seenBy.includes(person) ? BOTH : ONLY_THE_STAND_IN;
      return person === SIGNED_OUT ? { ...sight, card: null } : sight;
    });
  });
});
