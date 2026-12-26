import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { climbVideoLogCondition } from '@boardsesh/db/queries';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbVideoLogs, type LogAudience } from './helpers/climb-video-logs';
import { climbVideoSight, everybody, watchedBy, type Person } from './helpers/climb-video-sight';
import { climbVideoWorld, switchVideosOn, type ClimbVideoWorld } from './helpers/climb-video-world';

const { boardseshTicks: ticks, hostedBetaVideos: videos, userProfiles } = schema;
type Target = { boardName: string; climbUuid: string };
let world: ClimbVideoWorld;
let on: Target;
const logs = () => climbVideoLogs(world);
const expectSight = (id: string, expected: Parameters<ReturnType<typeof climbVideoSight>['expectSight']>[2], at = on) =>
  climbVideoSight(world).expectSight(id, at, expected);

const followers: Person[] = ['follower', 'insider', 'owner'];
const setProfile = (change: Partial<typeof userProfiles.$inferInsert>) =>
  db
    .insert(userProfiles)
    .values({ userId: world.people.owner, ...change })
    .onConflictDoUpdate({ target: userProfiles.userId, set: change });

beforeEach(async () => {
  await db.delete(videos);
  world = await climbVideoWorld();
  on = await world.addClimb();
  switchVideosOn();
});

afterEach(() => vi.unstubAllEnvs());

describe('who watches a video that is on a log', () => {
  type Case = { log?: LogAudience; video?: LogAudience; isPrivate?: boolean; consent?: number; expected: Person[] };
  it.each<[string, Case]>([
    ['a log like any other', { expected: everybody }],
    ['a log for followers', { log: 'followers', expected: followers }],
    ['a log for its climber alone', { log: 'only_me', expected: ['owner'] }],
    ['a log of a private account', { isPrivate: true, expected: followers }],
    ['a public log of a private account', { isPrivate: true, log: 'public', consent: 0, expected: everybody }],
    ['one that was public before the account went private', { isPrivate: true, log: 'public', expected: followers }],
    // One setting for the two: nothing that is left of the video's own counts.
    ['a public log, whatever the video said before', { video: 'only_me', expected: everybody }],
    ['a closed log, whatever the video said before', { log: 'only_me', video: 'public', expected: ['owner'] }],
  ])('%s', async (_name, { log, video, isPrivate, consent, expected }) => {
    const tickUuid = await logs().addLog(on);
    const id = await world.addVideo(on, { tickUuid });
    if (isPrivate) {
      await setProfile({ isPrivate });
    }
    if (log) {
      await logs().setAudience(tickUuid, log, 'tick', world.people.owner, consent);
    }
    if (video) {
      await logs().setAudience(id, video, 'beta');
    }
    await expectSight(id, watchedBy(...expected));
  });

  it('follows the log at once, both ways', async () => {
    const tickUuid = await logs().addLog(on);
    const id = await world.addVideo(on, { tickUuid });
    await logs().setAudience(tickUuid, 'only_me');
    await expectSight(id, watchedBy('owner'));
    await logs().setAudience(tickUuid, 'followers');
    await expectSight(id, watchedBy(...followers));
    await logs().setAudience(tickUuid, 'public');
    await expectSight(id, watchedBy(...everybody));
  });

  it('is its climber alone while the log is not there', async () => {
    const tickUuid = randomUUID();
    const id = await world.addVideo(on, { tickUuid });
    await expectSight(id, watchedBy('owner'));
    await logs().addLog(on, { uuid: tickUuid });
    await expectSight(id, watchedBy(...everybody));
    await db.delete(ticks).where(eq(ticks.uuid, tickUuid));
    await expectSight(id, watchedBy('owner'));
  });

  it('is its climber alone when the log turns out to be somebody else’s', async () => {
    const tickUuid = await logs().addLog(on, { userId: world.people.setter });
    const id = await world.addVideo(on, { tickUuid });
    await expectSight(id, watchedBy('owner'));
    // Also when it says that everybody may read it.
    await logs().setAudience(tickUuid, 'public', 'tick', world.people.setter);
    await expectSight(id, watchedBy('owner'));
  });

  it('is up to the log on a wall too, where its climber goes unnamed', async () => {
    const onWall = await world.addClimb(world.onWall);
    await world.letOnWall([world.people.owner]);
    await setProfile({ anonymousOnForeignBoards: true });
    const tickUuid = await logs().addLog(onWall);
    const id = await world.addVideo(onWall, { tickUuid });
    await expectSight(id, watchedBy('member', 'insider', 'setter', 'owner'), onWall);
    await logs().setAudience(tickUuid, 'followers');
    await expectSight(id, watchedBy('insider', 'owner'), onWall);
    await logs().setAudience(tickUuid, 'only_me');
    await expectSight(id, watchedBy('owner'), onWall);
  });

  it('is up to the video itself when it is on no log', async () => {
    const id = await world.addVideo(on);
    await expectSight(id, watchedBy(...everybody));
    await logs().setAudience(id, 'only_me', 'beta');
    await expectSight(id, watchedBy('owner'));
  });
});

describe('climbVideoLogCondition', () => {
  /** Whether each of them sees the two as one. */
  async function joined(id: string, tickUuid: string) {
    const answers = await Promise.all(
      everybody.map(async (person) => {
        const viewerId = person === 'signedOut' ? null : world.people[person];
        const found = await db
          .select({ id: videos.id })
          .from(videos)
          .innerJoin(ticks, climbVideoLogCondition(viewerId))
          .where(and(eq(videos.id, id), eq(ticks.uuid, tickUuid)));
        return found.length === 1 ? [person] : [];
      }),
    );
    return answers.flat();
  }

  it('joins a video to the log it names, of the same climber', async () => {
    const { addLog } = logs();
    const [own, other, theirs] = [
      await addLog(on),
      await addLog(on),
      await addLog(on, { userId: world.people.setter }),
    ];
    const id = await world.addVideo(on, { tickUuid: own });
    await expect(joined(id, own)).resolves.toEqual(everybody);
    await expect(joined(id, other)).resolves.toEqual([]);
    await expect(joined(await world.addVideo(on, { tickUuid: theirs }), theirs)).resolves.toEqual([]);
    await expect(joined(await world.addVideo(on), own)).resolves.toEqual([]);
  });

  it('is only for the climber where they go unnamed', async () => {
    const onWall = await world.addClimb(world.onWall);
    const tickUuid = await logs().addLog(onWall);
    const id = await world.addVideo(onWall, { tickUuid });
    await expect(joined(id, tickUuid)).resolves.toEqual(everybody);
    await setProfile({ anonymousOnForeignBoards: true });
    await expect(joined(id, tickUuid)).resolves.toEqual(['owner']);
    // A board like Kilter is on no one wall, so a log there always says who.
    const elsewhere = await logs().addLog(on);
    await expect(joined(await world.addVideo(on, { tickUuid: elsewhere }), elsewhere)).resolves.toEqual(everybody);
    // Their own wall.
    await db
      .update(schema.userBoards)
      .set({ ownerId: world.people.owner })
      .where(eq(schema.userBoards.uuid, world.wall));
    await expect(joined(id, tickUuid)).resolves.toEqual(everybody);
    // A wall that is gone counts as somebody else's.
    await db.delete(schema.boardClimbs).where(eq(schema.boardClimbs.uuid, onWall.climbUuid));
    await expect(joined(id, tickUuid)).resolves.toEqual(['owner']);
  });
});
