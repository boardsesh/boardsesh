import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { acquireUserTickMutationLock } from '@boardsesh/db/queries';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { transactionWithAfterCommit } from '../db/after-commit';
import { db } from '../db/client';
import { privacyMutations, privacyQueries } from '../graphql/resolvers/privacy';
import { untilWaiting } from './helpers/climber-report-world';
import type { LogAudience } from './helpers/climb-video-logs';
import { climbVideoLogWorld, twin, type ClimbVideoLogWorld } from './helpers/climb-video-log-world';
import { refusedWith } from './helpers/climb-video-review-world';
import { watchedBy } from './helpers/climb-video-sight';
import { viewer } from './helpers/climb-video-world';

const { contentPrivacy, hostedBetaVideos: videos } = schema;
let world: ClimbVideoLogWorld;

beforeEach(async () => {
  world = await climbVideoLogWorld();
  vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Kind = 'tick' | 'beta';
const setAudience = (entityType: Kind, entityId: string, audience: LogAudience, ctx = world.climber) =>
  privacyMutations.setContentAudience(null, { input: { entityType, entityId, audience, privacyRevision: 0 } }, ctx);
const audienceOf = (entityType: Kind, entityId: string, ctx: ConnectionContext = world.climber) =>
  privacyQueries.contentAudience(null, { entityType, entityId }, ctx);
const stored = async (entityId: string) =>
  (await db.select().from(contentPrivacy).where(eq(contentPrivacy.entityId, entityId))).map((row) => [
    row.entityType,
    row.audience,
  ]);

describe('who a video and its log are for', () => {
  it('is one setting, whichever of the two they change', async () => {
    const tickUuid = await world.addLog(world.on);
    const [id, other] = [await world.addVideo({ tickUuid }), await world.addVideo({ tickUuid })];
    await expect(setAudience('beta', id, 'only_me')).resolves.toBe(true);
    await expect(stored(tickUuid)).resolves.toEqual([['tick', 'only_me']]);
    await expect(stored(id)).resolves.toEqual([]);
    // The other video on the log too.
    await world.expectSight(other, world.on, watchedBy('owner'));
    for (const [kind, entityId] of [
      ['beta', id],
      ['beta', other],
      ['tick', tickUuid],
    ] as const) {
      await expect(audienceOf(kind, entityId)).resolves.toEqual({
        audience: 'only_me',
        isExplicit: true,
        canEdit: true,
      });
    }
    await setAudience('tick', tickUuid, 'followers');
    await expect(audienceOf('beta', id)).resolves.toMatchObject({ audience: 'followers' });
    await world.expectSight(id, world.on, watchedBy('follower', 'insider', 'owner'));
  });

  it.each(['the log in the logbook', 'the log behind it', 'the video'])(
    'covers both logs of one send: %s',
    async (what) => {
      const [at, key] = [new Date().toISOString(), randomUUID()];
      const shown = await world.addLog(world.on, twin('a', at, key));
      const hidden = await world.addLog(world.on, twin('b', at, key));
      const alone = await world.addLog(world.on);
      // It went on this one before the other was here.
      const id = await world.addVideo({ tickUuid: hidden });
      const change = (audience: LogAudience) =>
        what === 'the video'
          ? setAudience('beta', id, audience)
          : setAudience('tick', what === 'the log behind it' ? hidden : shown, audience);
      await change('only_me');
      await world.expectSight(id, world.on, watchedBy('owner'));
      await expect(stored(shown)).resolves.toEqual([['tick', 'only_me']]);
      await change('followers');
      await world.expectSight(id, world.on, watchedBy('follower', 'insider', 'owner'));
      await expect(stored(shown)).resolves.toEqual([['tick', 'followers']]);
      await expect(stored(alone)).resolves.toEqual([]);
    },
  );

  it('waits for the logbook only for a log that is there twice', async () => {
    const [at, key] = [new Date().toISOString(), randomUUID()];
    const shown = await world.addLog(world.on, twin('a', at, key));
    const hidden = await world.addLog(world.on, twin('b', at, key));
    const alone = await world.addLog(world.on);
    // A sync of this climber, which is on both logs of a pair.
    await db.transaction(async (sync) => {
      await acquireUserTickMutationLock(sync, world.people.owner);
      const answers = [shown, hidden].map((uuid) => setAudience('tick', uuid, 'only_me'));
      const busy = answers.map((answer) => expect(answer).rejects.toMatchObject(refusedWith('TICK_LOCK_BUSY')));
      await expect(setAudience('tick', alone, 'only_me')).resolves.toBe(true);
      await Promise.all(busy);
    });
    await expect(stored(alone)).resolves.toEqual([['tick', 'only_me']]);
    await expect(Promise.all([shown, hidden].map(stored))).resolves.toEqual([[], []]);
    await expect(setAudience('tick', hidden, 'only_me')).resolves.toBe(true);
  }, 15_000);

  it('leaves the other logs alone when they are of two sends', async () => {
    const [at, key] = [new Date().toISOString(), randomUUID()];
    await world.addLog(world.on, twin('a', at, key));
    // The log above looks like either of these, and they are not the same.
    const [first, second] = [
      await world.addLog(world.on, { ...twin('b', at, key), kilterId: randomUUID() }),
      await world.addLog(world.on, { ...twin('b', at, randomUUID()), kilterId: randomUUID() }),
    ];
    const id = await world.addVideo({ tickUuid: first });
    await setAudience('beta', id, 'only_me');
    await expect(stored(first)).resolves.toEqual([['tick', 'only_me']]);
    await expect(stored(second)).resolves.toEqual([]);
  });

  it('is the video’s own while it is on no log', async () => {
    const id = await world.addVideo();
    await expect(audienceOf('beta', id)).resolves.toEqual({ audience: 'public', isExplicit: false, canEdit: true });
    await setAudience('beta', id, 'followers');
    await expect(stored(id)).resolves.toEqual([['beta', 'followers']]);
    await world.expectSight(id, world.on, watchedBy('follower', 'insider', 'owner'));
  });

  it('can’t be changed while the log isn’t here, and says that only they can watch', async () => {
    const tickUuid = randomUUID();
    const id = await world.addVideo({ tickUuid });
    await expect(setAudience('beta', id, 'public')).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_LOG'));
    await expect(audienceOf('beta', id)).resolves.toEqual({ audience: 'only_me', isExplicit: false, canEdit: false });
    await expect(stored(id)).resolves.toEqual([]);
    await expect(stored(tickUuid)).resolves.toEqual([]);
  });

  it('is for nobody else to change or to ask about', async () => {
    const tickUuid = await world.addLog(world.on);
    const theirs = await world.addLog(world.on, { userId: world.people.stranger });
    const ids = [
      await world.addVideo({ tickUuid }),
      await world.addVideo(),
      await world.addVideo({ tickUuid: theirs }),
    ];
    const others = [viewer(world.people.stranger), viewer(world.people.follower), world.admin] as ConnectionContext[];
    const pilot = await world.addVideo({ postedAt: null });
    for (const id of [...ids, pilot, randomUUID()]) {
      for (const ctx of others) {
        await expect(setAudience('beta', id, 'only_me', ctx)).rejects.toMatchObject(refusedWith('NOT_FOUND'));
        await expect(audienceOf('beta', id, ctx)).rejects.toMatchObject(refusedWith('NOT_FOUND'));
      }
    }
    // A clip that was never posted is for its climber alone, and stays that.
    await expect(setAudience('beta', pilot, 'public')).rejects.toMatchObject(refusedWith('NOT_FOUND'));
    // Nor does naming somebody's log on a video open a way to it.
    await expect(setAudience('beta', ids[2], 'only_me')).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_LOG'));
    await expect(db.select().from(contentPrivacy).where(eq(contentPrivacy.entityId, theirs))).resolves.toEqual([]);
  });

  it('is never written on a video that just went on a log', async () => {
    const id = await world.addVideo();
    const tickUuid = await world.addLog(world.on);
    const { choosing } = await transactionWithAfterCommit(async (tx) => {
      await tx.select().from(videos).where(eq(videos.id, id)).for('update');
      const waits = setAudience('beta', id, 'only_me').catch((error: unknown) => error);
      await untilWaiting(1);
      await tx.update(videos).set({ tickUuid }).where(eq(videos.id, id));
      return { choosing: waits };
    });
    // They hear that it didn't work. A choice that nothing reads would look like it did.
    await expect(choosing).resolves.toMatchObject(refusedWith('CLIMB_VIDEO_BUSY'));
    await expect(stored(id)).resolves.toEqual([]);
  });
});
