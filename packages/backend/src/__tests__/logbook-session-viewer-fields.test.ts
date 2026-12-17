/**
 * Real-DB coverage for the two viewer-relative fields the Logbook's session
 * headers read (epic #8761): `LogbookSession.viewerCanEdit`, which gates
 * Rename and Edit with updateSession's own rule, and `AscentFeedItem.importedFrom`,
 * which names the service a tick was imported from on the climber's own logbook.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { schema as executableSchema } from '../graphql/index';

// `graphql` resolves to two module instances under the test transform; the
// schema was built with the CJS copy, so `execute` comes from the same one.
const { execute, parse } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

const CLIMBER = 'logbook-viewer-fields-climber';
const HOST = 'logbook-viewer-fields-host';
const STRANGER = 'logbook-viewer-fields-stranger';
const CLIMB = 'logbook-viewer-fields-climb';
const OWN_SESSION = 'logbook-viewer-fields-own';
const INFERRED_SESSION = 'logbook-viewer-fields-inferred';
const HOSTED_SESSION = 'logbook-viewer-fields-hosted';

const FLAT_FEED = `query Flat($userId: ID!, $input: AscentFeedInput) {
  userAscentsFeed(userId: $userId, input: $input) {
    items { uuid sessionId importedFrom }
    sessions { sessionId viewerCanEdit viewerCanShareArtwork }
  }
}`;
const GROUPED_FEED = `query Grouped($userId: ID!, $input: AscentFeedInput) {
  userGroupedAscentsFeed(userId: $userId, input: $input) {
    groups { items { uuid importedFrom } }
    sessions { sessionId viewerCanEdit viewerCanShareArtwork }
  }
}`;

type FlatPage = {
  items: Array<{ uuid: string; sessionId: string | null; importedFrom: string | null }>;
  sessions: Array<{ sessionId: string; viewerCanEdit: boolean; viewerCanShareArtwork: boolean }>;
};
type GroupedPage = {
  groups: Array<{ items: Array<{ uuid: string; importedFrom: string | null }> }>;
  sessions: Array<{ sessionId: string; viewerCanEdit: boolean; viewerCanShareArtwork: boolean }>;
};

const viewer = (userId: string | null): ConnectionContext =>
  ({
    connectionId: `logbook-viewer-fields-${userId ?? 'anon'}`,
    isAuthenticated: !!userId,
    userId,
  }) as ConnectionContext;

async function run<T>(document: string, reader: string | null): Promise<T> {
  const result = await execute({
    schema: executableSchema,
    document: parse(document),
    variableValues: { userId: CLIMBER, input: { limit: 50 } },
    contextValue: viewer(reader),
  });
  expect(result.errors ?? []).toEqual([]);
  return Object.values(result.data ?? {})[0] as T;
}

const canEdit = (page: { sessions: FlatPage['sessions'] }) =>
  Object.fromEntries(page.sessions.map((session) => [session.sessionId, session.viewerCanEdit]));
const importedFrom = (items: Array<{ uuid: string; importedFrom: string | null }>) =>
  Object.fromEntries(items.map((item) => [item.uuid, item.importedFrom]));

type TickOrigin = (typeof dbSchema.tickOriginEnum.enumValues)[number];

async function insertTick(uuid: string, sessionId: string | null, climbedAt: string, origin: TickOrigin = 'native') {
  await db.insert(dbSchema.boardseshTicks).values({
    uuid,
    userId: CLIMBER,
    climbUuid: CLIMB,
    // One climb for every tick: the mapping reads origin, and only Aurora origins read the board type.
    boardType: 'kilter',
    angle: 40,
    status: 'send',
    attemptCount: 1,
    climbedAt,
    sessionId,
    origin,
  });
}

// The shared setup truncates board_sessions before every test, so the sessions
// are seeded again each time (ticks survive).
async function seedSessions() {
  await db.insert(dbSchema.boardSessions).values([
    { id: OWN_SESSION, boardPath: 'kilter/1/10/1/40', createdByUserId: CLIMBER, origin: 'explicit', status: 'ended' },
    { id: INFERRED_SESSION, boardPath: null, createdByUserId: CLIMBER, origin: 'inferred', status: 'ended' },
    { id: HOSTED_SESSION, boardPath: 'kilter/1/10/1/40', createdByUserId: HOST, origin: 'explicit', status: 'ended' },
  ]);
  await db.insert(dbSchema.boardSessionParticipants).values({ sessionId: HOSTED_SESSION, userId: CLIMBER });
}
beforeEach(seedSessions);

beforeAll(async () => {
  await db
    .insert(dbSchema.users)
    .values([CLIMBER, HOST, STRANGER].map((id) => ({ id, email: `${id}@test.com`, name: id })));
  await db.insert(dbSchema.boardClimbs).values({
    uuid: CLIMB,
    boardType: 'kilter',
    layoutId: 1,
    name: CLIMB,
    isListed: true,
    isDraft: false,
    frames: 'p1r1',
  });
  await seedSessions();
  await insertTick('logbook-viewer-fields-own-tick', OWN_SESSION, '2026-11-01T10:00:00Z');
  await insertTick('logbook-viewer-fields-inferred-tick', INFERRED_SESSION, '2026-11-02T10:00:00Z');
  await insertTick('logbook-viewer-fields-hosted-tick', HOSTED_SESSION, '2026-11-03T10:00:00Z');
  await insertTick('logbook-viewer-fields-aurora', null, '2026-10-01T10:00:00Z', 'aurora_pull');
  await insertTick('logbook-viewer-fields-kilter', null, '2026-10-02T10:00:00Z', 'kilter_pull');
  await insertTick('logbook-viewer-fields-json', null, '2026-10-03T10:00:00Z', 'json_import');
  await insertTick('logbook-viewer-fields-moon', null, '2026-10-04T10:00:00Z', 'moonboard_import');
  await insertTick('logbook-viewer-fields-native', null, '2026-10-05T10:00:00Z');
});

describe('viewerCanShareArtwork', () => {
  it('offers completed sessions on your own logbook, including sessions hosted by another climber', async () => {
    const page = await run<FlatPage>(FLAT_FEED, CLIMBER);
    expect(
      page.sessions
        .filter((session) => session.viewerCanShareArtwork)
        .map((session) => session.sessionId)
        .sort(),
    ).toEqual([OWN_SESSION, INFERRED_SESSION, HOSTED_SESSION].sort());
    const visiting = await run<FlatPage>(FLAT_FEED, HOST);
    expect(visiting.sessions.some((session) => session.viewerCanShareArtwork)).toBe(false);
  });
});

describe('viewerCanEdit', () => {
  it('is true only for sessions the viewer created, inferred ones included', async () => {
    expect(canEdit(await run<FlatPage>(FLAT_FEED, CLIMBER))).toEqual({
      [OWN_SESSION]: true,
      [INFERRED_SESSION]: true,
      [HOSTED_SESSION]: false,
    });
  });

  it('follows the creator on another climber’s logbook, and is never true signed out', async () => {
    expect(canEdit(await run<FlatPage>(FLAT_FEED, HOST))[HOSTED_SESSION]).toBe(true);
    expect(Object.values(canEdit(await run<FlatPage>(FLAT_FEED, STRANGER)))).not.toContain(true);
    expect(Object.values(canEdit(await run<FlatPage>(FLAT_FEED, null)))).not.toContain(true);
  });
});

describe('importedFrom', () => {
  const expected = {
    'logbook-viewer-fields-aurora': 'kilter',
    'logbook-viewer-fields-kilter': 'kilter',
    'logbook-viewer-fields-json': 'kilter',
    'logbook-viewer-fields-moon': 'moonboard',
    'logbook-viewer-fields-native': null,
    'logbook-viewer-fields-own-tick': null,
  };

  it('names the importing service on the climber’s own logbook, on both feeds', async () => {
    expect(importedFrom((await run<FlatPage>(FLAT_FEED, CLIMBER)).items)).toMatchObject(expected);
    const grouped = await run<GroupedPage>(GROUPED_FEED, CLIMBER);
    expect(importedFrom(grouped.groups.flatMap((group) => group.items))).toMatchObject(expected);
  });

  it('is null for everyone else', async () => {
    for (const reader of [STRANGER, null]) {
      const values = Object.values(importedFrom((await run<FlatPage>(FLAT_FEED, reader)).items));
      expect(values.length).toBeGreaterThan(0);
      expect(values.every((value) => value === null)).toBe(true);
    }
  });
});
