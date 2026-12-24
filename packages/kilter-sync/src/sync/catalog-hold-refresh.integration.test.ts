import { describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { boardClimbAliases, boardClimbHolds, boardClimbs } from '@boardsesh/db/schema';
import type { KilterCatalogClimb } from '../api/kilter-rest';
import { catalogClimbColumns } from './catalog-climb';
import { refreshCatalogHolds } from './catalog-hold-refresh';
import { buildLayoutCatalogIndex, buildSelfAliasLowerSet } from './catalog-index';
import { fingerprintFromHolds } from './fingerprint';

function localDatabaseUrl() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl || !URL.canParse(databaseUrl)) {
    return null;
  }
  const { protocol, hostname } = new URL(databaseUrl);
  return ['postgres:', 'postgresql:'].includes(protocol) && ['localhost', '127.0.0.1', 'postgres'].includes(hostname)
    ? databaseUrl
    : null;
}

const databaseUrl = localDatabaseUrl();
type Db = ReturnType<typeof drizzle>;
const uuid = 'EXISTING';
const holeToPlacement = new Map([
  [10, 100],
  [20, 200],
  [30, 300],
  [40, 400],
  [50, 500],
]);
const original = [
  { holdId: 100, frameNumber: 0, holdState: 'STARTING' },
  { holdId: 200, frameNumber: 0, holdState: 'HAND' },
  { holdId: 300, frameNumber: 0, holdState: 'FINISH' },
  { holdId: 400, frameNumber: 0, holdState: 'FOOT' },
];
const corrected = [
  original[0],
  { holdId: 200, frameNumber: 0, holdState: 'FOOT' },
  original[2],
  { holdId: 500, frameNumber: 0, holdState: 'FOOT' },
];
const published: KilterCatalogClimb = {
  climbUuid: uuid.toLowerCase(),
  climbConcat: 'h10p12h20p15h30p14h50p15',
  name: 'New feet',
  description: '',
  edgeLeft: 4,
  edgeRight: 126,
  edgeBottom: 4,
  edgeTop: 130,
  frameCount: 1,
  framesPace: 0,
  userUuid: null,
  username: 'Setter',
  productName: 'Kilter Board Original',
  productLayoutUuid: '27',
  allowMatch: true,
  isDraft: false,
  isListed: true,
  isDeleted: false,
  accumulatedHoldSetValue: null,
  origin: 'NATIVE',
  createdAt: '2026-07-01T01:12:00Z',
  updatedAt: '2026-07-01T02:00:00Z',
};

// A single session owns only temporary tables. Keep autocommit on so that a
// missing transaction in the refresh would leave a partial write behind.
async function withCatalog(check: (db: Db) => Promise<void>) {
  const client = postgres(databaseUrl ?? '', { max: 1, prepare: false });
  const db = drizzle(client);
  try {
    await db.execute(sql`SET search_path TO pg_temp`);
    await db.execute(sql`CREATE TEMP TABLE board_climbs (
      uuid text PRIMARY KEY, board_type text, layout_id int, user_id text, is_boardsesh_authored boolean DEFAULT false,
      is_listed boolean DEFAULT true, is_draft boolean DEFAULT false, synced boolean DEFAULT true,
      frames text, frames_count int DEFAULT 1, frames_pace int DEFAULT 0, hold_fingerprint text,
      edge_left int, edge_right int, edge_bottom int, edge_top int, required_set_ids int[], compatible_size_ids int[],
      setter_id int, setter_username text, name text, description text, characteristics text[], created_at text,
      published_at text, hsm int, angle int, controller_route_uuid text, is_hidden boolean DEFAULT false,
      hidden_at timestamp, sync_error text, source_metadata jsonb, missing_hold_count int, retired_by_reset boolean,
      revision_number int DEFAULT 1, holds_revision_number int DEFAULT 1, updated_at timestamp DEFAULT now(),
      sync_seq bigserial
    )`);
    await db.execute(sql`CREATE TEMP TABLE board_climb_holds (
      board_type text, climb_uuid text, hold_id int, hold_state text, frame_number int, created_at timestamp,
      PRIMARY KEY (board_type, climb_uuid, hold_id)
    )`);
    await db.execute(sql`CREATE TEMP TABLE board_climb_aliases (
      board_type text, alias_uuid text, canonical_uuid text, source text, first_seen_at timestamp, last_seen_at timestamp,
      PRIMARY KEY (board_type, alias_uuid)
    )`);
    await db.execute(sql`CREATE TEMP TABLE board_placements (
      board_type text, layout_id int, id int, hole_id int, set_id int
    )`);
    await db.execute(sql`CREATE TEMP TABLE board_holes (board_type text, id int, x int, y int)`);
    await db.execute(sql`CREATE TEMP TABLE board_product_sizes (
      board_type text, id int, edge_left int, edge_right int, edge_bottom int, edge_top int
    )`);
    await db.execute(sql`INSERT INTO board_placements VALUES
      ('kilter',1,100,10,1), ('kilter',1,200,20,1), ('kilter',1,300,30,1),
      ('kilter',1,400,40,1), ('kilter',1,500,50,20)`);
    await db.execute(sql`INSERT INTO board_product_sizes VALUES ('kilter',7,0,144,0,180), ('kilter',8,24,120,0,156)`);
    await check(db);
  } finally {
    await client.end();
  }
}

async function seedPublished(db: Db) {
  await db.insert(boardClimbs).values({
    uuid,
    boardType: 'kilter',
    layoutId: 1,
    isListed: true,
    frames: 'p100r12p200r13p300r14p400r15',
    holdFingerprint: fingerprintFromHolds(original),
    edgeLeft: 28,
    edgeRight: 104,
    edgeBottom: 32,
    edgeTop: 124,
    requiredSetIds: [1],
    compatibleSizeIds: [7, 8],
  });
  await db.insert(boardClimbHolds).values(original.map((hold) => ({ ...hold, boardType: 'kilter', climbUuid: uuid })));
  await db
    .insert(boardClimbAliases)
    .values({ boardType: 'kilter', aliasUuid: uuid, canonicalUuid: uuid, source: 'kilter' });
}

async function readCatalog(db: Db) {
  // Postgres changes ctid on every update, even an update to identical values.
  const climbs = await db
    .select({
      uuid: boardClimbs.uuid,
      isDraft: boardClimbs.isDraft,
      isListed: boardClimbs.isListed,
      name: boardClimbs.name,
      characteristics: boardClimbs.characteristics,
      version: sql<string>`ctid::text`,
      frames: boardClimbs.frames,
      fingerprint: boardClimbs.holdFingerprint,
      edgeLeft: boardClimbs.edgeLeft,
      edgeRight: boardClimbs.edgeRight,
      edgeBottom: boardClimbs.edgeBottom,
      edgeTop: boardClimbs.edgeTop,
      sets: boardClimbs.requiredSetIds,
      sizes: boardClimbs.compatibleSizeIds,
    })
    .from(boardClimbs);
  const holds = await db
    .select({
      version: sql<string>`ctid::text`,
      holdId: boardClimbHolds.holdId,
      frameNumber: boardClimbHolds.frameNumber,
      holdState: boardClimbHolds.holdState,
      climbUuid: boardClimbHolds.climbUuid,
    })
    .from(boardClimbHolds)
    .orderBy(boardClimbHolds.holdId);
  expect(climbs).toHaveLength(1);
  return { climb: climbs[0], holds };
}

async function refresh(db: Db, incoming = published, notified: string[] = []) {
  const climbRows = await db.select(catalogClimbColumns).from(boardClimbs);
  const aliases = await db
    .select({ uuid: boardClimbAliases.aliasUuid })
    .from(boardClimbAliases)
    .where(eq(boardClimbAliases.aliasUuid, boardClimbAliases.canonicalUuid));
  const index = buildLayoutCatalogIndex({
    layoutId: 1,
    holeToPlacement,
    existingSelfAliasLower: buildSelfAliasLowerSet(aliases.map((alias) => alias.uuid)),
    climbRows,
  });
  await refreshCatalogHolds({
    climbs: [incoming],
    index,
    deletedLowerUuids: new Set(),
    write: (callback) => callback(db),
    notify: async (_transaction, newCanonicals) => {
      notified.push(...newCanonicals.map((climb) => climb.uuid));
    },
    log: () => {},
  });
  return index;
}

describe.skipIf(!databaseUrl)('refreshCatalogHolds on PostgreSQL', () => {
  it.each([
    { changeOnPublish: true, scenario: 'new holds' },
    { changeOnPublish: false, scenario: 'the same holds' },
  ])('publishes a draft exactly once with $scenario', async ({ changeOnPublish }) => {
    await withCatalog(async (db) => {
      const notified: string[] = [];
      const createdAt = new Date(Date.now() - 60_000).toISOString();
      const firstDraft = {
        ...published,
        createdAt,
        updatedAt: createdAt,
        name: 'First draft',
        isListed: false,
        isDraft: true,
        climbConcat: 'h10p12h20p13h30p14',
      };
      const draftIndex = await refresh(db, firstDraft, notified);
      const draft = await readCatalog(db);
      expect(draft.climb).toMatchObject({
        uuid: firstDraft.climbUuid,
        name: 'First draft',
        frames: 'p100r12p200r13p300r14',
        isDraft: true,
        isListed: false,
      });
      expect(draftIndex.existingByLowerUuid.get(firstDraft.climbUuid)).toBe(firstDraft.climbUuid);
      expect(draftIndex.fingerprintToCanonical.size).toBe(0);
      const editedDraft = {
        ...firstDraft,
        name: 'Edited draft',
        updatedAt: new Date(Date.now() - 30_000).toISOString(),
        climbConcat: changeOnPublish ? 'h10p12h20p13h30p14h40p15' : published.climbConcat,
      };
      await refresh(db, editedDraft, notified);
      const edited = await readCatalog(db);
      expect(edited.climb).toMatchObject({
        name: 'Edited draft',
        isDraft: true,
        isListed: false,
        fingerprint: fingerprintFromHolds(changeOnPublish ? original : corrected),
      });
      await refresh(db, editedDraft, notified);
      expect(await readCatalog(db)).toEqual(edited);
      const renamed = { ...editedDraft, name: 'One more change' };
      await refresh(db, renamed, notified);
      expect((await readCatalog(db)).climb).toMatchObject({ name: renamed.name, isDraft: true, isListed: false });
      expect(notified).toEqual([]);

      const finalClimb = { ...published, description: 'No match', createdAt, updatedAt: new Date().toISOString() };
      const publishedIndex = await refresh(db, finalClimb, notified);
      const after = await readCatalog(db);
      expect(after.climb).toMatchObject({
        uuid: finalClimb.climbUuid,
        name: finalClimb.name,
        characteristics: ['no_match'],
        isDraft: false,
        isListed: true,
        frames: 'p100r12p200r15p300r14p500r15',
        fingerprint: fingerprintFromHolds(corrected),
      });
      expect(after.holds).toMatchObject(corrected);
      expect(publishedIndex.fingerprintToCanonical.get(fingerprintFromHolds(corrected))).toBe(finalClimb.climbUuid);
      await refresh(db, finalClimb, notified);
      expect(await readCatalog(db)).toEqual(after);
      expect(notified).toEqual([finalClimb.climbUuid]);
    });
  });

  it('replaces a foothold, changes a role, updates compatibility and leaves a repeat pass untouched', async () => {
    await withCatalog(async (db) => {
      await seedPublished(db);
      const index = await refresh(db);
      const after = await readCatalog(db);
      const fingerprint = fingerprintFromHolds(corrected);
      expect(index.fingerprintToCanonical.has(fingerprintFromHolds(original))).toBe(false);
      expect(index.fingerprintToCanonical.get(fingerprint)).toBe(uuid);
      expect(after.climb).toMatchObject({
        frames: 'p100r12p200r15p300r14p500r15',
        fingerprint,
        edgeLeft: 4,
        edgeRight: 126,
        edgeBottom: 4,
        edgeTop: 130,
        sets: [1, 20],
        sizes: [7],
      });
      expect(after.holds).toMatchObject(corrected.map((hold) => ({ ...hold, climbUuid: uuid })));
      await refresh(db);
      expect(await readCatalog(db)).toEqual(after);
    });
  });

  it('rolls back the frames and old holds when a replacement hold fails', async () => {
    await withCatalog(async (db) => {
      await seedPublished(db);
      await db.execute(sql`ALTER TABLE board_climb_holds ADD CONSTRAINT block_new_foot CHECK (hold_id <> 500)`);
      const before = await readCatalog(db);
      await expect(refresh(db)).rejects.toThrow();
      expect(await readCatalog(db)).toEqual(before);
    });
  });

  it('does not shadow a folded alias under different casing with a private draft', async () => {
    await withCatalog(async (db) => {
      await seedPublished(db);
      await db.insert(boardClimbAliases).values({
        boardType: 'kilter',
        aliasUuid: 'FOLDED',
        canonicalUuid: uuid,
        source: 'kilter',
      });
      const before = await readCatalog(db);
      await refresh(db, { ...published, climbUuid: 'folded', isDraft: true, isListed: false });
      expect(await readCatalog(db)).toEqual(before);
    });
  });

  it('leaves a canonical serving another upstream UUID intact', async () => {
    await withCatalog(async (db) => {
      await seedPublished(db);
      await db.insert(boardClimbAliases).values({
        boardType: 'kilter',
        aliasUuid: 'another-climb',
        canonicalUuid: uuid,
        source: 'kilter',
      });
      const before = await readCatalog(db);
      await refresh(db);
      expect(await readCatalog(db)).toEqual(before);
    });
  });
});
