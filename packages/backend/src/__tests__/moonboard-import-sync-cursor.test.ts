import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { and, eq, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { v5 as uuidv5 } from 'uuid';
import { applyMoonBoardLogbook, MOONBOARD_LOGBOOK_IMPORT_NOTES } from '@boardsesh/db/moonboard';
import { findStaleClimbStatsKeys } from '@boardsesh/db/queries';
import {
  boardClimbAliases,
  boardClimbs,
  boardClimbStats,
  boardseshTicks,
  logbookChangeWatermark,
  playlistClimbs,
  playlistOwnership,
  playlists,
  userFavorites,
} from '@boardsesh/db/schema';
import type { ConnectionContext, SyncCursorInput, SyncResult } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { syncQueries } from '../graphql/resolvers/sync/queries';
import { readLogbookFeedPage, LOGBOOK_FEED_ORIGIN, type LogbookFeedCursor } from '../services/logbook-feed';
import { waitForLogbookFeedHorizon } from './logbook-feed-horizon';
import { getWorkerDatabaseUrl } from './worker-db';

/**
 * A MoonBoard import that waits on its locks and stays open while the climber's
 * other devices keep syncing (#8358 review).
 *
 * The import's transaction starts, then waits on the per-climber import lock.
 * Meanwhile a phone saves a tick, a favourite, a playlist and a statistics change,
 * and a device pulls them, moving every offline cursor past the import's start.
 * When the import commits, a device pulling from those cursors must still get
 * every row the import wrote, and the partner logbook feed, read while the import
 * was open, must deliver every imported tick.
 *
 * The migrations behind the triggers are real (schema-sql.ts). The two MoonBoard
 * receipt tables come straight from their generated migrations below.
 *
 * Revert to prove this fails without its fix: remove the stampTicksForOfflineSync
 * or stampStatsForOfflineSync call in packages/db/src/moonboard/logbook.ts. The
 * tick or statistics pull then misses the imported rows, and the climb-stats
 * self-heal takes the imported sends for a lost recompute.
 */

const CLIMBER = 'moonboard-sync-cursor-climber';
const IMPORT_APPLICATION = 'moonboard-sync-cursor-import';
const climbOf = (problemId: number) => uuidv5(`moonboard:${problemId}`, uuidv5.DNS);
const LOGGED = climbOf(42);
const CLAIMED = climbOf(43);
const NATIVE = climbOf(44);

const migration = (name: string) => readFileSync(new URL(`../../../db/drizzle/${name}.sql`, import.meta.url), 'utf8');

const clients: Array<ReturnType<typeof postgres>> = [];
function openClient(applicationName?: string): ReturnType<typeof postgres> {
  const client = postgres(getWorkerDatabaseUrl(), {
    max: 1,
    onnotice: () => {},
    ...(applicationName ? { connection: { application_name: applicationName } } : {}),
  });
  clients.push(client);
  return client;
}

beforeAll(async () => {
  const admin = openClient();
  await admin.unsafe(`DROP TABLE IF EXISTS moonboard_import_jobs, moonboard_logbook_entries,
    moonboard_list_item_receipts, moonboard_list_receipts CASCADE`);
  await admin.unsafe(migration('0356_moonboard_oneoff_user_import'));
  await admin.unsafe(migration('0357_moonboard_list_receipts'));
});

afterAll(async () => {
  const [admin] = clients;
  await admin?.unsafe(`DROP TABLE IF EXISTS moonboard_import_jobs, moonboard_logbook_entries,
    moonboard_list_item_receipts, moonboard_list_receipts CASCADE`);
  await Promise.all(clients.map((client) => client.end({ timeout: 2 }).catch(() => {})));
});

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((settle) => setTimeout(settle, milliseconds));
}

const context = {
  connectionId: 'moonboard-sync-cursor',
  isAuthenticated: true,
  userId: CLIMBER,
  sessionId: null,
  controllerId: null,
  controllerApiKey: null,
} as unknown as ConnectionContext;

type Pull = (cursor: SyncCursorInput | null) => Promise<SyncResult>;
const pulls: Record<'ticks' | 'favourites' | 'playlists' | 'playlistClimbs' | 'stats', Pull> = {
  ticks: (cursor) => syncQueries.syncTicks(undefined, { cursor, limit: 500 }, context),
  favourites: (cursor) => syncQueries.syncFavorites(undefined, { cursor, limit: 500 }, context),
  playlists: (cursor) => syncQueries.syncPlaylists(undefined, { cursor, limit: 500 }, context),
  playlistClimbs: (cursor) => syncQueries.syncPlaylistClimbs(undefined, { cursor, limit: 500 }, context),
  stats: (cursor) => syncQueries.syncClimbStats(undefined, { boardType: 'moonboard', cursor, limit: 500 }, context),
};
type Surface = keyof typeof pulls;
type Cursors = Record<Surface, SyncCursorInput | null>;

/** Pull every page of every surface from `cursors`, as a device's sync pass does. */
async function pullAll(cursors: Cursors): Promise<{ cursors: Cursors; documents: Record<Surface, string[]> }> {
  const next = { ...cursors };
  const documents = {} as Record<Surface, string[]>;
  for (const surface of Object.keys(pulls) as Surface[]) {
    documents[surface] = [];
    for (;;) {
      const page = await pulls[surface](next[surface]);
      documents[surface].push(...page.documents.map((document) => documentKey(surface, document)));
      next[surface] = page.cursor;
      if (!page.hasMore) {
        break;
      }
    }
  }
  return { cursors: next, documents };
}

function documentKey(surface: Surface, document: unknown): string {
  const row = document as Record<string, unknown>;
  if (surface === 'ticks' || surface === 'playlists') {
    return String(row.uuid);
  }
  if (surface === 'playlistClimbs') {
    return `${String(row.playlist_uuid)}:${String(row.climb_uuid)}`;
  }
  return `${String(row.climb_uuid)}:${String(row.angle)}`;
}

/** Every tick a partner reading from `cursor` is handed, and where it resumes. */
async function readFeed(cursor: LogbookFeedCursor): Promise<{ cursor: LogbookFeedCursor; ticks: string[] }> {
  const ticks: string[] = [];
  let current = cursor;
  for (;;) {
    const page = await readLogbookFeedPage(db, { userId: CLIMBER, cursor: current, limit: 100 });
    if (page.status !== 'ok') {
      throw new Error(`Feed expired: ${page.reason}`);
    }
    for (const entry of page.entries) {
      if (entry.type === 'tick') {
        ticks.push(entry.tick.uuid);
      }
    }
    current = { generation: page.generation, ...page.next };
    if (!page.hasMore) {
      return { cursor: current, ticks };
    }
  }
}

/** The import's transaction start, once it is waiting on a lock. */
async function importWaitingSince(blockerPid?: number): Promise<string> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const [waiting] = (await db.execute(sql`
      SELECT xact_start::timestamp::text AS started FROM pg_stat_activity
      WHERE datname = current_database() AND application_name = ${IMPORT_APPLICATION}
        AND wait_event_type = 'Lock'
        AND (${blockerPid ?? null}::integer IS NULL OR ${blockerPid ?? null} = ANY(pg_blocking_pids(pid)))
    `)) as unknown as Array<{ started: string }>;
    if (waiting) {
      return waiting.started;
    }
    if (Date.now() > deadline) {
      throw new Error('The import never waited on its lock');
    }
    await delay(25);
  }
}

const logbookRow = (apiId: number, itemId: number, dateClimbed: string, tries: string) => ({
  apiId,
  itemId,
  setup: 1,
  configuration: 1,
  climbedAngle: '40°',
  dateClimbed: `${dateClimbed}T00:00:00`,
  logbookType: 'problem',
  tries,
  attempts: 0,
  userGrade: '6A',
  userRating: 3,
  comment: '',
  isBenchmark: false,
});
const listRow = (listApiId: number, listname: string, itemApiId: number) => ({
  listApiId,
  listname,
  listDescription: null,
  listItemApiId: listApiId * 1000 + itemApiId,
  listDateInserted: '2026-01-01T00:00:00',
  listDateUpdated: null,
  setup: 1,
  order: 0,
  configuration: 3,
  board: 0,
  itemApiId,
  listType: 1,
  problemName: 'Synthetic problem',
  problemGrade: '6B+',
  gymId: 0,
});
const logbook = [
  logbookRow(1, 42, '2026-01-02', 'Flashed'),
  logbookRow(2, 43, '2026-01-03', 'Flashed'),
  logbookRow(3, 42, '2026-01-05', '2nd try'),
];
const lists = [listRow(10, '_mn_favourites_hidden', 42), listRow(11, 'Projects', 43)];
const snapshot = {
  schemaVersion: 1,
  scope: 'authenticated_account_own_logbook',
  accountId: 'account',
  count: logbook.length,
  observedAppCount: logbook.length,
  response: { gyms: [], logbook },
  lists: {
    schemaVersion: 1,
    scope: 'authenticated_account_own_lists',
    count: lists.length,
    response: { gyms: [], lists },
  },
};

async function seed(): Promise<string> {
  await db.execute(sql`
    TRUNCATE TABLE boardsesh_ticks, user_favorites, playlists, playlist_ownership, playlist_climbs,
      board_climb_stats, board_climb_aliases, sync_deletions, logbook_changes, logbook_session_changes,
      moonboard_import_jobs, moonboard_logbook_entries, moonboard_list_item_receipts, moonboard_list_receipts
    RESTART IDENTITY CASCADE
  `);
  await db.execute(sql`DELETE FROM board_climbs WHERE board_type = 'moonboard'`);
  await db.execute(sql`
    INSERT INTO users (id, email, name, created_at, updated_at)
    VALUES (${CLIMBER}, ${`${CLIMBER}@test.com`}, 'Synthetic Climber', now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  for (const uuid of [LOGGED, CLAIMED, NATIVE]) {
    await db.insert(boardClimbs).values({ uuid, boardType: 'moonboard', layoutId: 2, name: uuid });
    await db
      .insert(boardClimbAliases)
      .values({ boardType: 'moonboard', aliasUuid: uuid, canonicalUuid: uuid, source: 'test' });
  }
  // CLAIMED carries the climber's own native flash, which the import claims.
  await db.insert(boardClimbStats).values([
    { boardType: 'moonboard', climbUuid: LOGGED, angle: 40, ascensionistCount: 100, upstreamAscensionistCount: 100 },
    {
      boardType: 'moonboard',
      climbUuid: CLAIMED,
      angle: 40,
      ascensionistCount: 101,
      upstreamAscensionistCount: 100,
      boardseshAscensionistCount: 1,
    },
    { boardType: 'moonboard', climbUuid: NATIVE, angle: 40, ascensionistCount: 100, upstreamAscensionistCount: 100 },
  ]);
  const claimedTick = 'moonboard-sync-cursor-native-flash';
  await db.insert(boardseshTicks).values({
    uuid: claimedTick,
    userId: CLIMBER,
    boardType: 'moonboard',
    climbUuid: CLAIMED,
    angle: 40,
    status: 'flash',
    attemptCount: 1,
    climbedAt: '2026-01-03 18:00:00',
  });
  return claimedTick;
}

/** What a phone saves while the import waits: one row on every surface it syncs. */
async function savePhoneWrites(): Promise<{ tick: string; playlist: string }> {
  const tick = 'moonboard-sync-cursor-phone-tick';
  await db.insert(boardseshTicks).values({
    uuid: tick,
    userId: CLIMBER,
    boardType: 'moonboard',
    climbUuid: NATIVE,
    angle: 40,
    status: 'attempt',
    attemptCount: 3,
    climbedAt: '2026-02-01 18:00:00',
  });
  await db.insert(userFavorites).values({ userId: CLIMBER, boardName: 'moonboard', climbUuid: NATIVE, angle: 40 });
  const playlist = 'moonboard-sync-cursor-phone-playlist';
  const [created] = await db
    .insert(playlists)
    .values({ uuid: playlist, boardType: 'moonboard', name: 'Phone', isPublic: false })
    .returning({ id: playlists.id });
  await db.insert(playlistOwnership).values({ playlistId: created.id, userId: CLIMBER, role: 'owner' });
  await db.insert(playlistClimbs).values({ playlistId: created.id, climbUuid: NATIVE, angle: 40, position: 0 });
  await db
    .update(boardClimbStats)
    .set({ displayDifficulty: 17 })
    .where(and(eq(boardClimbStats.climbUuid, NATIVE), eq(boardClimbStats.angle, 40)));
  return { tick, playlist };
}

describe('MoonBoard import against concurrent offline sync and the partner feed', () => {
  it('delivers imported lists after waiting on another writer’s statistics row lock', async () => {
    const claimedTick = await seed();
    const empty: Cursors = { ticks: null, favourites: null, playlists: null, playlistClimbs: null, stats: null };
    const before = await pullAll(empty);
    const locked = deferred();
    const release = deferred();
    let blockerPid: number | undefined;
    const holding = openClient().begin(async (transaction) => {
      const [backend] = await transaction<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      blockerPid = backend.pid;
      await transaction`SELECT climb_uuid FROM board_climb_stats
        WHERE board_type = 'moonboard' AND climb_uuid = ${CLAIMED} AND angle = 40 FOR UPDATE`;
      locked.resolve();
      await release.promise;
    });
    let importing: ReturnType<typeof applyMoonBoardLogbook> | undefined;
    try {
      await Promise.race([locked.promise, holding]);
      expect(blockerPid).toBeTypeOf('number');
      importing = applyMoonBoardLogbook(openClient(IMPORT_APPLICATION), CLIMBER, 'account', snapshot);
      // Wait for this specific row-lock holder, not the import's advisory lock.
      // The harness sets the sync stability window to zero, so advancing these
      // real cursors reproduces an arbitrarily long statistics wait without a sleep.
      await importWaitingSince(blockerPid);
      const phone = await savePhoneWrites();
      const during = await pullAll(before.cursors);
      expect(during.documents.favourites).toEqual([`${NATIVE}:40`]);
      expect(during.documents.playlists).toEqual([phone.playlist]);
      expect(during.documents.playlistClimbs).toEqual([`${phone.playlist}:${NATIVE}`]);

      release.resolve();
      await holding;
      const imported = await importing;
      expect(imported.lists).toEqual({
        count: 2,
        favouritesAdded: 1,
        playlistsCreated: 1,
        playlistItemsAdded: 1,
        unmatched: 0,
      });
      const [{ playlist_uuid: importedPlaylist }] = (await db.execute(
        sql`SELECT playlist_uuid FROM moonboard_list_receipts WHERE list_id = '11'`,
      )) as unknown as Array<{ playlist_uuid: string }>;
      const after = await pullAll(during.cursors);
      expect(after.documents.favourites).toEqual([`${LOGGED}:40`]);
      expect(after.documents.playlists).toEqual([importedPlaylist]);
      expect(after.documents.playlistClimbs).toEqual([`${importedPlaylist}:${CLAIMED}`]);

      // Moving lists must keep the claim's statistics newer than its tick, so
      // the hourly self-heal does not mistake this import for a lost recompute.
      const [{ stats_are_newer: statsAreNewer }] = (await db.execute(sql`
        SELECT stats.updated_at > tick.updated_at AS stats_are_newer
        FROM board_climb_stats stats JOIN boardsesh_ticks tick
          ON tick.board_type = stats.board_type AND tick.climb_uuid = stats.climb_uuid AND tick.angle = stats.angle
        WHERE tick.uuid = ${claimedTick}
      `)) as unknown as Array<{ stats_are_newer: boolean }>;
      expect(statsAreNewer).toBe(true);
    } finally {
      release.resolve();
      await holding;
      await importing;
    }
  }, 120_000);

  it('delivers imported ticks and fresh statistics after waiting on a playlist edit', async () => {
    const claimedTick = await seed();
    const importedPlaylist = 'moonboard-sync-cursor-existing-playlist';
    const [existingPlaylist] = await db
      .insert(playlists)
      .values({ uuid: importedPlaylist, boardType: 'moonboard', name: 'Projects', isPublic: false })
      .returning({ id: playlists.id });
    await db.insert(playlistOwnership).values({ playlistId: existingPlaylist.id, userId: CLIMBER, role: 'owner' });
    await db.execute(sql`INSERT INTO moonboard_list_receipts (user_id, account_id, list_id, playlist_uuid)
      VALUES (${CLIMBER}, 'account', '11', ${importedPlaylist})`);
    const otherClimber = 'moonboard-sync-cursor-other-climber';
    await db.execute(sql`
      INSERT INTO users (id, email, name, created_at, updated_at)
      VALUES (${otherClimber}, ${`${otherClimber}@test.com`}, 'Another Climber', now(), now())
      ON CONFLICT (id) DO NOTHING
    `);
    const empty: Cursors = { ticks: null, favourites: null, playlists: null, playlistClimbs: null, stats: null };
    const before = await pullAll(empty);
    const locked = deferred();
    const release = deferred();
    let blockerPid: number | undefined;
    const holding = openClient().begin(async (transaction) => {
      const [backend] = await transaction<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      blockerPid = backend.pid;
      // updatePlaylist takes this lock before editing an existing playlist.
      await transaction`SELECT id FROM playlists WHERE uuid = ${importedPlaylist} FOR UPDATE`;
      locked.resolve();
      await release.promise;
    });
    let importing: ReturnType<typeof applyMoonBoardLogbook> | undefined;
    try {
      await Promise.race([locked.promise, holding]);
      expect(blockerPid).toBeTypeOf('number');
      importing = applyMoonBoardLogbook(openClient(IMPORT_APPLICATION), CLIMBER, 'account', snapshot);
      // The import's KEY SHARE must wait for this particular playlist editor.
      // A zero stability window makes a newer committed phone write sufficient
      // to reproduce a wait exceeding the production window, without a sleep.
      await importWaitingSince(blockerPid);
      const phone = await savePhoneWrites();
      const during = await pullAll(before.cursors);
      expect(during.documents.ticks).toEqual([phone.tick]);
      expect(during.documents.stats).toEqual([`${NATIVE}:40`]);

      // A different climber's tick can commit while the import holds statistics locks. Simulate their recompute being
      // lost: the final import aggregate must read this send, rather than merely stamp its earlier aggregate.
      await db.insert(boardseshTicks).values({
        uuid: 'moonboard-sync-cursor-concurrent-send',
        userId: otherClimber,
        boardType: 'moonboard',
        climbUuid: CLAIMED,
        angle: 40,
        status: 'flash',
        attemptCount: 1,
        climbedAt: '2026-02-02 18:00:00',
      });

      release.resolve();
      await holding;
      const imported = await importing;
      expect(imported.lists).toEqual({
        count: 2,
        favouritesAdded: 1,
        playlistsCreated: 0,
        playlistItemsAdded: 1,
        unmatched: 0,
      });
      const importedTicks = (
        await db
          .select({ uuid: boardseshTicks.uuid })
          .from(boardseshTicks)
          .where(and(eq(boardseshTicks.userId, CLIMBER), eq(boardseshTicks.origin, 'moonboard_import')))
      )
        .map(({ uuid }) => uuid)
        .sort();
      expect(importedTicks).toHaveLength(3);
      expect(importedTicks).toContain(claimedTick);
      const after = await pullAll(during.cursors);
      expect([...after.documents.ticks].sort()).toEqual(importedTicks);
      expect(after.documents.stats).toContain(`${CLAIMED}:40`);
      expect(after.documents.favourites).toEqual([`${LOGGED}:40`]);
      expect(after.documents.playlists).toEqual([importedPlaylist]);
      expect(after.documents.playlistClimbs).toEqual([`${importedPlaylist}:${CLAIMED}`]);
      const [claimedStats] = await db
        .select({ nativeSenders: boardClimbStats.boardseshAscensionistCount })
        .from(boardClimbStats)
        .where(and(eq(boardClimbStats.climbUuid, CLAIMED), eq(boardClimbStats.angle, 40)));
      expect(claimedStats.nativeSenders).toBe(1);
      const stale = await findStaleClimbStatsKeys(db);
      expect(stale).not.toContainEqual({ boardType: 'moonboard', climbUuid: CLAIMED, angle: 40 });
    } finally {
      release.resolve();
      await holding;
      await importing;
    }
  }, 120_000);

  it('delivers every imported row to a device and a partner that read while the import was open', async () => {
    const claimedTick = await seed();
    const empty: Cursors = { ticks: null, favourites: null, playlists: null, playlistClimbs: null, stats: null };
    const before = await pullAll(empty);
    expect(before.documents.ticks).toEqual([claimedTick]);
    const [{ generation }] = await db
      .select({ generation: logbookChangeWatermark.feedGeneration })
      .from(logbookChangeWatermark);
    const feedStart: LogbookFeedCursor = { generation, ...LOGBOOK_FEED_ORIGIN };

    // Hold the per-climber import lock so the import's transaction opens and waits.
    const holding = deferred();
    const release = deferred();
    const holder = openClient();
    const held = holder.begin(async (transaction) => {
      await transaction`SELECT pg_advisory_xact_lock(hashtext(${`moonboard-logbook:${CLIMBER}`}))`;
      holding.resolve();
      await release.promise;
    });
    await holding.promise;

    const paused = deferred();
    const resume = deferred();
    const importing = applyMoonBoardLogbook(openClient(IMPORT_APPLICATION), CLIMBER, 'account', snapshot, {
      beforeCommit: async () => {
        paused.resolve();
        await resume.promise;
      },
    });
    const importStart = await importWaitingSince();

    // A phone saves on every surface after the import's start; a device pulls it all.
    const phone = await savePhoneWrites();
    const [{ racing }] = (await db.execute(sql`
      SELECT bool_and(updated_at > ${importStart}::timestamp) AS racing FROM (
        SELECT updated_at FROM boardsesh_ticks WHERE uuid = ${phone.tick}
        UNION ALL SELECT updated_at FROM board_climb_stats WHERE climb_uuid = ${NATIVE}
      ) phone_rows
    `)) as unknown as Array<{ racing: boolean }>;
    expect(racing).toBe(true);
    const during = await pullAll(before.cursors);
    expect(during.documents.ticks).toEqual([phone.tick]);
    expect(during.documents.favourites).toEqual([`${NATIVE}:40`]);
    expect(during.documents.playlists).toEqual([phone.playlist]);
    expect(during.documents.playlistClimbs).toEqual([`${phone.playlist}:${NATIVE}`]);
    expect(during.documents.stats).toEqual([`${NATIVE}:40`]);

    // Let the import write everything, then read the partner feed while it is still open.
    release.resolve();
    await held;
    await paused.promise;
    const feedWhileOpen = await readFeed(feedStart);
    resume.resolve();
    const result = await importing;
    expect(result).toEqual({
      count: 3,
      inserted: 2,
      claimed: 1,
      unresolvedProblemIds: [],
      notes: Object.fromEntries(MOONBOARD_LOGBOOK_IMPORT_NOTES.map((note) => [note, 0])),
      lists: { count: 2, favouritesAdded: 1, playlistsCreated: 1, playlistItemsAdded: 1, unmatched: 0 },
    });

    const importedTicks = (
      await db
        .select({ uuid: boardseshTicks.uuid })
        .from(boardseshTicks)
        .where(eq(boardseshTicks.origin, 'moonboard_import'))
    )
      .map(({ uuid }) => uuid)
      .sort();
    expect(importedTicks).toHaveLength(3);
    expect(importedTicks).toContain(claimedTick);
    const [{ playlist_uuid: importedPlaylist }] = (await db.execute(
      sql`SELECT playlist_uuid FROM moonboard_list_receipts WHERE list_id = '11'`,
    )) as unknown as Array<{ playlist_uuid: string }>;

    // The device resumes from the cursors it already holds.
    const after = await pullAll(during.cursors);
    expect([...after.documents.ticks].sort()).toEqual(importedTicks);
    expect(after.documents.favourites).toEqual([`${LOGGED}:40`]);
    expect(after.documents.playlists).toEqual([importedPlaylist]);
    expect(after.documents.playlistClimbs).toEqual([`${importedPlaylist}:${CLAIMED}`]);
    // The claim moved the climber's flash out of the Boardsesh count.
    expect(after.documents.stats).toContain(`${CLAIMED}:40`);
    // The statistics row the import changed ends newer than the imported sends on it, so the hourly self-heal does not
    // take them for a lost recompute. LOGGED's row did not change (imported ticks are already in MoonBoard's own
    // count), so it keeps its old stamp and the self-heal re-derives it once, changing nothing, as it did before the
    // import re-dated anything.
    const stale = await findStaleClimbStatsKeys(db);
    expect(stale.filter(({ boardType }) => boardType === 'moonboard')).toEqual([
      { boardType: 'moonboard', climbUuid: LOGGED, angle: 40 },
    ]);

    // The partner resumes from the cursor it took while the import was open.
    for (const uuid of importedTicks.filter((imported) => imported !== claimedTick)) {
      expect(feedWhileOpen.ticks).not.toContain(uuid);
    }
    await waitForLogbookFeedHorizon();
    const feedAfter = await readFeed(feedWhileOpen.cursor);
    expect([...new Set(feedAfter.ticks)].sort()).toEqual(expect.arrayContaining(importedTicks));
  }, 120_000);
});
