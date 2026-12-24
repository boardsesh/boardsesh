import { setImmediate } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, inArray, isNull, ne, notExists, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { accumulateFramesToMaps, isSentinelHoldState } from '@boardsesh/board-constants/hold-states';
import { mergeCatalogCharacteristicsSql, populateDenormalizedColumns } from '@boardsesh/db/queries';
import { boardClimbAliases, boardClimbHolds, boardClimbs } from '@boardsesh/db/schema';
import { CLIMB_CHARACTERISTICS } from '@boardsesh/shared-schema';
import type { KilterCatalogClimb } from '../api/kilter-rest';
import {
  catalogClimbColumns,
  catalogClimbFields,
  isPublishedCatalogClimb,
  shouldNotifyForNewCanonical,
} from './catalog-climb';
import { decodeGripsClimbConcat } from './catalog-parse';
import { storedUuidCasings, type LayoutCatalogClimbRow, type LayoutCatalogIndex } from './catalog-index';
import type { CatalogWriteRunner } from './catalog-sync';
import { fingerprintFromHolds, type HoldTuple } from './fingerprint';
import type { NewClimbInfo } from './notifications';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
type RefreshOptions = {
  climbs: KilterCatalogClimb[];
  index: LayoutCatalogIndex;
  deletedLowerUuids: ReadonlySet<string> | null;
  write: CatalogWriteRunner;
  notify: (tx: DrizzleDb, climbs: NewClimbInfo[]) => Promise<void>;
  log: (message: string) => void;
  draftUuids?: Set<string>;
};

type CatalogEdit = {
  previous?: LayoutCatalogClimbRow;
  uuid: string;
  climb: KilterCatalogClimb;
  frames: string;
  fingerprint: string;
  holds: HoldTuple[];
};

function holdsMatch(previous: LayoutCatalogClimbRow, edit: CatalogEdit): boolean {
  if (previous.framesCount !== edit.climb.frameCount) {
    return false;
  }
  if (previous.framesCount === 1) {
    return previous.fingerprint === edit.fingerprint;
  }
  // A clear (x) changes playback without changing any hold tuple. Legacy
  // absolute frames and Grips deltas can also represent the same sequence.
  return (
    !!previous.animatedFrames &&
    isDeepStrictEqual(
      accumulateFramesToMaps(previous.animatedFrames, 'kilter'),
      accumulateFramesToMaps(edit.frames, 'kilter'),
    )
  );
}

/** A draft is never a dedup target. Only a valid listed row can promote it. */
export function planCatalogEdit(
  climb: KilterCatalogClimb,
  index: LayoutCatalogIndex,
  deletedLowerUuids: ReadonlySet<string> | null,
): CatalogEdit | null {
  const lowerUuid = climb.climbUuid.toLowerCase();
  const isDraft = climb.isDraft === true && climb.isDeleted === false;
  if ((!isDraft && !isPublishedCatalogClimb(climb)) || deletedLowerUuids?.has(lowerUuid)) {
    return null;
  }
  const storedUuid = index.existingByLowerUuid.get(lowerUuid);
  const previous = storedUuid ? index.existingCanonicalMeta.get(storedUuid) : undefined;
  // Public inserts still use the normal fingerprint dedup and notification path.
  if (!previous && (!climb.isDraft || storedUuid)) {
    return null;
  }
  if (previous && (previous.userId !== null || previous.isBoardseshAuthored || !previous.synced)) {
    return null;
  }
  // An old draft can arrive through a second Grips layout. It must never
  // hide a published climb or replace public holds with private ones.
  if (previous && !previous.isDraft && climb.isDraft) {
    return null;
  }
  if (previous?.isDraft && !climb.isDraft && !deletedLowerUuids) {
    return null;
  }
  if (!climb.climbConcat || !Number.isInteger(climb.frameCount) || climb.frameCount < 1) {
    return null;
  }
  const decoded = decodeGripsClimbConcat(climb.climbConcat, index.holeToPlacement, climb.frameCount);
  if (!decoded.ok || !decoded.holds.length || decoded.holds.some((hold) => isSentinelHoldState(hold.holdState))) {
    return null;
  }
  const edit = {
    previous,
    uuid: storedUuid ?? climb.climbUuid,
    climb,
    frames: decoded.frames,
    holds: decoded.holds,
    fingerprint: fingerprintFromHolds(decoded.holds),
  };
  if (previous && Boolean(previous.isDraft) === climb.isDraft && holdsMatch(previous, edit)) {
    const draft = previous.draftDetails;
    if (
      !climb.isDraft ||
      (previous.isListed === false &&
        draft &&
        draft.name === climb.name &&
        draft.description === (climb.description ?? '') &&
        draft.setter === climb.username)
    ) {
      return null;
    }
  }
  return edit;
}

async function writeEdit(tx: DrizzleDb, layoutId: number, edit: CatalogEdit) {
  const { uuid, climb, previous } = edit;
  const fields = catalogClimbFields(climb, edit.frames, edit.fingerprint);
  if (!previous) {
    const [inserted] = await tx
      .insert(boardClimbs)
      .values({
        ...fields,
        boardType: 'kilter',
        layoutId,
        uuid,
        createdAt: climb.createdAt,
      })
      .onConflictDoNothing()
      .returning(catalogClimbColumns);
    return inserted;
  }

  // Never change the meaning of another upstream climb's ticks. A shared
  // canonical needs its aliases split before its holds can be changed.
  const shared = tx
    .select({ uuid: boardClimbAliases.aliasUuid })
    .from(boardClimbAliases)
    .where(
      and(
        eq(boardClimbAliases.boardType, 'kilter'),
        eq(boardClimbAliases.canonicalUuid, uuid),
        ne(boardClimbAliases.aliasUuid, uuid),
      ),
    );
  const [updated] = await tx
    .update(boardClimbs)
    .set({
      ...fields,
      // Ordinary re-listing remains subject to the deletion guards in catalog-sync.
      isListed: previous.isDraft ? fields.isListed : boardClimbs.isListed,
      characteristics: mergeCatalogCharacteristicsSql(
        boardClimbs.characteristics,
        sql`${sql.param(fields.characteristics)}::text[]`,
        [CLIMB_CHARACTERISTICS.NO_MATCH],
      ),
      // The size calculation only writes rows with a match. Clear stale sizes
      // when a newly added hold is outside every known board.
      compatibleSizeIds: null,
      requiredSetIds: null,
    })
    .where(
      and(
        eq(boardClimbs.boardType, 'kilter'),
        eq(boardClimbs.layoutId, layoutId),
        eq(boardClimbs.uuid, uuid),
        isNull(boardClimbs.userId),
        eq(boardClimbs.isBoardseshAuthored, false),
        eq(boardClimbs.synced, true),
        sql`${boardClimbs.holdFingerprint} IS NOT DISTINCT FROM ${previous.fingerprint}`,
        sql`${boardClimbs.isDraft} IS NOT DISTINCT FROM ${previous.isDraft}`,
        notExists(shared),
      ),
    )
    .returning(catalogClimbColumns);
  return updated;
}

// The layout index cannot see a draft's UUID on another layout, or a
// folded alias. Look the whole batch up in either stored casing. Published
// edits and existing drafts need neither lookup.
async function reservedDraftKeys(tx: DrizzleDb, edits: CatalogEdit[]) {
  const keys = storedUuidCasings(edits.filter((edit) => !edit.previous).map(({ uuid }) => uuid));
  if (!keys.length) {
    return new Set<string>();
  }
  const aliases = await tx
    .select({ uuid: boardClimbAliases.aliasUuid })
    .from(boardClimbAliases)
    .where(and(eq(boardClimbAliases.boardType, 'kilter'), inArray(boardClimbAliases.aliasUuid, keys)));
  const climbs = await tx
    .select({ uuid: boardClimbs.uuid })
    .from(boardClimbs)
    .where(and(eq(boardClimbs.boardType, 'kilter'), inArray(boardClimbs.uuid, keys)));
  return new Set([...aliases, ...climbs].map(({ uuid }) => uuid.toLowerCase()));
}

async function applyEdits(tx: DrizzleDb, options: RefreshOptions, edits: CatalogEdit[]) {
  const changed: LayoutCatalogClimbRow[] = [];
  const published: NewClimbInfo[] = [];
  const replacements = [];
  const layoutId = options.index.layoutId;
  const reserved = await reservedDraftKeys(tx, edits);
  for (const edit of edits) {
    if (reserved.has(edit.uuid.toLowerCase())) {
      continue;
    }
    const saved = await writeEdit(tx, layoutId, edit);
    if (!saved) {
      continue;
    }
    changed.push(saved);
    for (const hold of edit.holds) {
      replacements.push({ ...hold, boardType: 'kilter', climbUuid: saved.uuid });
    }
    if (edit.previous?.isDraft && !saved.isDraft && shouldNotifyForNewCanonical(edit.climb.createdAt, new Date())) {
      published.push({ uuid: saved.uuid, layoutId, name: edit.climb.name, setterUsername: edit.climb.username });
    }
  }
  if (changed.length) {
    const uuids = changed.map(({ uuid }) => uuid);
    await tx
      .delete(boardClimbHolds)
      .where(and(eq(boardClimbHolds.boardType, 'kilter'), inArray(boardClimbHolds.climbUuid, uuids)));
    // The holds table keeps the first role of a placement across frames, just
    // like the insert path. The frames string retains every transition.
    for (let start = 0; start < replacements.length; start += 1000) {
      await tx
        .insert(boardClimbHolds)
        .values(replacements.slice(start, start + 1000))
        .onConflictDoNothing();
    }
    await populateDenormalizedColumns(tx, 'kilter', uuids);
    if (published.length) {
      await options.notify(tx, published);
    }
  }
  return changed;
}

function updateIndex(index: LayoutCatalogIndex, changed: LayoutCatalogClimbRow[]) {
  const missing = new Set<string>();
  for (const row of changed) {
    const old = index.existingCanonicalMeta.get(row.uuid)?.fingerprint;
    if (old && index.fingerprintToCanonical.get(old) === row.uuid) {
      index.fingerprintToCanonical.delete(old);
      missing.add(old);
    }
    index.existingCanonicalMeta.set(row.uuid, row);
    index.existingByLowerUuid.set(row.uuid.toLowerCase(), row.uuid);
  }
  // A legacy duplicate can still own the old fingerprint. Preserve the first
  // matching canonical, including when two upstream climbs exchanged holds.
  if (missing.size) {
    for (const row of index.existingCanonicalMeta.values()) {
      if (!row.isDraft && row.fingerprint && missing.delete(row.fingerprint)) {
        index.fingerprintToCanonical.set(row.fingerprint, row.uuid);
      }
    }
  }
  for (const row of changed) {
    if (!row.isDraft && row.fingerprint && !index.fingerprintToCanonical.has(row.fingerprint)) {
      index.fingerprintToCanonical.set(row.fingerprint, row.uuid);
    }
  }
}

/** Refresh before folding new UUIDs, independent of the order of the REST response. */
export async function refreshCatalogHolds(options: RefreshOptions) {
  const { index, climbs, deletedLowerUuids, write, log } = options;
  const pending = new Map<string, CatalogEdit>();
  for (const [position, climb] of climbs.entries()) {
    // A large layout can contain 180k climbs. Let the worker renew its lease.
    if (position && position % 5000 === 0) {
      await setImmediate();
    }
    const edit = planCatalogEdit(climb, index, deletedLowerUuids);
    if (edit) {
      pending.set(edit.uuid.toLowerCase(), edit);
    }
  }
  if (!pending.size) {
    return;
  }
  const edits = [...pending.values()];
  const changed: LayoutCatalogClimbRow[] = [];
  for (let start = 0; start < edits.length; start += 50) {
    const batch = edits.slice(start, start + 50);
    const saved = await write((db) => db.transaction((tx) => applyEdits(tx, options, batch)));
    changed.push(...saved);
  }
  updateIndex(index, changed);
  for (const row of changed) {
    if (row.isDraft) {
      options.draftUuids?.add(row.uuid.toLowerCase());
    }
  }
  log(
    `[kilter-catalog] layout ${index.layoutId}: refreshed ${changed.length} climbs, skipped ${edits.length - changed.length} conflicts`,
  );
}

// All layouts share the UUID primary key. A listing on the wrong layout must
// never append public holds or announce a draft we couldn't safely promote.
export async function loadDraftUuids(db: DrizzleDb) {
  const rows = await db
    .select({ uuid: boardClimbs.uuid })
    .from(boardClimbs)
    .where(and(eq(boardClimbs.boardType, 'kilter'), eq(boardClimbs.isDraft, true)));
  return new Set(rows.map(({ uuid }) => uuid.toLowerCase()));
}
