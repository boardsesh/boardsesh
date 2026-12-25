import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { climbVideoWatches as watches } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { buildUserDataArchive } from '../services/user-data-export-archive';
import {
  ago,
  climbVideoWatchWorld,
  noDetail,
  someDetail,
  type ClimbVideoWatchWorld,
} from './helpers/climb-video-watch-world';

let world: ClimbVideoWatchWorld;

beforeEach(async () => {
  world = await climbVideoWatchWorld();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the videos somebody watched, in their export', () => {
  it('are their own, per board, and never say who posted one', async () => {
    const { watcher, people, on } = world;
    const [first, last] = [ago(60), ago(5)];
    const watched = { userId: watcher, firstWatchedAt: first, lastWatchedAt: last };
    const [plain, detailed, ownerGone] = [
      await world.addVideo({ angle: 25 }),
      await world.addVideo(),
      await world.addVideo({ userId: null }),
    ];
    const onTension = await world.addClimb({ boardType: 'tension' });
    const elsewhere = await world.addVideo({}, onTension);
    await db.insert(watches).values([
      { ...watched, videoId: plain, lastWatchedAt: ago(30) },
      { ...watched, videoId: detailed, ...someDetail },
      { ...watched, videoId: ownerGone },
      { ...watched, videoId: elsewhere },
      { ...watched, userId: people.insider, videoId: plain },
    ]);

    const archive = await buildUserDataArchive(db, watcher, 'kilter', '2026-W52');
    expect(archive.videoWatches).toEqual([
      { videoId: plain, climbUuid: on.climbUuid, angle: 25, ...noDetail, ...isoTimes(first, expect.any(String)) },
      { videoId: detailed, climbUuid: on.climbUuid, angle: 40, ...someDetail, ...isoTimes(first, last.toISOString()) },
    ]);
    expect(JSON.stringify(archive)).not.toContain(people.owner);
    const other = await buildUserDataArchive(db, watcher, 'tension', '2026-W52');
    expect(other.videoWatches?.map(({ videoId }) => videoId)).toEqual([elsewhere]);
    const nobody = await buildUserDataArchive(db, people.pending, 'kilter', '2026-W52');
    expect(nobody.videoWatches).toEqual([]);
  });
});

function isoTimes(first: Date, lastWatchedAt: unknown) {
  return { firstWatchedAt: first.toISOString(), lastWatchedAt };
}
