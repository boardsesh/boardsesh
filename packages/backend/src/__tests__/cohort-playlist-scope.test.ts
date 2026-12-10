/**
 * Which climbs a Boardsesh-made cohort playlist may hold, end to end through
 * the nightly job (packages/db/src/jobs/refresh-recommendations.ts) on a seeded
 * database. A cohort is one board setup (layout, size, every hold set, angle),
 * and each climb in its playlist has to fit that setup:
 *
 * - MoonBoard has no size data (`compatible_size_ids` is NULL on every climb),
 *   so a size test must not run there, or every MoonBoard list comes out empty.
 * - A MoonBoard problem belongs to the angle it was set at: a 25° problem with a
 *   40° stats row stays out of the 40° list.
 * - Aurora cohorts keep both the size test and the hold-set test.
 *
 * The cohort table itself (that every row exists in the board catalogue) is
 * pinned in packages/db/src/jobs/__tests__/cohort-playlists.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { asc, eq, inArray, like, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { runRefreshRecommendations } from '@boardsesh/db/jobs';
import { db } from '../db/client';

const PREFIX = 'cohort-scope-';
const climb = (name: string) => `${PREFIX}${name}`;
const silentLog = { info: () => {}, warn: () => {} };

type ClimbRow = typeof dbSchema.boardClimbs.$inferInsert;
type StatsRow = typeof dbSchema.boardClimbStats.$inferInsert;

function catalogClimb(name: string, fields: Partial<ClimbRow> & Pick<ClimbRow, 'boardType' | 'layoutId'>): ClimbRow {
  return {
    uuid: climb(name),
    setterUsername: `${PREFIX}setter`,
    name: climb(name),
    frames: '',
    framesCount: 1,
    isDraft: false,
    isListed: true,
    ...fields,
  };
}

function stats(name: string, boardType: string, angle: number, qualityAverage: number, ascents: number): StatsRow {
  return {
    boardType,
    climbUuid: climb(name),
    angle,
    qualityAverage,
    ascensionistCount: ascents,
    difficultyAverage: 20,
    displayDifficulty: 20,
  };
}

async function clearFixture() {
  const generated = db
    .select({ id: dbSchema.playlists.id })
    .from(dbSchema.playlists)
    .where(sql`${dbSchema.playlists.generatedRecommendation} IS NOT NULL`);
  await db.delete(dbSchema.playlistClimbs).where(inArray(dbSchema.playlistClimbs.playlistId, generated));
  await db.delete(dbSchema.playlistOwnership).where(inArray(dbSchema.playlistOwnership.playlistId, generated));
  await db.delete(dbSchema.playlists).where(sql`${dbSchema.playlists.generatedRecommendation} IS NOT NULL`);
  await db.delete(dbSchema.syncDeletions).where(eq(dbSchema.syncDeletions.userId, 'system-recommendations'));
  await db.delete(dbSchema.boardSetterStats).where(like(dbSchema.boardSetterStats.setterUsername, `${PREFIX}%`));
  await db.delete(dbSchema.boardClimbStats).where(like(dbSchema.boardClimbStats.climbUuid, `${PREFIX}%`));
  await db.delete(dbSchema.boardClimbs).where(like(dbSchema.boardClimbs.uuid, `${PREFIX}%`));
}

async function playlistByKey(key: string) {
  const [playlist] = await db
    .select()
    .from(dbSchema.playlists)
    .where(eq(dbSchema.playlists.generatedRecommendation, key));
  if (!playlist) {
    return null;
  }
  const climbs = await db
    .select({ climbUuid: dbSchema.playlistClimbs.climbUuid, angle: dbSchema.playlistClimbs.angle })
    .from(dbSchema.playlistClimbs)
    .where(eq(dbSchema.playlistClimbs.playlistId, playlist.id))
    .orderBy(asc(dbSchema.playlistClimbs.position));
  const owners = await db
    .select({ userId: dbSchema.playlistOwnership.userId, role: dbSchema.playlistOwnership.role })
    .from(dbSchema.playlistOwnership)
    .where(eq(dbSchema.playlistOwnership.playlistId, playlist.id));
  return { playlist, climbs, owners };
}

describe('Boardsesh-made cohort playlists only hold climbs that fit the cohort', () => {
  beforeAll(async () => {
    await clearFixture();
    await db.insert(dbSchema.boardClimbs).values([
      // MoonBoard 2016 (layout 2; hold sets A=2, B=3, OS=4). No compatible_size_ids anywhere.
      catalogClimb('moon-fits', { boardType: 'moonboard', layoutId: 2, angle: 40, requiredSetIds: [2, 3] }),
      catalogClimb('moon-no-set-angle', { boardType: 'moonboard', layoutId: 2, requiredSetIds: [2, 3, 4] }),
      catalogClimb('moon-set-at-25', { boardType: 'moonboard', layoutId: 2, angle: 25, requiredSetIds: [2] }),
      catalogClimb('moon-other-layout', { boardType: 'moonboard', layoutId: 3, angle: 40, requiredSetIds: [5] }),
      catalogClimb('moon-hidden', {
        boardType: 'moonboard',
        layoutId: 2,
        angle: 40,
        requiredSetIds: [2],
        isHidden: true,
      }),
      catalogClimb('moon-low-rated', { boardType: 'moonboard', layoutId: 2, angle: 40, requiredSetIds: [2] }),
      // Grasshopper 2020 (layout 1). The Master (size 2) has sets 1-3; the
      // GrandMaster with Tweeners (size 4) adds Gradient (4), Dimension (5), Tweeners (6).
      catalogClimb('hopper-fits-master', {
        boardType: 'grasshopper',
        layoutId: 1,
        requiredSetIds: [1, 2],
        compatibleSizeIds: [1, 2, 4, 5],
      }),
      catalogClimb('hopper-needs-gradient', {
        boardType: 'grasshopper',
        layoutId: 1,
        requiredSetIds: [1, 4],
        compatibleSizeIds: [1, 2, 4, 5],
      }),
      catalogClimb('hopper-too-wide', {
        boardType: 'grasshopper',
        layoutId: 1,
        requiredSetIds: [1],
        compatibleSizeIds: [1, 4],
      }),
    ]);
    await db
      .insert(dbSchema.boardClimbStats)
      .values([
        stats('moon-fits', 'moonboard', 40, 4.6, 40),
        stats('moon-no-set-angle', 'moonboard', 40, 4.2, 25),
        stats('moon-set-at-25', 'moonboard', 40, 5, 60),
        stats('moon-set-at-25', 'moonboard', 25, 4.4, 30),
        stats('moon-other-layout', 'moonboard', 40, 5, 60),
        stats('moon-hidden', 'moonboard', 40, 5, 60),
        stats('moon-low-rated', 'moonboard', 40, 3, 200),
        stats('hopper-fits-master', 'grasshopper', 40, 4.5, 30),
        stats('hopper-needs-gradient', 'grasshopper', 40, 5, 60),
        stats('hopper-too-wide', 'grasshopper', 40, 5, 60),
      ]);

    await runRefreshRecommendations({ db, signal: new AbortController().signal, log: silentLog });
  });

  afterAll(clearFixture);

  it('fills a MoonBoard list on its layout and hold sets, at the angle its problems were set', async () => {
    const at40 = await playlistByKey('moonboard:2:1:40:crowd-favorites');
    expect(at40?.playlist).toMatchObject({
      boardType: 'moonboard',
      layoutId: 2,
      isPublic: true,
      name: 'Crowd Favorites · MoonBoard 2016 @ 40°',
    });
    expect(at40?.owners).toEqual([{ userId: 'system-recommendations', role: 'owner' }]);
    // Ranked by ascents x quality; the 25° problem, the other layout, the hidden
    // climb and the low-rated one are all out.
    expect(at40?.climbs).toEqual([
      { climbUuid: climb('moon-fits'), angle: 40 },
      { climbUuid: climb('moon-no-set-angle'), angle: 40 },
    ]);

    const at25 = await playlistByKey('moonboard:2:1:25:crowd-favorites');
    expect(at25?.playlist).toMatchObject({ layoutId: 2, name: 'Crowd Favorites · MoonBoard 2016 @ 25°' });
    expect(at25?.climbs).toEqual([{ climbUuid: climb('moon-set-at-25'), angle: 25 }]);
  });

  it('publishes no MoonBoard Fresh list and nothing for a cohort with no qualifying climbs', async () => {
    const moonboardKeys = await db
      .select({ key: dbSchema.playlists.generatedRecommendation })
      .from(dbSchema.playlists)
      .where(like(dbSchema.playlists.generatedRecommendation, 'moonboard:%'));
    expect(moonboardKeys.filter((row) => row.key?.endsWith(':fresh'))).toEqual([]);
    expect(
      moonboardKeys
        .map((row) => row.key)
        .filter((key) => key?.startsWith('moonboard:2:'))
        .sort((left, right) => String(left).localeCompare(String(right))),
    ).toEqual(['moonboard:2:1:25:crowd-favorites', 'moonboard:2:1:40:crowd-favorites', 'moonboard:2:1:40:hidden-gems']);
  });

  it('keeps the size and hold-set test on an Aurora board', async () => {
    const master = await playlistByKey('grasshopper:1:2:40:crowd-favorites');
    expect(master?.playlist).toMatchObject({
      boardType: 'grasshopper',
      layoutId: 1,
      name: 'Crowd Favorites · Grasshopper 2020 Master 8 x 12 @ 40°',
    });
    expect(master?.climbs).toEqual([{ climbUuid: climb('hopper-fits-master'), angle: 40 }]);

    // The GrandMaster with Tweeners has every set and the full width.
    const grandMaster = await playlistByKey('grasshopper:1:4:40:crowd-favorites');
    const byName = (left: string, right: string) => left.localeCompare(right);
    expect(grandMaster?.climbs.map((row) => row.climbUuid).sort(byName)).toEqual(
      [climb('hopper-fits-master'), climb('hopper-needs-gradient'), climb('hopper-too-wide')].sort(byName),
    );
  });
});
