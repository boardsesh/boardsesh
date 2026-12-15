/**
 * Real-DB coverage for the Logbook's session headers (epic #8761): the ascent
 * feeds' `sessionId` per row and `sessions[]` per page. A session id is its
 * invite link, so only the climber or a viewer the session is listed for gets
 * it, and the totals count only this climber's ticks the viewer may read.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';
import type { GraphQLResolveInfo, OperationDefinitionNode } from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import { getGradeLabel } from '@boardsesh/db/queries';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import type { ConnectionContext, LogbookSession } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { schema as executableSchema } from '../graphql/index';
import { logbookSessionFeedQueries } from '../graphql/resolvers/social/session-summaries';

// `graphql` resolves to two module instances under the test transform; the
// schema was built with the CJS copy, so `execute` comes from the same one.
const { execute, parse } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

const CLIMBER = 'logbook-sessions-climber';
const CREWMATE = 'logbook-sessions-crewmate';
const STRANGER = 'logbook-sessions-stranger';
const JOINER = 'logbook-sessions-joiner';
const LONG_CLIMBER = 'logbook-sessions-long-climber';
const PRIVATE_CLIMBER = 'logbook-sessions-private-climber';
const CLIMB_A = 'logbook-sessions-climb-a';
const CLIMB_B = 'logbook-sessions-climb-b';

const PUBLIC_SESSION = 'logbook-sessions-public';
const PRIVATE_SESSION = 'logbook-sessions-private';
const UNLISTED_SESSION = 'logbook-sessions-unlisted';
const INFERRED_SESSION = 'logbook-sessions-inferred';
const LIVE_SESSION = 'logbook-sessions-live';
const LONG_SESSION = 'logbook-sessions-long';
const HOSTED_SESSION = 'logbook-sessions-hosted';
const HIDDEN_TICK = 'logbook-sessions-inferred-hidden';

const SESSION_FIELDS = `sessionId origin isLive name firstTickAt lastTickAt durationMinutes boardTypes wallLabels
  participantCount climbCount tickCount totalSends totalFlashes hardestGrade hardestDifficulty upvotes commentCount`;
const FLAT_FEED = `query Flat($userId: ID!, $input: AscentFeedInput) {
  userAscentsFeed(userId: $userId, input: $input) { totalCount hasMore items { uuid status sessionId } sessions { ${SESSION_FIELDS} } }
}`;
const GROUPED_FEED = `query Grouped($userId: ID!, $input: AscentFeedInput) {
  userGroupedAscentsFeed(userId: $userId, input: $input) { groups { key items { uuid sessionId } } sessions { ${SESSION_FIELDS} } }
}`;

type FeedItem = { uuid: string; status: string; sessionId: string | null };
type FlatPage = { totalCount: number; hasMore: boolean; items: FeedItem[]; sessions: LogbookSession[] };
type GroupedPage = { groups: Array<{ key: string; items: FeedItem[] }>; sessions: LogbookSession[] };

const viewer = (userId: string | null): ConnectionContext =>
  ({ connectionId: `logbook-sessions-${userId ?? 'anon'}`, isAuthenticated: !!userId, userId }) as ConnectionContext;

async function run<T>(document: string, reader: string | null, variables: Record<string, unknown>): Promise<T> {
  const result = await execute({
    schema: executableSchema,
    document: parse(document),
    variableValues: variables,
    contextValue: viewer(reader),
  });
  expect(result.errors ?? []).toEqual([]);
  return Object.values(result.data ?? {})[0] as T;
}

/** The client marks completeness from summaries: every id on a row has one, and nothing more. */
function expectSummaryPerRowSession(items: FeedItem[], sessions: LogbookSession[]) {
  const rowSessionIds = new Set(items.flatMap((item) => (item.sessionId ? [item.sessionId] : [])));
  expect(sessions.map((session) => session.sessionId).sort()).toEqual(Array.from(rowSessionIds).sort());
}

async function flatFeed(reader: string | null, input: Record<string, unknown> = {}, userId = CLIMBER) {
  const page = await run<FlatPage>(FLAT_FEED, reader, { userId, input: { limit: 50, ...input } });
  expectSummaryPerRowSession(page.items, page.sessions);
  return page;
}
async function groupedFeed(reader: string | null, input: Record<string, unknown> = {}) {
  const page = await run<GroupedPage>(GROUPED_FEED, reader, { userId: CLIMBER, input: { limit: 50, ...input } });
  expectSummaryPerRowSession(
    page.groups.flatMap((group) => group.items),
    page.sessions,
  );
  return page;
}
// A tick logged on no board reads as its climb's layout, as the Logbook row does.
const LAYOUT_LABEL = getLayoutDisplayName('kilter', 1);
const summary = (page: { sessions: LogbookSession[] }, sessionId: string) =>
  page.sessions.find((session) => session.sessionId === sessionId);
const rowSession = (page: FlatPage, uuid: string) => page.items.find((item) => item.uuid === uuid)?.sessionId;

let tickSequence = 0;
async function insertTick(
  sessionId: string | null,
  options: {
    uuid?: string;
    userId?: string;
    climbUuid?: string;
    angle?: number;
    status?: 'flash' | 'send' | 'attempt';
    difficulty?: number | null;
    climbedAt: string;
    boardId?: number | null;
  },
) {
  tickSequence += 1;
  const uuid = options.uuid ?? `logbook-sessions-tick-${tickSequence}`;
  await db.insert(dbSchema.boardseshTicks).values({
    uuid,
    userId: options.userId ?? CLIMBER,
    climbUuid: options.climbUuid ?? CLIMB_A,
    boardType: 'kilter',
    angle: options.angle ?? 40,
    status: options.status ?? 'send',
    attemptCount: 1,
    difficulty: options.difficulty ?? null,
    climbedAt: options.climbedAt,
    sessionId,
    boardId: options.boardId ?? null,
  });
  return uuid;
}

async function insertSession(
  id: string,
  options: { createdBy?: string; origin?: 'explicit' | 'inferred'; name?: string; live?: boolean } = {},
) {
  await db.insert(dbSchema.boardSessions).values({
    id,
    boardPath: options.origin === 'inferred' ? null : 'kilter/1/10/1/40',
    createdByUserId: options.createdBy ?? CLIMBER,
    origin: options.origin ?? 'explicit',
    name: options.name ?? null,
    status: options.live ? 'active' : 'ended',
    endedAt: options.live ? null : new Date('2026-11-30T00:00:00Z'),
  });
}

async function setSessionAudience(sessionId: string, audience: 'only_me' | 'unlisted', ownerId = CLIMBER) {
  await db.insert(dbSchema.resourcePrivacy).values({ kind: 'session', resourceId: sessionId, ownerId, audience });
}

// The shared setup truncates board_sessions and its participants before every
// test, so the sessions are seeded again each time (ticks survive).
async function seedSessions() {
  await insertSession(PUBLIC_SESSION, { name: 'Comp prep' });
  await insertSession(PRIVATE_SESSION, { name: 'Private projecting' });
  await insertSession(UNLISTED_SESSION, { name: 'Link only' });
  await db.insert(dbSchema.boardSessionParticipants).values({ sessionId: UNLISTED_SESSION, userId: JOINER });
  await insertSession(INFERRED_SESSION, { origin: 'inferred' });
  await insertSession(LIVE_SESSION, { live: true });
}
beforeEach(seedSessions);

let publicBoardId: number;
let privateBoardId: number;
const publicTickUuids: string[] = [];

beforeAll(async () => {
  await db.insert(dbSchema.users).values(
    [CLIMBER, CREWMATE, STRANGER, JOINER, LONG_CLIMBER, PRIVATE_CLIMBER].map((id) => ({
      id,
      email: `${id}@test.com`,
      name: id,
    })),
  );
  await db.insert(dbSchema.boardClimbs).values(
    [CLIMB_A, CLIMB_B].map((uuid) => ({
      uuid,
      boardType: 'kilter',
      layoutId: 1,
      name: uuid,
      isListed: true,
      isDraft: false,
      frames: 'p1r1',
    })),
  );
  const boardBase = { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1' };
  const boards = await db
    .insert(dbSchema.userBoards)
    .values([
      {
        ...boardBase,
        uuid: 'logbook-sessions-garage',
        slug: 'logbook-sessions-garage',
        ownerId: CLIMBER,
        name: 'Garage Wall',
        isPublic: true,
      },
      {
        ...boardBase,
        uuid: 'logbook-sessions-cave',
        slug: 'logbook-sessions-cave',
        ownerId: CREWMATE,
        name: 'Secret Cave',
        isPublic: false,
      },
    ])
    .returning({ id: dbSchema.userBoards.id });
  [publicBoardId, privateBoardId] = boards.map((board) => board.id);
  await seedSessions();

  // A public explicit session on two walls, with a crewmate whose ticks never
  // reach the climber's totals, high-fives and a comment.
  publicTickUuids.push(
    await insertTick(PUBLIC_SESSION, { climbedAt: '2026-11-01T10:00:00Z', difficulty: 20, boardId: publicBoardId }),
    await insertTick(PUBLIC_SESSION, { climbedAt: '2026-11-01T10:30:00Z', status: 'attempt', difficulty: 24 }),
    await insertTick(PUBLIC_SESSION, {
      climbedAt: '2026-11-01T11:35:00Z',
      climbUuid: CLIMB_B,
      angle: 45,
      status: 'flash',
      difficulty: 22,
      boardId: privateBoardId,
    }),
    // A repeat of the first climb at the same angle: one more tick, not one more climb.
    await insertTick(PUBLIC_SESSION, { climbedAt: '2026-11-01T11:00:00Z', difficulty: 20 }),
  );
  await insertTick(PUBLIC_SESSION, { userId: CREWMATE, climbedAt: '2026-11-01T10:10:00Z', difficulty: 26 });
  await insertTick(PUBLIC_SESSION, { userId: CREWMATE, climbedAt: '2026-11-01T10:20:00Z', status: 'flash' });
  await db.insert(dbSchema.voteCounts).values({
    entityType: 'session',
    entityId: PUBLIC_SESSION,
    upvotes: 4,
    downvotes: 0,
    score: 4,
    hotScore: 0,
    createdAt: new Date(),
  });
  await db.insert(dbSchema.comments).values({
    uuid: 'logbook-sessions-comment',
    userId: STRANGER,
    entityType: 'session',
    entityId: PUBLIC_SESSION,
    body: 'Strong',
  });

  await setSessionAudience(PRIVATE_SESSION, 'only_me');
  await insertTick(PRIVATE_SESSION, { uuid: 'logbook-sessions-private-tick', climbedAt: '2026-11-02T10:00:00Z' });

  await setSessionAudience(UNLISTED_SESSION, 'unlisted');
  await insertTick(UNLISTED_SESSION, { uuid: 'logbook-sessions-unlisted-tick', climbedAt: '2026-11-03T10:00:00Z' });

  await insertTick(INFERRED_SESSION, { climbedAt: '2026-11-04T10:00:00Z', difficulty: 18 });
  await insertTick(INFERRED_SESSION, {
    uuid: HIDDEN_TICK,
    climbedAt: '2026-11-04T10:40:00Z',
    climbUuid: CLIMB_B,
    status: 'flash',
    difficulty: 25,
  });
  await db
    .insert(dbSchema.contentPrivacy)
    .values({ entityType: 'tick', entityId: HIDDEN_TICK, ownerId: CLIMBER, audience: 'only_me' });

  await insertTick(LIVE_SESSION, { uuid: 'logbook-sessions-live-tick', climbedAt: '2026-11-05T10:00:00Z' });
  await insertTick(null, { uuid: 'logbook-sessions-loose-tick', climbedAt: '2026-11-06T10:00:00Z' });
});

describe('the climber reading their own logbook', () => {
  it('gets every session id and whole-session summaries over only their own ticks', async () => {
    const page = await flatFeed(CLIMBER);
    for (const uuid of publicTickUuids) {
      expect(rowSession(page, uuid)).toBe(PUBLIC_SESSION);
    }
    expect(rowSession(page, 'logbook-sessions-private-tick')).toBe(PRIVATE_SESSION);
    expect(rowSession(page, 'logbook-sessions-unlisted-tick')).toBe(UNLISTED_SESSION);
    expect(rowSession(page, 'logbook-sessions-loose-tick')).toBeNull();

    expect(summary(page, PUBLIC_SESSION)).toEqual({
      sessionId: PUBLIC_SESSION,
      origin: 'explicit',
      isLive: false,
      name: 'Comp prep',
      firstTickAt: '2026-11-01T10:00:00.000Z',
      lastTickAt: '2026-11-01T11:35:00.000Z',
      durationMinutes: 95,
      boardTypes: ['kilter'],
      // The climber's own logbook names every wall they climbed on; a tick on
      // no board reads as the layout, and two angles on one wall are one label.
      wallLabels: ['Garage Wall', LAYOUT_LABEL, 'Secret Cave'].sort((left, right) => left.localeCompare(right)),
      participantCount: 2,
      climbCount: 2,
      tickCount: 4,
      totalSends: 3,
      totalFlashes: 1,
      // The attempt at difficulty 24 is not a send, and the crewmate's 26 is not theirs.
      hardestGrade: getGradeLabel(22, 'kilter'),
      hardestDifficulty: 22,
      upvotes: 4,
      commentCount: 1,
    });
    expect(page.sessions.map((session) => session.sessionId)).toEqual([
      LIVE_SESSION,
      INFERRED_SESSION,
      UNLISTED_SESSION,
      PRIVATE_SESSION,
      PUBLIC_SESSION,
    ]);
  });

  it('counts their own hidden tick and marks inferred and live sessions', async () => {
    const page = await flatFeed(CLIMBER);
    expect(summary(page, INFERRED_SESSION)).toMatchObject({
      origin: 'inferred',
      isLive: false,
      name: null,
      tickCount: 2,
      totalFlashes: 1,
      hardestDifficulty: 25,
      durationMinutes: 40,
    });
    expect(summary(page, LIVE_SESSION)).toMatchObject({ origin: 'explicit', isLive: true, durationMinutes: null });
  });
});

describe('another viewer', () => {
  it('gets a public session’s id and only the climber’s ticks they may read', async () => {
    const page = await flatFeed(STRANGER);
    expect(rowSession(page, publicTickUuids[0])).toBe(PUBLIC_SESSION);
    expect(summary(page, PUBLIC_SESSION)).toMatchObject({
      tickCount: 4,
      totalSends: 3,
      participantCount: 2,
      upvotes: 4,
      commentCount: 1,
      // A wall the viewer may not see named reads as its layout, as on its row.
      wallLabels: ['Garage Wall', LAYOUT_LABEL].sort((left, right) => left.localeCompare(right)),
    });
  });

  it('gets no id and no summary for a private or unlisted session, and never a live pill', async () => {
    const page = await flatFeed(STRANGER);
    expect(rowSession(page, 'logbook-sessions-private-tick')).toBeNull();
    expect(rowSession(page, 'logbook-sessions-unlisted-tick')).toBeNull();
    expect(summary(page, PRIVATE_SESSION)).toBeUndefined();
    expect(summary(page, UNLISTED_SESSION)).toBeUndefined();
    expect(summary(page, LIVE_SESSION)).toMatchObject({ isLive: false });
    // Tick uuids share the fixture prefix, so check every session field, not the page.
    const serialized = JSON.stringify([page.sessions, page.items.map((item) => item.sessionId)]);
    expect(serialized).not.toContain(PRIVATE_SESSION);
    expect(serialized).not.toContain(UNLISTED_SESSION);
    expect(serialized).not.toContain('Private projecting');
    expect(serialized).not.toContain('Link only');
  });

  it('gets an unlisted session they joined', async () => {
    const page = await flatFeed(JOINER);
    expect(rowSession(page, 'logbook-sessions-unlisted-tick')).toBe(UNLISTED_SESSION);
    expect(summary(page, UNLISTED_SESSION)).toMatchObject({ name: 'Link only', tickCount: 1 });
    expect(rowSession(page, 'logbook-sessions-private-tick')).toBeNull();
  });

  it('never counts a hidden tick, signed out or in', async () => {
    for (const reader of [STRANGER, null]) {
      const page = await flatFeed(reader);
      expect(page.items.map((item) => item.uuid)).not.toContain(HIDDEN_TICK);
      expect(summary(page, INFERRED_SESSION)).toMatchObject({
        tickCount: 1,
        totalFlashes: 0,
        climbCount: 1,
        hardestDifficulty: 18,
        durationMinutes: null,
      });
    }
  });
});

describe('a session the climber does not host, and a private account', () => {
  it('keeps a crewmate’s unlisted session from a stranger, not from the climber', async () => {
    await insertSession(HOSTED_SESSION, { createdBy: CREWMATE, name: 'Cave night' });
    await setSessionAudience(HOSTED_SESSION, 'unlisted', CREWMATE);
    await db.insert(dbSchema.boardSessionParticipants).values({ sessionId: HOSTED_SESSION, userId: CLIMBER });
    const tickUuid = await insertTick(HOSTED_SESSION, { climbedAt: '2026-11-07T10:00:00Z' });
    expect(rowSession(await flatFeed(CLIMBER), tickUuid)).toBe(HOSTED_SESSION);
    expect(rowSession(await flatFeed(CREWMATE), tickUuid)).toBe(HOSTED_SESSION);
    for (const reader of [STRANGER, null]) {
      const page = await flatFeed(reader);
      expect(page.items.map((item) => item.uuid)).toContain(tickUuid);
      expect(rowSession(page, tickUuid)).toBeNull();
      expect(JSON.stringify(page.sessions)).not.toContain('Cave night');
    }
  });

  it('gives a private account’s public tick no session, except to a follower', async () => {
    await db.insert(dbSchema.userProfiles).values({ userId: PRIVATE_CLIMBER, isPrivate: true, privacyRevision: 2 });
    await db.insert(dbSchema.userFollows).values({ followerId: JOINER, followingId: PRIVATE_CLIMBER });
    await insertSession('logbook-sessions-open', { createdBy: CREWMATE, name: 'Open night' });
    const options = { userId: PRIVATE_CLIMBER, climbedAt: '2026-11-08T10:00:00Z' };
    const tickUuid = await insertTick('logbook-sessions-open', options);
    await db.insert(dbSchema.contentPrivacy).values({
      entityType: 'tick',
      entityId: tickUuid,
      ownerId: PRIVATE_CLIMBER,
      audience: 'public',
      publicConsentRevision: 2,
    });
    for (const reader of [STRANGER, null]) {
      const page = await flatFeed(reader, {}, PRIVATE_CLIMBER);
      expect(page.items.map((item) => item.uuid)).toEqual([tickUuid]);
      expect(rowSession(page, tickUuid)).toBeNull();
      expect(page.sessions).toEqual([]);
    }
    for (const reader of [JOINER, PRIVATE_CLIMBER]) {
      const page = await flatFeed(reader, {}, PRIVATE_CLIMBER);
      expect(rowSession(page, tickUuid)).toBe('logbook-sessions-open');
      expect(summary(page, 'logbook-sessions-open')).toMatchObject({ name: 'Open night', tickCount: 1 });
    }
  });
});

describe('filters and paging', () => {
  it('keeps whole-session totals under a filter', async () => {
    const page = await flatFeed(CLIMBER, { statusMode: 'attempt' });
    expect(page.items.map((item) => item.status)).toEqual(['attempt']);
    expect(page.sessions.map((session) => session.sessionId)).toEqual([PUBLIC_SESSION]);
    expect(summary(page, PUBLIC_SESSION)).toMatchObject({ tickCount: 4, totalSends: 3, climbCount: 2 });
  });

  it('sends the same totals for a 300-tick session on every page', async () => {
    await insertSession(LONG_SESSION, { createdBy: LONG_CLIMBER, origin: 'inferred' });
    const start = Date.parse('2026-11-10T08:00:00Z');
    const statuses = ['flash', 'send', 'attempt'] as const;
    await db.insert(dbSchema.boardseshTicks).values(
      Array.from({ length: 300 }, (_, index) => ({
        uuid: `logbook-sessions-long-${index}`,
        userId: LONG_CLIMBER,
        climbUuid: index % 2 === 0 ? CLIMB_A : CLIMB_B,
        boardType: 'kilter',
        angle: index % 4 < 2 ? 40 : 45,
        status: statuses[index % 3],
        attemptCount: 1,
        difficulty: 16 + (index % 5),
        climbedAt: new Date(start + index * 60_000).toISOString(),
        sessionId: LONG_SESSION,
      })),
    );
    const expected = {
      sessionId: LONG_SESSION,
      tickCount: 300,
      totalSends: 200,
      totalFlashes: 100,
      climbCount: 4,
      hardestDifficulty: 20,
      firstTickAt: '2026-11-10T08:00:00.000Z',
      lastTickAt: '2026-11-10T12:59:00.000Z',
      durationMinutes: 299,
    };
    for (const offset of [0, 20, 140, 280]) {
      const page = await flatFeed(STRANGER, { limit: 20, offset }, LONG_CLIMBER);
      expect(page.items).toHaveLength(20);
      expect(page.items.every((item) => item.sessionId === LONG_SESSION)).toBe(true);
      expect(page.sessions).toHaveLength(1);
      expect(page.sessions[0]).toMatchObject(expected);
    }
    const filtered = await flatFeed(STRANGER, { limit: 20, statusMode: 'send', climbName: CLIMB_B }, LONG_CLIMBER);
    expect(filtered.items.length).toBeGreaterThan(0);
    expect(filtered.sessions[0]).toMatchObject(expected);
  });
});

describe('the grouped feed', () => {
  it('carries session ids on group items and the same summaries', async () => {
    const [ownerPage, strangerPage, flatOwnerPage] = await Promise.all([
      groupedFeed(CLIMBER),
      groupedFeed(STRANGER),
      flatFeed(CLIMBER),
    ]);
    const ownerItems = ownerPage.groups.flatMap((group) => group.items);
    expect(ownerItems.find((item) => item.uuid === 'logbook-sessions-private-tick')?.sessionId).toBe(PRIVATE_SESSION);
    expect(ownerPage.sessions).toEqual(flatOwnerPage.sessions);

    const strangerItems = strangerPage.groups.flatMap((group) => group.items);
    expect(strangerItems.find((item) => item.uuid === publicTickUuids[0])?.sessionId).toBe(PUBLIC_SESSION);
    expect(strangerItems.find((item) => item.uuid === 'logbook-sessions-private-tick')?.sessionId).toBeNull();
    expect(summary(strangerPage, PRIVATE_SESSION)).toBeUndefined();
    expect(summary(strangerPage, PUBLIC_SESSION)).toMatchObject({
      tickCount: 4,
      wallLabels: ['Garage Wall', LAYOUT_LABEL].sort((left, right) => left.localeCompare(right)),
    });
  });
});

describe('older clients', () => {
  it('do no session work when they select neither field', async () => {
    const document = parse(`query { userAscentsFeed(userId: "${CLIMBER}") { items { uuid } } }`);
    const operation = document.definitions[0] as OperationDefinitionNode;
    const info = { fieldNodes: operation.selectionSet.selections, fragments: {} } as unknown as GraphQLResolveInfo;
    const page = await logbookSessionFeedQueries.userAscentsFeed(
      null,
      { userId: CLIMBER, input: { limit: 50 } },
      viewer(CLIMBER),
      info,
    );
    expect(page.sessions).toEqual([]);
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.every((item) => !('sessionId' in item))).toBe(true);
  });
});
