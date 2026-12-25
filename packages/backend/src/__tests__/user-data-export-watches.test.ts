import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import type { DbInstance } from '@boardsesh/db/client';
import { climbVideoWatches as watches } from '@boardsesh/db/schema';
import { db } from '../db/client';
import {
  buildUserDataArchive,
  MAX_USER_DATA_EXPORT_ROWS,
  type BoardseshUserDataArchive,
} from '../services/user-data-export-archive';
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
    expect([archive, other, nobody].map((one) => one.videoWatchesLeftOut)).toEqual([0, 0, 0]);
  });

  it.each([
    { free: 3, fits: 3 },
    { free: 2, fits: 2 },
    { free: 0, fits: 0 },
  ])('are the newest $fits of 3 when there is room for $free, and the file says so', async ({ free, fits }) => {
    const { watcher } = world;
    const inOrder = [await world.addVideo(), await world.addVideo(), await world.addVideo()];
    await db.insert(watches).values(
      inOrder.map((videoId, index) => {
        const when = ago(30 - index);
        return { userId: watcher, videoId, firstWatchedAt: when, lastWatchedAt: when };
      }),
    );
    const favorites = MAX_USER_DATA_EXPORT_ROWS - free;
    await db.execute(sql`
      INSERT INTO user_favorites (user_id, board_name, climb_uuid, angle)
      SELECT ${watcher}, 'kilter', 'favorite-' || ordinal, 40 FROM generate_series(1, ${favorites}::int) AS ordinal
    `);

    const archive = await buildUserDataArchive(db, watcher, 'kilter', '2026-W52');
    expect(archive.favorites).toHaveLength(favorites);
    expect(archive.videoWatches?.map(({ videoId }) => videoId)).toEqual(inOrder.slice(3 - fits));
    expect(archive.videoWatchesLeftOut).toBe(3 - fits);
  });
});

describe('an export before the database knows what somebody watched', () => {
  it('has everything else, and nothing about videos', async () => {
    const { watcher } = world;
    await db.execute(sql`
      INSERT INTO user_favorites (user_id, board_name, climb_uuid, angle) VALUES (${watcher}, 'kilter', 'favorite', 40)
    `);
    const undo = new Error('undo');
    const exported = vi.fn();
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`ALTER TABLE climb_video_watches RENAME TO climb_video_watches_later`);
        exported(await buildUserDataArchive(tx as unknown as DbInstance, watcher, 'kilter', '2026-W52'));
        throw undo;
      }),
    ).rejects.toBe(undo);

    const archive = exported.mock.calls[0][0] as BoardseshUserDataArchive;
    expect(archive.favorites).toHaveLength(1);
    expect(archive.offlineWriteDelivery).toEqual([]);
    expect(archive).not.toHaveProperty('videoWatches');
    expect(archive).not.toHaveProperty('videoWatchesLeftOut');
  });
});

function isoTimes(first: Date, lastWatchedAt: unknown) {
  return { firstWatchedAt: first.toISOString(), lastWatchedAt };
}
