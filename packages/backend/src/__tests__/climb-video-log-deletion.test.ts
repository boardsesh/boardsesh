import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import type { DbTransaction } from '../db/after-commit';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { deleteTickSocialRows } from '../graphql/resolvers/ticks/tick-social-cleanup';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import type { LogAudience } from './helpers/climb-video-logs';
import { climbVideoLogWorld, twin, type ClimbVideoLogWorld } from './helpers/climb-video-log-world';
import { onlyListed, watchedBy, type Person } from './helpers/climb-video-sight';

vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(),
}));

const { boardseshTicks: ticks, contentPrivacy, hostedBetaVideos: videos, userProfiles } = schema;
let world: ClimbVideoLogWorld;

beforeEach(async () => {
  world = await climbVideoLogWorld();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const followers: Person[] = ['follower', 'insider', 'owner'];
const everybody: Person[] = ['signedOut', 'stranger', 'pending', 'member', 'setter', ...followers];
const watching: [LogAudience | undefined, Person[]][] = [
  [undefined, everybody],
  ['public', everybody],
  ['followers', followers],
  ['only_me', ['owner']],
];

/** What goes away by itself in the background, once it is gone. */
const gone = (id: string) => expect.poll(() => world.row(id), { timeout: 5_000 }).toBeUndefined();

describe('deleting a log and keeping its videos', () => {
  describe.each([undefined, null, false])('withVideos: %s', (withVideos) => {
    it.each(watching)('leaves them as closed as the log was (%s)', async (audience, people) => {
      const tickUuid = await world.addLog(world.on);
      if (audience) {
        await world.setAudience(tickUuid, audience);
      }
      const ids = [await world.addVideo({ tickUuid }), await world.addVideo({ tickUuid })];
      // Of a time before it was on this log.
      await world.setAudience(ids[0], audience === 'only_me' ? 'public' : 'only_me', 'beta');
      await expect(world.deleteLog(tickUuid, withVideos)).resolves.toBe(true);
      for (const id of ids) {
        await world.expectSight(id, world.on, watchedBy(...people));
        await expect(world.row(id)).resolves.toMatchObject({ tickUuid: null, userId: world.people.owner });
      }
      expect(world.worker.calls).not.toContain('delete');
    });
  });

  it('works as the installed apps and www ask for it, without withVideos', async () => {
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'only_me');
    const id = await world.addVideo({ tickUuid });
    await expect(tickMutations.deleteTick(null, { uuid: tickUuid }, world.climber)).resolves.toBe(true);
    await world.expectSight(id, world.on, watchedBy('owner'));
  });

  it('keeps the consent that went with it, so a private account closes it again', async () => {
    const { owner } = world.people;
    const setPrivate = (privacyRevision: number) =>
      db
        .insert(userProfiles)
        .values({ userId: owner, isPrivate: true, privacyRevision })
        .onConflictDoUpdate({ target: userProfiles.userId, set: { privacyRevision } });
    await setPrivate(1);
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'public', 'tick', owner, 1);
    const id = await world.addVideo({ tickUuid });
    await world.deleteLog(tickUuid);
    await world.expectSight(id, world.on, watchedBy(...everybody));
    await setPrivate(2);
    await world.expectSight(id, world.on, watchedBy(...followers));
  });

  it('does the same for logs that the comp logbook takes back', async () => {
    const [open, closed] = [await world.addLog(world.on), await world.addLog(world.on)];
    await world.setAudience(closed, 'followers');
    const [onOpen, onClosed] = [
      await world.addVideo({ tickUuid: open }),
      await world.addVideo({ tickUuid: closed, status: 'PROCESSING', generation: null }),
    ];
    const removed = await db.transaction(async (tx) => {
      const rows = await deleteTickSocialRows(tx as DbTransaction, [open, closed]);
      await tx.delete(ticks).where(inArray(ticks.uuid, [open, closed]));
      return rows;
    });
    expect(removed).toEqual({ detachedBetaLinks: false, removedVideoIds: [] });
    await expect(world.row(onOpen)).resolves.toMatchObject({ tickUuid: null });
    await expect(world.row(onClosed)).resolves.toMatchObject({ tickUuid: null });
    await expect(world.ownAudience(onOpen)).resolves.toBeUndefined();
    await expect(world.ownAudience(onClosed)).resolves.toBe('followers');
  });

  it('leaves the video of somebody else who named this log alone', async () => {
    const tickUuid = await world.addLog(world.on);
    const theirs = await world.addVideo({ tickUuid, userId: world.people.setter });
    for (const withVideos of [false, true]) {
      const next = await world.addLog(world.on);
      await db.update(videos).set({ tickUuid: next }).where(eq(videos.id, theirs));
      await world.deleteLog(next, withVideos);
      await expect(world.row(theirs)).resolves.toMatchObject({ tickUuid: next, userId: world.people.setter });
      await expect(world.look('stranger', theirs, world.on)).resolves.toMatchObject({ link: 'nothing' });
    }
  });
});

describe('deleting a log with its videos', () => {
  it('takes them down for everybody at once and tells the Worker', async () => {
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'followers');
    const changes = [{}, { status: 'PROCESSING' as const, generation: null }, { hiddenAt: new Date() }];
    const ids = await Promise.all(changes.map((change) => world.addVideo({ ...change, tickUuid })));
    const other = await world.addVideo({ tickUuid: await world.addLog(world.on) });
    const loose = await world.addVideo();
    await world.deleteLog(tickUuid, true);
    for (const id of ids) {
      await expect(climbVideoQueries.climbVideo(null, { id }, world.climber)).resolves.toBeNull();
      await gone(id);
      expect(world.worker.jobs.get(id)?.status).toBe('deleted');
    }
    await expect(world.row(other)).resolves.toMatchObject({ userId: world.people.owner });
    await expect(world.row(loose)).resolves.toMatchObject({ userId: world.people.owner });
  });

  it('takes the videos on its twin too', async () => {
    const [at, key] = [new Date().toISOString(), randomUUID()];
    const shown = await world.addLog(world.on, twin('a', at, key));
    const hidden = await world.addLog(world.on, twin('b', at, key));
    const ids = [await world.addVideo({ tickUuid: shown }), await world.addVideo({ tickUuid: hidden })];
    await world.deleteLog(shown, true);
    await Promise.all(ids.map(gone));
  });

  it('is done by the sweep when the Worker can’t be reached', async () => {
    const tickUuid = await world.addLog(world.on);
    const id = await world.addVideo({ tickUuid });
    const reachable = globalThis.fetch;
    const failing = vi.fn().mockRejectedValue(new Error('unreachable'));
    vi.stubGlobal('fetch', failing);
    await expect(world.deleteLog(tickUuid, true)).resolves.toBe(true);
    await expect.poll(() => failing.mock.calls.length).toBeGreaterThan(0);
    await expect(world.row(id)).resolves.toMatchObject({ userId: null });
    vi.stubGlobal('fetch', reachable);
    await runHostedBetaCleanup();
    await expect(world.row(id)).resolves.toBeUndefined();
  });

  it('takes the videos of a log that never got here, and still says that there is none', async () => {
    const tickUuid = randomUUID();
    const ids = [await world.addVideo({ tickUuid }), await world.addVideo({ tickUuid })];
    const theirs = await world.addVideo({ tickUuid, userId: world.people.setter });
    const other = await world.addVideo({ tickUuid: randomUUID() });
    const notFound = { extensions: { code: 'TICK_NOT_FOUND' } };
    for (const withVideos of [undefined, false]) {
      await expect(world.deleteLog(tickUuid, withVideos)).rejects.toMatchObject(notFound);
      await expect(world.row(ids[0])).resolves.toMatchObject({ tickUuid, userId: world.people.owner });
    }
    await expect(world.deleteLog(tickUuid, true)).rejects.toMatchObject(notFound);
    await Promise.all(ids.map(gone));
    await expect(world.row(theirs)).resolves.toMatchObject({ tickUuid, userId: world.people.setter });
    await expect(world.row(other)).resolves.toMatchObject({ userId: world.people.owner });
  });

  it('is only for the climber of the log', async () => {
    const theirs = await world.addLog(world.on, { userId: world.people.setter });
    const id = await world.addVideo({ tickUuid: theirs, userId: world.people.setter });
    await expect(world.deleteLog(theirs, true)).rejects.toThrow();
    await expect(world.row(id)).resolves.toMatchObject({ userId: world.people.setter, tickUuid: theirs });
  });
});

describe('a video that is deleted', () => {
  it('leaves nothing behind that says who it was for', async () => {
    const id = await world.addVideo();
    await world.setAudience(id, 'followers', 'beta');
    await db.update(videos).set({ userId: null }).where(eq(videos.id, id));
    await runHostedBetaCleanup();
    await expect(world.row(id)).resolves.toBeUndefined();
    await expect(db.select().from(contentPrivacy).where(eq(contentPrivacy.entityId, id))).resolves.toEqual([]);
  });

  it('goes with its climber’s account, and its log', async () => {
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'only_me');
    const id = await world.addVideo({ tickUuid });
    await db.delete(schema.users).where(eq(schema.users.id, world.people.owner));
    await expect(world.row(id)).resolves.toMatchObject({ userId: null });
    await world.expectSight(id, world.on, {});
    await runHostedBetaCleanup();
    await expect(world.row(id)).resolves.toBeUndefined();
  });

  it('is still listed for its climber when it failed on a closed log', async () => {
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'only_me');
    const failed = { status: 'FAILED' as const, failureReason: 'INTERNAL' as const, generation: null };
    const id = await world.addVideo({ tickUuid, ...failed });
    await world.expectSight(id, world.on, onlyListed);
  });
});
