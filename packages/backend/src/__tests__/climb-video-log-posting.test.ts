import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import type { LogAudience } from './helpers/climb-video-logs';
import { climbVideoLogWorld, twin, type ClimbVideoLogWorld } from './helpers/climb-video-log-world';
import { refusedWith } from './helpers/climb-video-review-world';
import { signedOut, viewer } from './helpers/climb-video-world';

const { boardseshTicks: ticks, hostedBetaVideos: videos, userProfiles } = schema;
const HOUR = 60 * 60 * 1000;
const finished = { status: 'READY' as const, generation: randomUUID(), width: 1080, height: 1920 };
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
let world: ClimbVideoLogWorld;

beforeEach(async () => {
  world = await climbVideoLogWorld();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Posts a video, says which log it went on, and deletes it, because a climb has room for one. */
async function logOfPosted(change?: Parameters<typeof world.post>[0]) {
  const id = await world.post(change);
  const log = await world.storedLog(id);
  await climbVideoMutations.deleteClimbVideo(null, { id }, world.climber);
  return log;
}

/** Logs that this climber can't put a video of the climb on, by what is wrong with them. */
const unfit: Record<string, () => Promise<string>> = {
  'of somebody else': () => world.addLog(world.on, { userId: world.people.setter }),
  'of another climb': async () => world.addLog(await world.addClimb()),
  'on another board': () => world.addLog({ ...world.on, boardName: 'tension' }),
  'that the logbook hides behind its twin': async () => {
    const [at, key] = [hoursAgo(1), randomUUID()];
    await world.addLog(world.on, twin('a', at, key));
    return world.addLog(world.on, twin('b', at, key));
  },
};

describe('posting a video with a log', () => {
  it('saves the log, also an old try at another angle', async () => {
    const old = { status: 'attempt' as const, angle: 20, isMirror: true, climbedAt: hoursAgo(5000) };
    const tickUuid = await world.addLog(world.on, old);
    await world.addLog(world.on);
    const id = await world.post({ tickUuid });
    await expect(world.storedLog(id)).resolves.toBe(tickUuid);
    await expect(world.logSeenBy(id)).resolves.toBe(tickUuid);
  });

  it('waits, closed, for a log that isn’t here yet', async () => {
    const other = await world.addLog(world.on);
    const tickUuid = randomUUID();
    const id = await world.post({ tickUuid });
    await expect(world.storedLog(id)).resolves.toBe(tickUuid);
    await expect(world.logSeenBy(id)).resolves.toBeNull();
    await world.addLog(world.on, { uuid: tickUuid });
    await expect(world.logSeenBy(id)).resolves.toBe(tickUuid);
    expect(other).not.toBe(tickUuid);
  });

  it.each(['the same', 'a different', 'no', 'an unknown'])('resumes with %s log', async (kind) => {
    const tickUuid = await world.addLog(world.on);
    const video = world.input({ tickUuid });
    await world.post(video);
    const later: Record<string, string | null> = {
      'the same': tickUuid,
      'a different': await world.addLog(world.on),
      no: null,
      'an unknown': randomUUID(),
    };
    await expect(world.post({ ...video, tickUuid: later[kind] })).resolves.toBe(video.id);
    // It stays with the first answer. Changing it is what setClimbVideoLog is for.
    await expect(world.storedLog(video.id)).resolves.toBe(tickUuid);
  });

  it.each(Object.keys(unfit))('swaps a log %s for the one that fits', async (kind) => {
    const fitting = await world.addLog(world.on);
    const tickUuid = await unfit[kind]();
    // Nothing is known about who may read the log of somebody else.
    if (kind === 'of somebody else') {
      await world.setAudience(fitting, 'only_me');
    }
    const id = await world.post({ tickUuid });
    await expect(world.storedLog(id)).resolves.toBe(fitting);
  });

  it('takes the video without a log when none fits, as closed as the one that was named', async () => {
    const cases = [
      ['of another climb', undefined, undefined],
      ['of another climb', 'public', undefined],
      ['of another climb', 'followers', 'followers'],
      ['of another climb', 'only_me', 'only_me'],
      ['of somebody else', undefined, 'only_me'],
      ['of somebody else', 'public', 'only_me'],
    ] as const;
    for (const [kind, audience, kept] of cases) {
      const tickUuid = await unfit[kind]();
      if (audience) {
        const [log] = await db.select().from(ticks).where(eq(ticks.uuid, tickUuid));
        await world.setAudience(tickUuid, audience, 'tick', log.userId);
      }
      const id = await world.post({ tickUuid });
      await expect(world.storedLog(id)).resolves.toBeNull();
      await expect(world.ownAudience(id)).resolves.toBe(kept);
      await climbVideoMutations.deleteClimbVideo(null, { id }, world.climber);
    }
  });

  it('knows a climb by all its names', async () => {
    const [merged, alsoMerged] = [await world.addClimb(), await world.addClimb()];
    await world.mergeInto(world.on, merged);
    await world.mergeInto(world.on, alsoMerged);
    const names = [world.on, merged, alsoMerged];
    for (const filmed of names) {
      for (const logged of names) {
        const tickUuid = await world.addLog(logged);
        await expect(logOfPosted({ ...filmed, tickUuid })).resolves.toBe(tickUuid);
      }
    }
  });

  it('reads whatever a phone calls a log', async () => {
    await world.addLog(world.on);
    // It names something, so who may watch is not known.
    await expect(logOfPosted({ tickUuid: 'x\0'.repeat(5000) })).resolves.toBe('x'.repeat(100));
    await expect(logOfPosted({ tickUuid: '' })).resolves.not.toBeNull();
  });
});

describe('posting a video from an app that names no log', () => {
  it('picks the angle and the way round, then a send, then the newest', async () => {
    const add = (change: Partial<typeof ticks.$inferInsert>) => world.addLog(world.on, change);
    await expect(logOfPosted()).resolves.toBeNull();
    const elsewhere = await add({ angle: 45, climbedAt: hoursAgo(1) });
    await expect(logOfPosted()).resolves.toBe(elsewhere);
    const tried = await add({ status: 'attempt', climbedAt: hoursAgo(9) });
    await expect(logOfPosted()).resolves.toBe(tried);
    const sent = await add({ climbedAt: hoursAgo(20) });
    await expect(logOfPosted()).resolves.toBe(sent);
    const again = await add({ status: 'flash', climbedAt: hoursAgo(10) });
    await expect(logOfPosted()).resolves.toBe(again);
    await add({ isMirror: true, climbedAt: hoursAgo(0) });
    await expect(logOfPosted()).resolves.toBe(again);
    await expect(logOfPosted({ angle: 45, isMirror: true })).resolves.not.toBe(again);
  });

  it('leaves out logs it can’t be on', async () => {
    for (const kind of ['of somebody else', 'of another climb', 'on another board']) {
      await unfit[kind]();
    }
    await expect(logOfPosted()).resolves.toBeNull();
    await unfit['that the logbook hides behind its twin']();
    const picked = await logOfPosted();
    const [log] = await db.select().from(ticks).where(eq(ticks.uuid, picked!));
    expect(log.auroraId).toMatch(/^a-/);
  });

  it.each<[LogAudience]>([['only_me'], ['followers']])('is as closed as their newest log (%s)', async (audience) => {
    await world.addLog(world.on, { climbedAt: hoursAgo(9) });
    const newest = await world.addLog(world.on);
    await world.setAudience(newest, audience);
    const id = await world.post();
    await expect(world.storedLog(id)).resolves.toBe(newest);
    await db.update(videos).set(finished).where(eq(videos.id, id));
    await expect(world.canWatch(id, viewer(world.people.stranger))).resolves.toBe(false);
    await expect(world.canWatch(id, viewer(world.people.follower))).resolves.toBe(audience === 'followers');
  });

  it('never opens a video of a private account by itself', async () => {
    await db.insert(userProfiles).values({ userId: world.people.owner, isPrivate: true, privacyRevision: 3 });
    const opened = await world.addLog(world.on);
    await world.setAudience(opened, 'public', 'tick', world.people.owner, 3);
    await expect(logOfPosted()).resolves.toBeNull();
    // Unless they say so.
    await expect(logOfPosted({ tickUuid: opened })).resolves.toBe(opened);
    // One that was public before the account went private is for followers by now.
    await world.setAudience(opened, 'public', 'tick', world.people.owner, 2);
    await expect(logOfPosted()).resolves.toBe(opened);
  });
});

describe('setClimbVideoLog', () => {
  it('puts a video on another log, which decides from then on', async () => {
    const [first, second] = [await world.addLog(world.on), await world.addLog(world.on)];
    await world.setAudience(second, 'followers');
    const id = await world.addVideo({ tickUuid: first });
    await expect(world.setLog(id, second)).resolves.toMatchObject({ id, isMine: true, logUuid: second });
    const seen = async () => (await world.look('stranger', id, world.on)).link;
    await expect(seen()).resolves.toBe('nothing');
    await expect(world.setLog(id, first)).resolves.toMatchObject({ logUuid: first });
    await expect(seen()).resolves.toBe('watch');
  });

  it('forgets what the video itself said', async () => {
    const id = await world.addVideo();
    await world.setAudience(id, 'only_me', 'beta');
    await world.setLog(id, await world.addLog(world.on));
    await expect(world.ownAudience(id)).resolves.toBeUndefined();
    await expect(world.look('stranger', id, world.on)).resolves.toMatchObject({ link: 'watch' });
  });

  it.each(Object.keys(unfit))('refuses a log %s', async (kind) => {
    const tickUuid = await world.addLog(world.on);
    const id = await world.addVideo({ tickUuid });
    await expect(world.setLog(id, await unfit[kind]())).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_LOG'));
    await expect(world.setLog(id, randomUUID())).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_LOG'));
    await expect(world.setLog(id, '')).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_LOG'));
    await expect(world.storedLog(id)).resolves.toBe(tickUuid);
  });

  it('is for the climber’s own posted videos, whatever became of them', async () => {
    const tickUuid = await world.addLog(world.on);
    const theirs = await world.addLog(world.on, { userId: world.people.stranger });
    const id = await world.addVideo();
    const pilot = await world.addVideo({ postedAt: null });
    const unavailable = refusedWith('CLIMB_VIDEO_UNAVAILABLE');
    await expect(world.setLog(id, theirs, viewer(world.people.stranger))).rejects.toMatchObject(unavailable);
    await expect(world.setLog(pilot, tickUuid)).rejects.toMatchObject(unavailable);
    await expect(world.setLog(randomUUID(), tickUuid)).rejects.toMatchObject(unavailable);
    await expect(world.setLog(id, tickUuid, signedOut() as ConnectionContext)).rejects.toThrow();
    await expect(world.storedLog(id)).resolves.toBeNull();
    for (const change of [{ status: 'PROCESSING' as const, generation: null }, { hiddenAt: new Date() }]) {
      await expect(world.setLog(await world.addVideo(change), tickUuid)).resolves.toMatchObject({ logUuid: tickUuid });
    }
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await expect(world.setLog(id, tickUuid)).resolves.toMatchObject({ logUuid: tickUuid, posterUrl: null });
  });

  it('leaves the board alone, and setClimbVideoBoard the log', async () => {
    const tickUuid = await world.addLog(world.on);
    const id = await world.addVideo({ tickUuid });
    await expect(
      climbVideoMutations.setClimbVideoBoard(null, { id, boardUuid: null }, world.climber),
    ).resolves.toMatchObject({ logUuid: tickUuid });
  });
});
