import { randomUUID } from 'node:crypto';
import { graphql } from 'graphql';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { GET_GROUPED_NOTIFICATIONS, MARK_GROUP_NOTIFICATIONS_READ } from '@boardsesh/graphql/operations';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { schema as graphqlSchema } from '../graphql';
import { REPORT_ANSWER_NOTICE_TYPES } from '../graphql/resolvers/shared/notification-feed-types';
import { viewer } from './helpers/climb-video-world';

// One type that the feed's enum doesn't know, or one field that isn't there, costs an
// app its whole feed. So these ask what the apps out there ask, through the schema.

/** What app 2.4.0 asks for: the first one with a feed. Never change it. */
const FIRST_FEED = `query GetGroupedNotifications($limit: Int, $offset: Int) {
  groupedNotifications(limit: $limit, offset: $offset) {
    groups {
      uuid type entityType entityId actorCount actors { id displayName avatarUrl } commentBody climbName climbUuid
      boardType climbLayoutId climbAngle proposalUuid setterUsername gymName isRead createdAt
    }
    totalCount unreadCount hasMore
  }
}`;

let reader: string;
let follower: string;

async function run(source: string, variableValues: Record<string, unknown>) {
  const { data, errors } = await graphql({
    schema: graphqlSchema,
    source,
    variableValues,
    contextValue: viewer(reader),
  });
  expect(errors).toBeUndefined();
  return JSON.parse(JSON.stringify(data));
}

beforeEach(async () => {
  reader = randomUUID();
  follower = randomUUID();
  await db
    .insert(schema.users)
    .values([reader, follower].map((id) => ({ id, name: 'climber', email: id + '@example.test' })));
  await db.insert(schema.notifications).values([
    ...REPORT_ANSWER_NOTICE_TYPES.map((type) => ({
      uuid: randomUUID(),
      recipientId: reader,
      type,
      entityId: type + ' is about this',
    })),
    {
      uuid: randomUUID(),
      recipientId: reader,
      type: 'new_follower' as const,
      actorId: follower,
      entityId: reader,
    },
  ]);
});

describe('a notice about a report on a climber or a link', () => {
  it.each([
    ['the first app with a feed', FIRST_FEED],
    ['the app as it is now', GET_GROUPED_NOTIFICATIONS],
  ])('comes with everything else in the feed of %s', async (_app, source) => {
    const { groupedNotifications: feed } = await run(source, { limit: 20, offset: 0 });
    expect(feed).toMatchObject({ totalCount: 5, unreadCount: 5, hasMore: false });
    const { new_follower: followed, ...answers } = Object.fromEntries(
      feed.groups.map((group: { type: string }) => [group.type, group]),
    );
    expect(followed).toMatchObject({ actorCount: 1, actors: [{ id: follower }] });
    expect(Object.keys(answers).sort()).toEqual([...REPORT_ANSWER_NOTICE_TYPES].sort());
    for (const type of REPORT_ANSWER_NOTICE_TYPES) {
      expect(answers[type]).toMatchObject({
        entityType: null,
        entityId: type + ' is about this',
        actorCount: 0,
        actors: [],
        climbUuid: null,
        isRead: false,
      });
    }
  });

  it.each(REPORT_ANSWER_NOTICE_TYPES)('can be read: %s', async (type) => {
    const group = { type, entityType: null, entityId: type + ' is about this' };
    await expect(run(MARK_GROUP_NOTIFICATIONS_READ, group)).resolves.toEqual({ markGroupNotificationsRead: 1 });
    const { groupedNotifications: feed } = await run(GET_GROUPED_NOTIFICATIONS, {});
    expect(feed).toMatchObject({ totalCount: 5, unreadCount: 4 });
  });
});
