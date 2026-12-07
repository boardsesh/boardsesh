/**
 * The generated "New benchmarks" playlists, end to end through the nightly
 * `runRefreshRecommendations` on the test Postgres: the diff marks new
 * Tension benchmarks, the playlist step publishes them once a layout and
 * angle has five, keeps them newest first, leaves an unchanged playlist alone,
 * and unpublishes one whose marks all cleared. Discover's per-board filter
 * finds it beside the cohort playlists.
 */
import { and, asc, eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { runRefreshRecommendations, type JobLogger } from '@boardsesh/db/jobs';
import { RECOMMENDATIONS_USER_ID } from '@boardsesh/db/queries';
import { db } from '../db/client';
import { generatedPlaylistsForBoardCondition } from '../graphql/resolvers/playlists/queries/discover';
import { playlistQueries } from '../graphql/resolvers/playlists/queries';

const PREFIX = 'new-benchmark-playlists-';
const BOARD = 'tension';
const LAYOUT = 11;
const ANGLE = 40;
const KEY = `${BOARD}:${LAYOUT}:0:${ANGLE}:new-benchmarks`;
const silentLog: JobLogger = { info: () => {}, warn: () => {} };

function climbUuid(name: string): string {
  return `${PREFIX}${name}`;
}

async function insertClimbs(names: readonly string[]): Promise<void> {
  await db.insert(dbSchema.boardClimbs).values(
    names.map((name) => ({
      uuid: climbUuid(name),
      boardType: BOARD,
      layoutId: LAYOUT,
      setterUsername: 'benchmark-setter',
      name,
      frames: '',
      framesCount: 1,
      isDraft: false,
      isListed: true,
      compatibleSizeIds: [6],
    })),
  );
}

async function setBenchmark(names: readonly string[], benchmark: 'real' | 'nan'): Promise<void> {
  const value = benchmark === 'real' ? sql`20::double precision` : sql`'NaN'::double precision`;
  for (const name of names) {
    await db.execute(sql`
      INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, benchmark_difficulty, ascensionist_count)
      VALUES (${BOARD}, ${climbUuid(name)}, ${ANGLE}, 20, ${value}, 10)
      ON CONFLICT (board_type, climb_uuid, angle) DO UPDATE SET benchmark_difficulty = EXCLUDED.benchmark_difficulty
    `);
  }
}

const signedOut = {
  connectionId: 'conn-new-benchmarks',
  isAuthenticated: false,
  userId: undefined,
  sessionId: null,
  boardPath: null,
  controllerId: null,
  controllerApiKey: null,
} as unknown as ConnectionContext;

type DiscoveredCard = {
  uuid: string;
  climbCount: number;
  creatorName: string | null;
  generatedKind: string | null;
  generatedAngle: number | null;
};

/** Discover's Boardsesh-made lists on a TB2 Spray: the new-benchmarks card, if listed. */
async function discoveredCard(input: Record<string, unknown>): Promise<DiscoveredCard | undefined> {
  const result = await playlistQueries.discoverPlaylists(
    null,
    { input: { boardType: BOARD, layoutId: LAYOUT, generatedRecommendation: true, pageSize: 50, ...input } },
    signedOut,
  );
  const published = await playlist();
  return (result.playlists as DiscoveredCard[]).find((row) => row.uuid === published.uuid);
}

/** The new-benchmarks card's climb count on a TB2 Spray at 40° of `sizeId`, if listed. */
async function discoveredCount(sizeId: number, band: { minClimbs?: number } = {}): Promise<number | undefined> {
  return (await discoveredCard({ sizeId, angle: ANGLE, ...band }))?.climbCount;
}

function nightly(now: Date) {
  return runRefreshRecommendations({ db, signal: new AbortController().signal, log: silentLog, now });
}

async function playlist() {
  const [row] = await db.select().from(dbSchema.playlists).where(eq(dbSchema.playlists.generatedRecommendation, KEY));
  return row;
}

async function playlistClimbUuids(playlistId: bigint): Promise<string[]> {
  const rows = await db
    .select({ climbUuid: dbSchema.playlistClimbs.climbUuid, angle: dbSchema.playlistClimbs.angle })
    .from(dbSchema.playlistClimbs)
    .where(eq(dbSchema.playlistClimbs.playlistId, playlistId))
    .orderBy(asc(dbSchema.playlistClimbs.position));
  expect(rows.every((row) => row.angle === ANGLE)).toBe(true);
  return rows.map((row) => row.climbUuid.slice(PREFIX.length));
}

async function clearFixture(): Promise<void> {
  const generated = db
    .select({ id: dbSchema.playlists.id })
    .from(dbSchema.playlists)
    .where(like(dbSchema.playlists.generatedRecommendation, '%:new-benchmarks'));
  await db
    .delete(dbSchema.playlistGradeSummaries)
    .where(sql`${dbSchema.playlistGradeSummaries.playlistId} IN ${generated}`);
  await db.delete(dbSchema.playlistClimbs).where(sql`${dbSchema.playlistClimbs.playlistId} IN ${generated}`);
  await db.delete(dbSchema.playlistOwnership).where(sql`${dbSchema.playlistOwnership.playlistId} IN ${generated}`);
  await db.delete(dbSchema.playlists).where(like(dbSchema.playlists.generatedRecommendation, '%:new-benchmarks'));
  await db.delete(dbSchema.boardBenchmarkMarks).where(like(dbSchema.boardBenchmarkMarks.climbUuid, `${PREFIX}%`));
  await db.delete(dbSchema.boardClimbStats).where(like(dbSchema.boardClimbStats.climbUuid, `${PREFIX}%`));
  await db.delete(dbSchema.boardClimbs).where(like(dbSchema.boardClimbs.uuid, `${PREFIX}%`));
}

describe('new-benchmarks playlists', () => {
  beforeAll(clearFixture);
  afterAll(clearFixture);

  it('publishes, orders, keeps and unpublishes the layout and angle playlist', async () => {
    // Night one: the existing list is the baseline (no history to seed from).
    await insertClimbs(['old-a', 'old-b', 'mid-a', 'mid-b', 'mid-c', 'new-a', 'new-b', 'new-c']);
    await setBenchmark(['old-a', 'old-b'], 'real');
    await nightly(new Date('2026-12-01T06:00:00.000Z'));

    // Night two: three new marks, under the five a playlist needs.
    await setBenchmark(['mid-a', 'mid-b', 'mid-c'], 'real');
    const second = await nightly(new Date('2026-12-02T06:00:00.000Z'));
    expect(second.newBenchmarkPlaylists).toMatchObject({ written: [], belowMinimum: 1 });
    expect(await playlist()).toBeUndefined();

    // Night three: three more make six; the playlist is published newest first.
    await setBenchmark(['new-a', 'new-b', 'new-c'], 'real');
    const third = await nightly(new Date('2026-12-03T06:00:00.000Z'));
    expect(third.newBenchmarkPlaylists.written).toEqual([
      { name: 'New benchmarks · Tension Board 2 Spray @ 40°', count: 6 },
    ]);
    const published = await playlist();
    expect(published).toMatchObject({ isPublic: true, boardType: BOARD, layoutId: LAYOUT });
    expect(await playlistClimbUuids(published.id)).toEqual(['new-a', 'new-b', 'new-c', 'mid-a', 'mid-b', 'mid-c']);
    const [owner] = await db
      .select({ userId: dbSchema.playlistOwnership.userId, role: dbSchema.playlistOwnership.role })
      .from(dbSchema.playlistOwnership)
      .where(eq(dbSchema.playlistOwnership.playlistId, published.id));
    expect(owner).toEqual({ userId: RECOMMENDATIONS_USER_ID, role: 'owner' });
    // The grade band is computed with the climbs, like the cohort playlists'.
    expect(
      await db
        .select()
        .from(dbSchema.playlistGradeSummaries)
        .where(eq(dbSchema.playlistGradeSummaries.playlistId, published.id)),
    ).toHaveLength(1);

    // Discover's per-board filter finds it for a TB2 Spray 12x12 at 40°.
    const discovered = await db
      .select({ key: dbSchema.playlists.generatedRecommendation })
      .from(dbSchema.playlists)
      .where(
        and(
          eq(dbSchema.playlists.isPublic, true),
          generatedPlaylistsForBoardCondition({ boardType: BOARD, layoutId: LAYOUT, sizeId: 6, angle: ANGLE }),
        ),
      );
    expect(discovered.map((row) => row.key)).toContain(KEY);

    // It reads as a Boardsesh-made list, like the cohort lists: made by
    // Boardsesh, its kind and angle read off the key, and Discover filters on it.
    expect(await discoveredCard({ generatedKind: 'new-benchmarks' })).toMatchObject({
      creatorName: 'Boardsesh',
      generatedKind: 'new-benchmarks',
      generatedAngle: ANGLE,
    });
    expect(await discoveredCard({ generatedKind: 'crowd-favorites' })).toBeUndefined();
    // "More from Boardsesh" leaves it out when it has its own shelf.
    expect(await discoveredCard({ excludeGeneratedKinds: ['new-benchmarks'] })).toBeUndefined();
    expect(await discoveredCard({ excludeGeneratedKinds: ['fresh'] })).toBeDefined();
    const otherAngle = await db
      .select({ key: dbSchema.playlists.generatedRecommendation })
      .from(dbSchema.playlists)
      .where(generatedPlaylistsForBoardCondition({ boardType: BOARD, layoutId: LAYOUT, sizeId: 6, angle: 45 }));
    expect(otherAngle.map((row) => row.key)).not.toContain(KEY);

    // Discover counts only the climbs that fit the viewer's size, the way the
    // playlist trims itself when opened. mid-a fits only size 7, new-a both.
    await db
      .update(dbSchema.boardClimbs)
      .set({ compatibleSizeIds: [7] })
      .where(eq(dbSchema.boardClimbs.uuid, climbUuid('mid-a')));
    await db
      .update(dbSchema.boardClimbs)
      .set({ compatibleSizeIds: [6, 7] })
      .where(inArray(dbSchema.boardClimbs.uuid, [climbUuid('new-a')]));
    expect(await discoveredCount(6)).toBe(5);
    expect(await discoveredCount(7)).toBe(2);
    // No climb fits size 99: the card is hidden instead of opening empty.
    expect(await discoveredCount(99)).toBeUndefined();
    // Without an angle (Discover's New benchmarks shelf asks for every angle of
    // the layout), the size still trims the count.
    expect((await discoveredCard({ sizeId: 7, generatedKind: 'new-benchmarks' }))?.climbCount).toBe(2);
    // The size band reads the trimmed count too.
    expect(await discoveredCount(6, { minClimbs: 6 })).toBeUndefined();
    expect(await discoveredCount(6, { minClimbs: 5 })).toBe(5);
    await db
      .update(dbSchema.boardClimbs)
      .set({ compatibleSizeIds: [6] })
      .where(inArray(dbSchema.boardClimbs.uuid, [climbUuid('mid-a'), climbUuid('new-a')]));

    // Night four: nothing changed, so the playlist is not rewritten.
    const fourth = await nightly(new Date('2026-12-04T06:00:00.000Z'));
    expect(fourth.newBenchmarkPlaylists).toMatchObject({ written: [], unchanged: 1 });
    expect((await playlist()).updatedAt).toEqual(published.updatedAt);

    // Night five: every new mark leaves the list; the playlist is unpublished, not deleted.
    await setBenchmark(['mid-a', 'mid-b', 'mid-c', 'new-a', 'new-b', 'new-c'], 'nan');
    const fifth = await nightly(new Date('2026-12-05T06:00:00.000Z'));
    expect(fifth.newBenchmarkPlaylists).toMatchObject({ unpublished: 1 });
    const unpublished = await playlist();
    expect(unpublished.isPublic).toBe(false);
    expect(await playlistClimbUuids(unpublished.id)).toHaveLength(6);
  });
});
