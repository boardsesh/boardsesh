import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { SUPPORTED_LOCALES } from '@boardsesh/i18n';
import { db } from '../db/client';
import { pubsub } from '../pubsub/index';
import { askFriend } from '../services/hosted-beta/friend-notices';
import { stopJobQueue } from '../services/job-queue';
import {
  startPushQueue,
  videoCommentNoticesWorld,
  type VideoCommentNoticesWorld,
} from './helpers/video-comment-notices-world';
import { transactionWithAfterCommit } from '../db/after-commit';

const { hostedBetaVideos: videos, notifications, users } = schema;
let world: VideoCommentNoticesWorld;
let owner: string;
let follower: string;

beforeAll(startPushQueue);
afterAll(stopJobQueue);
beforeEach(async () => {
  world = await videoCommentNoticesWorld();
  ({ owner, follower } = world.people);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** `userId` filmed `follower`, and the video is ready just now. */
async function ready(userId = owner, on?: Awaited<ReturnType<typeof world.addClimb>>) {
  const id = await world.addVideo({ userId, forUserId: follower, awaitingSince: new Date() }, on);
  await transactionWithAfterCommit(async (tx) => askFriend(tx, (await world.row(id))!));
  return id;
}

it('says who filmed them and on which climb, and opens that video', async () => {
  const live = vi.spyOn(pubsub, 'publishNotificationEvent');
  const token = await world.addPhone(follower);
  const id = await ready();
  const [notice] = await world.rowsFor(follower);
  await expect(world.deliver(follower)).resolves.toMatchObject([
    {
      to: token,
      title: 'Climb ' + world.on.climbUuid,
      body: 'owner filmed you. Watch it before it goes up.',
      data: { type: 'climb_video_for_you', notificationUuid: notice.uuid, videoId: id },
    },
  ]);
  await expect.poll(() => live.mock.calls.length).toBe(1);
  expect(live.mock.calls[0]).toMatchObject([
    follower,
    {
      notification: {
        type: 'climb_video_for_you',
        actorId: owner,
        actorDisplayName: 'owner',
        climbVideoNotice: { videoId: id },
      },
    },
  ]);
});

it('is one an hour from the same climber, and the rest is in the inbox', async () => {
  await world.addPhone(follower);
  for (let count = 0; count < 3; count += 1) {
    await ready();
  }
  await expect(world.deliver(follower)).resolves.toHaveLength(1);
  await expect(world.rowsFor(follower)).resolves.toHaveLength(3);
  await ready(world.people.stranger);
  await expect(world.deliver(follower)).resolves.toMatchObject([{ body: expect.stringContaining('stranger') }]);
  await world.letPass(follower, 61);
  await ready();
  await expect(world.deliver(follower)).resolves.toHaveLength(1);
});

it('is one when several are ready at the same moment', async () => {
  await world.addPhone(follower);
  await Promise.all([ready(), ready(), ready()]);
  await expect(world.queuedFor(follower)).resolves.toHaveLength(1);
});

it.each<[string, (id: string) => Promise<unknown>]>([
  ['was answered', (id) => db.update(videos).set({ awaitingSince: null }).where(eq(videos.id, id))],
  ['was cancelled', (id) => db.update(videos).set({ userId: null }).where(eq(videos.id, id))],
  [
    'was read',
    () => db.update(notifications).set({ readAt: new Date() }).where(eq(notifications.recipientId, follower)),
  ],
  [
    'is from somebody they blocked',
    () => db.insert(schema.userBlocks).values({ blockerId: follower, blockedId: owner }),
  ],
  ['came while watching is off', async () => vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-watching=false')],
])('is not sent any more when it %s', async (_name, happen) => {
  await world.addPhone(follower);
  await happen(await ready());
  await expect(world.deliver(follower)).resolves.toEqual([]);
});

it.each(SUPPORTED_LOCALES)('is worded in %s', async (locale) => {
  await db.update(users).set({ name: "Kim $' $& $`" }).where(eq(users.id, owner));
  await world.addPhone(follower, locale);
  await ready();
  const [{ title, body }] = await world.deliver(follower);
  expect(title).toBeTruthy();
  expect(body).toContain("Kim $' $& $`");
  expect(body).not.toContain('{{');
});
