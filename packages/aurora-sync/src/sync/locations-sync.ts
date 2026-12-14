import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import {
  formatLocationBoardName,
  resolveAuroraWallConfig,
  resolveDefaultAuroraLocationConfig,
  toLocationSyncLogger,
  upsertPublicBoardLocations,
  upsertPublicBoardLocationsInBatches,
  type LocationSyncSummary,
  type LocationWriteBatchRunner,
  type LocationBatchWriter,
  assertLocationBatchWriter,
  type PublicBoardLocationInput,
} from '@boardsesh/location-sync';
import type { AuroraBoardName } from '../api/types';
import { AURORA_BOARDS } from '../api/types';
import { fetchAuroraPins, type AuroraPin } from '../api/pins-api';
import type { AuroraGymUser } from '../api/gym-walls-api';
import { isAuroraRequestError } from '../api/errors';
import { findCrawledGymSourceKeys, markGymWallsCrawled } from '@boardsesh/db/queries';
import type { Wall } from '../api/sync-api-types';
import { syncAuroraWallSources } from './aurora-wall-sources';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
export type AuroraLocationBoardName = Exclude<AuroraBoardName, 'kilter'>;

/** How often the sequential gym crawl reports progress. Exported for tests. */
export const GYM_CRAWL_PROGRESS_INTERVAL = 50;

/**
 * Gyms whose walls the daemon reads per shared-sync cycle.
 *
 * At ~2.1s a request this is under a minute of the cycle, and with the hourly
 * shared-sync cooldown it covers the ~450 Aurora gyms in about a day. After
 * that the weekly re-read floor means most cycles find nothing due and cost
 * nothing at all.
 */
export const GYM_WALL_CRAWL_SLICE = 25;

export const AURORA_LOCATION_BOARDS = AURORA_BOARDS.filter(
  (board): board is AuroraLocationBoardName => board !== 'kilter',
);

/**
 * A pin plus whatever the authenticated `/users/{id}` lookup returned for it.
 * `user` is undefined when the gym couldn't be read — no credentials for this
 * board, a 404, or a failed request — and that gym falls back to the guessed
 * default config so it never disappears from the map.
 */
export type AuroraPinWithUser = {
  pin: AuroraPin;
  user?: AuroraGymUser;
};

function formatLocationName(gym: AuroraGymUser['gym']): string | null {
  const parts = [gym?.city, gym?.country].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(', ') : null;
}

function formatAddress(gym: AuroraGymUser['gym']): string | null {
  const parts = [gym?.address1, gym?.city, gym?.country].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * Collapse repeated (sourceKey, reason) pairs. The first wall shares the gym's
 * source key, so when it is the wall that fails validation the per-wall skip and
 * the whole-gym fallback both report against the same key — one gym, two lines
 * in an operator's summary. Mirrors kilter-sync's dedupeSkipped.
 */
function dedupeSkipped(
  skipped: Array<{ sourceKey: string; reason: string }>,
): Array<{ sourceKey: string; reason: string }> {
  const seen = new Set<string>();
  return skipped.filter((entry) => {
    // Newline can't appear in a source key or a reason, so it's an unambiguous
    // composite separator.
    const key = `${entry.sourceKey}\n${entry.reason}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/**
 * Deterministic wall order, so "the first wall" means the same thing on every
 * run. That matters because the first wall keeps the gym's original board
 * source key — see `wallSourceKey`.
 */
function orderedWalls(walls: readonly Wall[]): Wall[] {
  return [...walls].sort(
    (first, second) =>
      (first.created_at ?? '').localeCompare(second.created_at ?? '') || first.uuid.localeCompare(second.uuid),
  );
}

/**
 * Board source keys are hashed into deterministic board UUIDs
 * (`boardUuidForSource`), so changing one mints a NEW board row and orphans the
 * old one — along with its ticks, wall history and any printed QR code.
 *
 * The first wall therefore keeps the gym's original `{board}:{pin id}` key,
 * which is the only key this sync ever produced. Only additional walls, which
 * never had a row before, get a per-wall key.
 *
 * `wallIndex` MUST be the position among ALL of the gym's walls, not among the
 * listed ones. Indexed within the listed subset, un-listing the first wall slid
 * a sibling up to index 0, which silently rewrote the gym's long-lived board row
 * to a different wall's config (and orphaned that sibling's own row). Ordering
 * is by `created_at`, so a newly added wall always sorts last and can never
 * displace the wall that currently holds the gym key.
 */
function wallSourceKey(board: AuroraLocationBoardName, pinId: number, wall: Wall, wallIndex: number): string {
  const gymKey = `${board}:${pinId}`;
  return wallIndex === 0 ? gymKey : `${gymKey}:${wall.uuid}`;
}

export function buildAuroraLocationRecords(
  board: AuroraLocationBoardName,
  pins: AuroraPinWithUser[],
  /**
   * Gyms whose walls have already been read from Aurora at some point.
   *
   * The cheap pins-only sync runs hourly and publishes the guessed default for
   * any gym it can't read. Without this set it would overwrite an enriched row
   * straight back to the guess on its next run — undoing the crawl an hour
   * later, forever. For a gym in here we emit nothing instead, leaving the good
   * row alone; gyms not in it keep the historical fallback exactly.
   */
  crawledGymSourceKeys: ReadonlySet<string> = new Set(),
): { records: PublicBoardLocationInput[]; skipped: Array<{ sourceKey: string; reason: string }> } {
  const defaultConfig = resolveDefaultAuroraLocationConfig(board);
  const records: PublicBoardLocationInput[] = [];
  const skipped: Array<{ sourceKey: string; reason: string }> = [];

  for (const { pin, user } of pins) {
    const gymSourceKey = `${board}:${pin.id}`;
    const gymName = pin.name || `${formatLocationBoardName(board)} ${pin.id}`;
    const gymProfile = user?.gym ?? null;
    // The pin's coordinates stay authoritative: they are what the map has always
    // used, and the gym profile's pair can be blank or less precise.
    const common = {
      gymSourceKey,
      slugBase: `${gymName}-${board}`,
      latitude: pin.latitude ?? Number.NaN,
      longitude: pin.longitude ?? Number.NaN,
      gymName,
      gymAddress: formatAddress(gymProfile),
    };

    // Publish the historical guess rather than dropping the pin — a missing gym
    // is worse than an imprecise one — but record why in the summary so the gap
    // stays visible.
    const pushDefaultConfigFallback = (reason: string) => {
      if (crawledGymSourceKeys.has(gymSourceKey)) {
        // Real wall data already published for this gym; a guess must never
        // replace it just because this particular run couldn't read it.
        skipped.push({ sourceKey: gymSourceKey, reason: `${reason} (keeping previously crawled config)` });
        return;
      }
      if (!defaultConfig) {
        skipped.push({ sourceKey: gymSourceKey, reason: `unsupported ${board} default config` });
        return;
      }
      records.push({
        ...defaultConfig,
        ...common,
        sourceKey: gymSourceKey,
        name: `${gymName} - ${formatLocationBoardName(board)}`,
        locationName: formatLocationName(gymProfile),
      });
      skipped.push({ sourceKey: gymSourceKey, reason });
    };

    // Ordered over EVERY wall so each one's index — and therefore its source
    // key — is independent of which siblings happen to be listed this run.
    // `is_listed !== false` rather than `=== true` on purpose: the shared `Wall`
    // type is modelled on the sync payload, and the `/users/{id}` payload is not
    // guaranteed to carry every field, so a missing flag must mean "listed"
    // rather than silently hiding the gym's only wall.
    const allWalls = orderedWalls(user?.walls ?? []);
    const listedWalls = allWalls
      .map((wall, wallIndex) => ({ wall, wallIndex }))
      .filter(({ wall }) => wall.is_listed !== false);
    if (listedWalls.length === 0) {
      pushDefaultConfigFallback(user ? 'gym has no listed walls' : 'gym walls unavailable');
      continue;
    }

    const recordsBeforeGym = records.length;
    listedWalls.forEach(({ wall, wallIndex }) => {
      const sourceKey = wallSourceKey(board, pin.id, wall, wallIndex);
      const config = resolveAuroraWallConfig({
        boardType: board,
        layoutId: Number(wall.layout_id),
        productSizeId: Number(wall.product_size_id),
        setIds: (wall.set_ids ?? []).map(Number),
        angle: wall.angle,
        isAngleAdjustable: wall.is_adjustable === true,
      });
      if (!config) {
        skipped.push({
          sourceKey,
          reason: `unsupported ${board} wall config layout ${wall.layout_id} size ${wall.product_size_id}`,
        });
        return;
      }

      records.push({
        ...config,
        ...common,
        sourceKey,
        // The wall's own name when it has one — gyms label their walls, and a
        // gym with two of them needs them told apart.
        name: `${gymName} - ${wall.name || formatLocationBoardName(board)}`,
        locationName: formatLocationName(gymProfile),
        serialNumber: wall.serial_number,
      });
    });

    // Every listed wall failed validation. Without this the gym produced no
    // record at all and silently vanished from the map — the walls existed, so
    // the no-listed-walls fallback above never ran.
    if (records.length === recordsBeforeGym) {
      pushDefaultConfigFallback('no listed wall had a supported config');
    }
  }

  return { records, skipped: dedupeSkipped(skipped) };
}

export async function syncAuroraBoardLocations(args: {
  db: DrizzleDb;
  board: AuroraLocationBoardName;
  /**
   * Reads a gym's walls. Injected so the crawl's auth, rate limiting and
   * failure handling live with the caller and this stays testable without HTTP.
   * Omitted (or returning undefined) means every gym falls back to the default
   * config, which is exactly the pre-enrichment behaviour.
   */
  fetchGymUser?: (pin: AuroraPin, signal?: AbortSignal) => Promise<AuroraGymUser | undefined>;
  log?: (message: string) => void;
  /**
   * Runs the writes in batches of whole gyms, each in one transaction (a
   * background job's attempt fence). Unset, the writes go straight to `db` as
   * they always have. Provider HTTP runs before the first batch either way.
   */
  transaction?: LocationWriteBatchRunner;
  batchWriter?: LocationBatchWriter;
  /** Ends the pins request, the gym reads (and their pacing sleeps) and the write batches early. */
  signal?: AbortSignal;
}): Promise<LocationSyncSummary> {
  assertLocationBatchWriter(args.batchWriter);
  args.batchWriter?.prepare?.();
  const pins = await fetchAuroraPins(args.board, args.signal);
  const pinsWithUsers: AuroraPinWithUser[] = [];
  if (args.fetchGymUser) {
    args.log?.(`[aurora-locations] ${args.board}: reading walls for ${pins.gyms.length} gym(s)`);
  }
  // Set when a rate limit stops the read loop early: rethrown AFTER the flush
  // below, so a late-crawl 429 loses nothing already read (a full crawl is
  // hours long, and this buffers every gym in memory until the single upsert
  // at the end — see `crawlGymWallsForSourceKeys` for why a retry starting
  // over from the first gym would be its own regression).
  let rateLimitedError: unknown;
  for (const [pinIndex, pin] of pins.gyms.entries()) {
    // Sequential on purpose: Aurora rate-limits per board, and a fan-out over
    // several thousand gyms would trip it immediately. At ~30 requests a minute
    // that means hours for a full crawl, so log progress periodically —
    // otherwise the only production signal is a per-gym failure line, and a
    // healthy run looks identical to a stalled one.
    args.signal?.throwIfAborted();
    let user: AuroraGymUser | undefined;
    if (args.fetchGymUser) {
      try {
        user = await args.fetchGymUser(pin, args.signal);
      } catch (error) {
        if (!isAuroraRequestError(error) || error.code !== 'rate_limited') {
          throw error;
        }
        rateLimitedError = error;
        break;
      }
    }
    pinsWithUsers.push({ pin, user });
    // Log on the interval AND on the last gym: a 476-gym run whose final line
    // is "read 450/476" leaves an operator unable to tell completion from a
    // stall on the last stretch.
    const gymsRead = pinIndex + 1;
    if (args.fetchGymUser && (gymsRead % GYM_CRAWL_PROGRESS_INTERVAL === 0 || gymsRead === pins.gyms.length)) {
      args.log?.(`[aurora-locations] ${args.board}: read ${gymsRead}/${pins.gyms.length} gym(s)`);
    }
  }

  // Gyms already enriched by the daemon crawl. Without this the pins-only run
  // would republish the guessed default over every one of them, undoing the
  // crawl on its next hourly pass.
  const crawledGymSourceKeys = await findCrawledGymSourceKeys(
    args.db,
    pinsWithUsers.map(({ pin }) => `${args.board}:${pin.id}`),
  );

  const { records, skipped } = buildAuroraLocationRecords(args.board, pinsWithUsers, crawledGymSourceKeys);
  const summary = args.transaction
    ? await upsertPublicBoardLocationsInBatches(args.transaction, records, {
        logger: toLocationSyncLogger(args.log),
        batchWriter: args.batchWriter,
        signal: args.signal,
      })
    : await upsertPublicBoardLocations(args.db, records, {
        logger: toLocationSyncLogger(args.log),
        batchWriter: args.batchWriter,
      });

  if (args.transaction) {
    await args.transaction((transaction) => syncAuroraWallSources(transaction, args.board, pinsWithUsers, records));
  } else {
    await syncAuroraWallSources(args.db, args.board, pinsWithUsers, records);
  }

  // Stamped AFTER the upsert, so a gym is only marked once its data is actually
  // written. Stamping first meant a transient upsert failure left the gym
  // looking enriched while still holding the guess, and the "don't re-guess a
  // crawled gym" rule then protected the stale row from being corrected.
  //
  // Without stamping here at all, an enriched gym is only protected when the
  // DAEMON crawled it — a gym enriched by the explicit syncLocations command was
  // never marked, so the next hourly pins-only sync republished the guess over it.
  const readGymSourceKeys = pinsWithUsers
    .filter(({ user }) => user !== undefined)
    .map(({ pin }) => `${args.board}:${pin.id}`);
  if (readGymSourceKeys.length > 0) {
    if (args.transaction) {
      await args.transaction((transaction) => markGymWallsCrawled(transaction, readGymSourceKeys));
    } else {
      await markGymWallsCrawled(args.db, readGymSourceKeys);
    }
  }
  // Without credentials EVERY gym reports "walls unavailable", which buries the
  // real skips (unsupported configs) under thousands of identical lines. Collapse
  // that one reason into a single entry; it is a property of the run, not of any
  // particular gym.
  // Two run-wide reasons, both of which fire once per gym and so bury the
  // per-gym ones (unsupported configs) they exist alongside. The second matters
  // most AFTER the fleet is covered: from then on nearly every gym reports
  // "keeping previously crawled config" on every hourly run.
  const collapsible = [
    {
      match: 'gym walls unavailable',
      summarise: (n: number) => `${n} gyms used the default config — walls could not be read`,
    },
    {
      match: 'gym walls unavailable (keeping previously crawled config)',
      summarise: (n: number) => `${n} gyms kept their previously crawled config`,
    },
  ];
  let reportedSkips = skipped;
  for (const { match, summarise } of collapsible) {
    const matching = reportedSkips.filter((entry) => entry.reason === match);
    if (matching.length <= 1) {
      continue;
    }
    reportedSkips = [
      ...reportedSkips.filter((entry) => entry.reason !== match),
      { sourceKey: `${args.board}:*`, reason: summarise(matching.length) },
    ];
  }

  const mergedSummary = {
    ...summary,
    // The COUNT stays honest even though the entries are collapsed: callers
    // parse boardsSkipped as "how many gyms were skipped", and reporting 1 for
    // a run where three thousand gyms used the default would be a lie in the
    // number that is easiest to trust.
    boardsSkipped: summary.boardsSkipped + skipped.length,
    skipped: [...summary.skipped, ...reportedSkips],
  };
  args.log?.(
    `[aurora-locations] ${args.board}: upserted ${mergedSummary.boardsUpserted}/${mergedSummary.boardsSeen} board(s), ${mergedSummary.gymsUpserted} gym(s), skipped ${mergedSummary.boardsSkipped}`,
  );
  // Now that everything read so far is flushed, let the rate limit stop the
  // caller (and, for `syncAllAuroraBoardLocations`, the remaining boards) —
  // it just costs nothing already read.
  if (rateLimitedError !== undefined) {
    throw rateLimitedError;
  }
  return mergedSummary;
}

export async function syncAllAuroraBoardLocations(args: {
  db: DrizzleDb;
  fetchGymUser?: (board: AuroraLocationBoardName, pin: AuroraPin) => Promise<AuroraGymUser | undefined>;
  log?: (message: string) => void;
}): Promise<Record<AuroraLocationBoardName, LocationSyncSummary>> {
  const summaries = {} as Record<AuroraLocationBoardName, LocationSyncSummary>;
  for (const board of AURORA_LOCATION_BOARDS) {
    summaries[board] = await syncAuroraBoardLocations({
      db: args.db,
      board,
      fetchGymUser: args.fetchGymUser ? (pin) => args.fetchGymUser!(board, pin) : undefined,
      log: args.log,
    });
  }
  return summaries;
}

/**
 * Read walls for a specific set of gyms and publish what comes back.
 *
 * The daemon's incremental counterpart to `syncAuroraBoardLocations`: instead of
 * walking every pin it takes the slice the crawl scheduler picked, so a cycle
 * costs a bounded number of requests.
 *
 * Returns how many gyms were actually read. Only those are stamped as crawled —
 * a failed read stays unstamped so it sits at the front of the queue next cycle,
 * and a gym that genuinely has no walls still counts as read (otherwise it would
 * be retried forever and starve the rest of the fleet).
 */
export async function crawlGymWallsForSourceKeys(args: {
  db: DrizzleDb;
  board: AuroraLocationBoardName;
  sourceKeys: string[];
  fetchGymUser: (pin: AuroraPin, signal?: AbortSignal) => Promise<AuroraGymUser | undefined>;
  log?: (message: string) => void;
  /** As for {@link syncAuroraBoardLocations}: fenced write batches, HTTP between them. */
  transaction?: LocationWriteBatchRunner;
  batchWriter?: LocationBatchWriter;
  signal?: AbortSignal;
}): Promise<number> {
  assertLocationBatchWriter(args.batchWriter);
  args.batchWriter?.prepare?.();
  if (args.sourceKeys.length === 0) {
    return 0;
  }

  // One pins request for the whole slice: the crawl works from source keys, but
  // a published record still needs the gym's name and coordinates, and the pin
  // list is the same source the full sync uses. Cheaper and more consistent than
  // reconstructing them from our own rows.
  const pins = await fetchAuroraPins(args.board, args.signal);
  const pinsById = new Map(pins.gyms.map((pin) => [pin.id, pin]));

  const wanted = new Set(args.sourceKeys);
  const crawledSourceKeys: string[] = [];
  const missingGymIds: number[] = [];
  const pinsWithUsers: AuroraPinWithUser[] = [];
  // Set when a rate limit stops the slice early: rethrown AFTER the flush
  // below (same reasoning as syncAuroraBoardLocations), so it costs nothing
  // already read in this slice.
  let rateLimitedError: unknown;

  for (const sourceKey of args.sourceKeys) {
    // `{board}:{pin id}`; anything else is not a gym alias for this provider.
    const pinId = Number(sourceKey.slice(args.board.length + 1));
    const pin = pinsById.get(pinId);
    if (!Number.isFinite(pinId) || !pin) {
      // The gym is aliased in our table but absent from Aurora's pin list — it
      // closed, unlisted itself, or was renumbered. Stamp it so the crawl moves
      // on instead of re-attempting a gym that will never resolve.
      crawledSourceKeys.push(sourceKey);
      if (Number.isInteger(pinId) && pinId > 0) {
        missingGymIds.push(pinId);
      }
      continue;
    }

    args.signal?.throwIfAborted();
    let user: AuroraGymUser | undefined;
    try {
      user = await args.fetchGymUser(pin, args.signal);
    } catch (error) {
      if (!isAuroraRequestError(error) || error.code !== 'rate_limited') {
        throw error;
      }
      rateLimitedError = error;
      break;
    }
    if (!user) {
      continue;
    } // Unstamped: retried next cycle.
    pinsWithUsers.push({ pin, user });
    crawledSourceKeys.push(sourceKey);
  }

  const { records } = buildAuroraLocationRecords(args.board, pinsWithUsers, wanted);
  if (pinsWithUsers.length > 0) {
    // Every gym here was just read, so no default-config fallback can apply —
    // pass the wanted set so a gym whose walls came back empty keeps whatever
    // it already had rather than reverting to the guess.
    if (args.transaction) {
      await upsertPublicBoardLocationsInBatches(args.transaction, records, {
        logger: toLocationSyncLogger(args.log),
        batchWriter: args.batchWriter,
        signal: args.signal,
      });
    } else {
      await upsertPublicBoardLocations(args.db, records, {
        logger: toLocationSyncLogger(args.log),
        batchWriter: args.batchWriter,
      });
    }
  }

  // A successful pins response also revokes live bindings for gyms that vanished.
  // Keep this outside the fetched-profile branch for slices of only missing gyms.
  if (args.transaction) {
    await args.transaction((transaction) =>
      syncAuroraWallSources(transaction, args.board, pinsWithUsers, records, missingGymIds),
    );
  } else {
    await syncAuroraWallSources(args.db, args.board, pinsWithUsers, records, missingGymIds);
  }

  if (args.transaction) {
    await args.transaction((transaction) => markGymWallsCrawled(transaction, crawledSourceKeys));
  } else {
    await markGymWallsCrawled(args.db, crawledSourceKeys);
  }
  // Now that everything read so far is flushed and stamped, let the rate
  // limit stop the caller — it costs nothing already read in this slice.
  if (rateLimitedError !== undefined) {
    throw rateLimitedError;
  }
  return crawledSourceKeys.length;
}
