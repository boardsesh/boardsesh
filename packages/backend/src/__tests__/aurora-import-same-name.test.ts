import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { asc, eq, inArray, like, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
  boardClimbs,
  boardClimbStats,
  boardseshTicks,
  playlistClimbs,
  playlistOwnership,
  playlists,
  users,
} from '@boardsesh/db/schema';
import {
  auroraExportSchema,
  generateClimbImportUuid,
  generateJsonImportAuroraId,
  importJsonExportData,
  normalizeTimestamp,
} from '@boardsesh/aurora-sync/json-import';
import { db } from '../db/client';

/**
 * A log or circuit in an Aurora file only has a climb's name, and several climbs can have
 * it. The climb it is already on comes before the ranking, so the next import doesn't write
 * the log again on another one (#9236).
 */

const CLIMBER = 'same-name-climber';
const SOMEBODY_ELSE = 'same-name-somebody-else';
const NAME = 'Same Name';
// The climber's own imported climbs rank the same, and then the lower id gets the log.
const LOWER = `json-import-climb-${'1'.repeat(32)}`;
const HIGHER = `json-import-climb-${'2'.repeat(32)}`;
const CREATED_AT = '2026-01-02 18:30:00';

const log = {
  climb: NAME,
  angle: 40,
  count: 1,
  climbed_at: '2026-01-03 18:30:00',
  created_at: '2026-01-03 18:31:00',
};
const laterLog = { ...log, climbed_at: '2026-01-04 18:30:00' };
const circuit = { name: 'Projects', color: 'ff0000', created_at: CREATED_AT, climbs: [NAME] };

const importFile = (file: Record<string, unknown>) =>
  importJsonExportData(
    db as unknown as Parameters<typeof importJsonExportData>[0],
    CLIMBER,
    'kilter',
    auroraExportSchema.parse({ user: { username: 'climber' }, ...file }),
  );

const addClimb = (uuid: string, climb: Partial<typeof boardClimbs.$inferInsert> = {}) =>
  db.insert(boardClimbs).values({
    uuid,
    boardType: 'kilter',
    layoutId: 1,
    userId: CLIMBER,
    name: NAME,
    frames: 'p1r42',
    isDraft: true,
    isListed: false,
    createdAt: CREATED_AT,
    ...climb,
  });

/** A climb in the public lists that nobody on Boardsesh set. */
const addCatalogClimb = (uuid: string, name = NAME) =>
  addClimb(uuid, { userId: null, name, isDraft: false, isListed: true });

/** Sends on more than one angle, since each angle has its own row. */
const addSends = (climbUuid: string, ascensionistCount: number) =>
  db
    .insert(boardClimbStats)
    .values([40, 45].map((angle) => ({ boardType: 'kilter', climbUuid, angle, ascensionistCount })));

const importedLogId = (climbUuid: string, type: 'ascents' | 'bids') =>
  generateJsonImportAuroraId(CLIMBER, climbUuid, log.angle, normalizeTimestamp(log.climbed_at), type);

/** The log as an earlier import saved it, on a climb of choice. */
const addImportedLog = (climbUuid: string, tick: Partial<typeof boardseshTicks.$inferInsert> = {}) =>
  db.insert(boardseshTicks).values({
    uuid: randomUUID(),
    userId: CLIMBER,
    boardType: 'kilter',
    climbUuid,
    angle: log.angle,
    status: 'send',
    attemptCount: 1,
    climbedAt: log.climbed_at,
    origin: 'json_import',
    auroraType: 'ascents',
    auroraId: importedLogId(climbUuid, 'ascents'),
    updatedAt: '2026-01-05 00:00:00',
    auroraSyncedAt: '2026-01-05 00:00:00',
    ...tick,
  });

const savedLogs = () =>
  db
    .select({
      climbUuid: boardseshTicks.climbUuid,
      angle: boardseshTicks.angle,
      status: boardseshTicks.status,
      isMirror: boardseshTicks.isMirror,
    })
    .from(boardseshTicks)
    .where(eq(boardseshTicks.userId, CLIMBER))
    .orderBy(asc(boardseshTicks.climbedAt), asc(boardseshTicks.climbUuid));

const climbsWithLogs = async () => (await savedLogs()).map((tick) => tick.climbUuid);

const circuitClimbs = async (name = circuit.name) => {
  const rows = await db
    .select({ climbUuid: playlistClimbs.climbUuid })
    .from(playlistOwnership)
    .innerJoin(playlists, eq(playlists.id, playlistOwnership.playlistId))
    .innerJoin(playlistClimbs, eq(playlistClimbs.playlistId, playlists.id))
    .where(sql`${playlistOwnership.userId} = ${CLIMBER} AND ${playlists.name} = ${name}`)
    .orderBy(asc(playlistClimbs.position));
  return rows.map((row) => row.climbUuid);
};

const TEST_CLIMBS = 'same-name-%';

async function clearClimbers() {
  const climbers = [CLIMBER, SOMEBODY_ELSE];
  const owned = await db
    .select({ playlistId: playlistOwnership.playlistId })
    .from(playlistOwnership)
    .where(inArray(playlistOwnership.userId, climbers));
  if (owned.length > 0) {
    await db.delete(playlists).where(
      inArray(
        playlists.id,
        owned.map((row) => row.playlistId),
      ),
    );
  }
  await db.delete(boardseshTicks).where(inArray(boardseshTicks.userId, climbers));
  await db
    .delete(boardClimbStats)
    .where(
      sql`${boardClimbStats.climbUuid} LIKE ${TEST_CLIMBS} OR ${inArray(boardClimbStats.climbUuid, [LOWER, HIGHER])}`,
    );
  await db.delete(boardClimbs).where(inArray(boardClimbs.userId, climbers));
  await db.delete(boardClimbs).where(like(boardClimbs.uuid, TEST_CLIMBS));
}

beforeAll(async () => {
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS boardsesh_ticks_aurora_id_unique ON boardsesh_ticks (aurora_id)`,
  );
  await db
    .insert(users)
    .values([CLIMBER, SOMEBODY_ELSE].map((id) => ({ id, email: `${id}@test.com`, name: id })))
    .onConflictDoNothing();
});

beforeEach(clearClimbers);
afterAll(clearClimbers);

describe('a log that is already on another climb of the same name', () => {
  const importedNone = { imported: 0, skipped: 1, failed: 0 };

  beforeEach(async () => {
    await addClimb(LOWER);
    await addClimb(HIGHER);
  });

  it('stays the only one', async () => {
    // Earlier imports took the climb with the most sends.
    await addSends(HIGHER, 1);
    await addImportedLog(HIGHER);

    for (const _again of [1, 2]) {
      expect(await importFile({ ascents: [log] })).toMatchObject({ ascents: importedNone, unresolvedClimbs: [] });
      expect(await climbsWithLogs()).toEqual([HIGHER]);
    }
  });

  it('stays the only one when it is an attempt', async () => {
    await addImportedLog(HIGHER, { status: 'attempt', auroraType: 'bids' });
    expect(await importFile({ attempts: [log] })).toMatchObject({ attempts: importedNone });
    expect(await climbsWithLogs()).toEqual([HIGHER]);
  });

  it('stays the only one when the climber logged it in Boardsesh', async () => {
    await addImportedLog(HIGHER, { origin: 'native', auroraId: null, auroraType: null });
    expect(await importFile({ ascents: [log] })).toMatchObject({ ascents: importedNone });
    expect(await climbsWithLogs()).toEqual([HIGHER]);
  });

  it.each(['ascents', 'attempts'])('stays the only one after an edit in Boardsesh (%s)', async (kind) => {
    await addImportedLog(HIGHER, {
      angle: 45,
      climbedAt: '2026-01-03 19:00:00',
      auroraId: importedLogId(HIGHER, kind === 'ascents' ? 'ascents' : 'bids'),
    });
    expect(await importFile({ [kind]: [log] })).toMatchObject({ [kind]: importedNone });
    expect(await savedLogs()).toEqual([expect.objectContaining({ climbUuid: HIGHER, angle: 45 })]);
  });

  it('leaves a new log to the ranking', async () => {
    await addImportedLog(HIGHER);
    const otherAngle = { ...log, angle: 45 };
    expect(await importFile({ ascents: [log, laterLog], attempts: [otherAngle] })).toMatchObject({
      ascents: { imported: 1, skipped: 1, failed: 0 },
      attempts: { imported: 1, skipped: 0, failed: 0 },
    });
    expect(await savedLogs()).toEqual([
      expect.objectContaining({ climbUuid: LOWER, angle: 45, status: 'attempt' }),
      expect.objectContaining({ climbUuid: HIGHER, angle: 40 }),
      expect.objectContaining({ climbUuid: LOWER, angle: 40 }),
    ]);
  });

  it('counts once when the file has it twice', async () => {
    await addImportedLog(HIGHER);
    expect(await importFile({ ascents: [log, log, laterLog, laterLog] })).toMatchObject({
      ascents: { imported: 1, skipped: 3, failed: 0 },
    });
    expect(await climbsWithLogs()).toEqual([HIGHER, LOWER]);
  });

  it('is left alone when an earlier import wrote it on both climbs', async () => {
    await addImportedLog(LOWER);
    await addImportedLog(HIGHER);
    expect(await importFile({ ascents: [{ ...log, is_mirror: true }] })).toMatchObject({ ascents: importedNone });
    // The repair takes the one the ranking picks, as it did before.
    expect(await savedLogs()).toEqual([
      expect.objectContaining({ climbUuid: LOWER, isMirror: true }),
      expect.objectContaining({ climbUuid: HIGHER, isMirror: false }),
    ]);
  });

  it('becomes an attempt there when an old import saved the attempt as a send (#3301)', async () => {
    await addImportedLog(HIGHER);
    expect(await importFile({ ascents: [{ ...log, is_ascent: false, tries: 6 }] })).toMatchObject({
      attempts: importedNone,
    });
    expect(await savedLogs()).toEqual([expect.objectContaining({ climbUuid: HIGHER, status: 'attempt' })]);
  });

  it('becomes mirrored there when an old import lost that (#3521)', async () => {
    await addImportedLog(HIGHER);
    expect(await importFile({ ascents: [{ ...log, is_mirror: true }] })).toMatchObject({ ascents: importedNone });
    expect(await savedLogs()).toEqual([expect.objectContaining({ climbUuid: HIGHER, isMirror: true })]);
  });

  it('does not count when it is somebody else’s', async () => {
    await addClimb('same-name-listed', { userId: null, isDraft: false, isListed: true });
    await addImportedLog(HIGHER, { userId: SOMEBODY_ELSE });
    expect(await importFile({ ascents: [log] })).toMatchObject({ ascents: { imported: 1, skipped: 0, failed: 0 } });
    expect(await climbsWithLogs()).toEqual(['same-name-listed']);
  });

  it('stays the only one when the attempt was saved as a send and then edited in Boardsesh', async () => {
    await addImportedLog(HIGHER, { angle: 45 });
    expect(await importFile({ ascents: [{ ...log, is_ascent: false }] })).toMatchObject({ attempts: importedNone });
    expect(await savedLogs()).toEqual([expect.objectContaining({ climbUuid: HIGHER, angle: 45 })]);
  });

  it.each([
    ['a draft again', { isDraft: true, isListed: false }],
    ['off the lists', { isDraft: false, isListed: false }],
  ])('stays the only one when somebody else set the climb and it is %s', async (_how, hidden) => {
    await addClimb('same-name-hidden', { userId: SOMEBODY_ELSE, ...hidden });
    await addImportedLog('same-name-hidden');
    expect(await importFile({ ascents: [log, laterLog] })).toMatchObject({
      ascents: { imported: 1, skipped: 1, failed: 0 },
    });
    // Nothing new goes on a climb the climber may not see.
    expect(await climbsWithLogs()).toEqual(['same-name-hidden', LOWER]);
  });
});

it('keeps a log where it is when the other climb of that name gets more sends between two imports', async () => {
  await addCatalogClimb('same-name-popular');
  await addCatalogClimb('same-name-later-popular');
  await addSends('same-name-popular', 5);
  await importFile({ ascents: [log] });
  expect(await climbsWithLogs()).toEqual(['same-name-popular']);

  await addSends('same-name-later-popular', 50);
  expect(await importFile({ ascents: [log, laterLog] })).toMatchObject({
    ascents: { imported: 1, skipped: 1, failed: 0 },
  });
  expect(await climbsWithLogs()).toEqual(['same-name-popular', 'same-name-later-popular']);
});

it('keeps a log on a draft that was renamed in Boardsesh', async () => {
  const renamed = generateClimbImportUuid(CLIMBER, 'kilter', 1, NAME, CREATED_AT);
  const sameNameInFile = `json-import-climb-${'z'.repeat(32)}`;
  await addClimb(renamed, { name: 'Renamed Draft' });
  await addImportedLog(renamed);
  await addClimb(sameNameInFile);

  const ascents = [log, laterLog, { ...log, climb: 'Renamed Draft', climbed_at: '2026-01-05 18:30:00' }];
  expect(await importFile({ ascents })).toMatchObject({ ascents: { imported: 2, skipped: 1, failed: 0 } });
  // New logs still find it by its name in Boardsesh, since it is a draft.
  expect(await climbsWithLogs()).toEqual([renamed, sameNameInFile, renamed]);
});

// Aurora writes some emoji as question marks.
it('keeps a log on a climb with an emoji when there is a climb with a question mark by now', async () => {
  await addCatalogClimb('same-name-emoji', 'Friend Forever👭');
  const emojiLog = { ...log, climb: 'Friend Forever?' };
  await importFile({ ascents: [emojiLog] });
  expect(await climbsWithLogs()).toEqual(['same-name-emoji']);

  await addCatalogClimb('same-name-question-mark', 'Friend Forever?');
  expect(await importFile({ ascents: [emojiLog, { ...laterLog, climb: 'Friend Forever?' }] })).toMatchObject({
    ascents: { imported: 1, skipped: 1, failed: 0 },
  });
  expect(await climbsWithLogs()).toEqual(['same-name-emoji', 'same-name-question-mark']);
});

it('keeps a log on a climb with an emoji that somebody else has hidden since', async () => {
  await addClimb('same-name-hidden', { userId: SOMEBODY_ELSE, name: 'Friend Forever👭' });
  await addImportedLog('same-name-hidden');
  const emojiLogs = [log, laterLog].map((logged) => ({ ...logged, climb: 'Friend Forever?' }));
  expect(await importFile({ ascents: emojiLogs })).toMatchObject({
    ascents: { imported: 0, skipped: 1, failed: 1 },
    unresolvedClimbs: ['Friend Forever?'],
  });
  expect(await climbsWithLogs()).toEqual(['same-name-hidden']);
});

describe('a circuit with a name that two climbs have', () => {
  beforeEach(async () => {
    await addClimb(LOWER);
    await addClimb(HIGHER);
  });

  it('keeps the climb it has, and takes the ranked one when it has none', async () => {
    await importFile({ circuits: [circuit] });
    expect(await circuitClimbs()).toEqual([LOWER]);
    await db.update(playlistClimbs).set({ climbUuid: HIGHER }).where(eq(playlistClimbs.climbUuid, LOWER));

    await addCatalogClimb('same-name-other', 'Other Name');
    const answer = await importFile({
      circuits: [
        { ...circuit, climbs: ['Other Name', NAME, NAME] },
        { ...circuit, name: 'New Circuit' },
      ],
    });
    expect(answer).toMatchObject({ circuits: { imported: 2, skipped: 0, failed: 0 }, unresolvedCircuitClimbs: [] });
    expect(await circuitClimbs()).toEqual(['same-name-other', HIGHER]);
    expect(await circuitClimbs('New Circuit')).toEqual([LOWER]);
  });

  it('does not follow the climb’s logs', async () => {
    await addImportedLog(HIGHER);
    await importFile({ ascents: [log], circuits: [circuit] });
    expect(await climbsWithLogs()).toEqual([HIGHER]);
    expect(await circuitClimbs()).toEqual([LOWER]);
  });

  // Unlike a log, a circuit entry that moves is not there twice.
  it('does not keep a climb that somebody else has hidden since', async () => {
    await addClimb('same-name-hidden', { userId: SOMEBODY_ELSE });
    await addImportedLog('same-name-hidden');
    await importFile({ circuits: [circuit] });
    await db.update(playlistClimbs).set({ climbUuid: 'same-name-hidden' }).where(eq(playlistClimbs.climbUuid, LOWER));

    await importFile({ ascents: [log], circuits: [circuit] });
    expect(await climbsWithLogs()).toEqual(['same-name-hidden']);
    expect(await circuitClimbs()).toEqual([LOWER]);
  });
});

describe('a circuit with a climb that was renamed in Boardsesh', () => {
  const NEW_NAME = 'New Name';
  const renamed = generateClimbImportUuid(CLIMBER, 'kilter', 1, NAME, CREATED_AT);

  beforeEach(async () => {
    await addClimb(renamed);
    await importFile({ circuits: [circuit] });
    expect(await circuitClimbs()).toEqual([renamed]);
  });

  const publishWithNewName = () =>
    db
      .update(boardClimbs)
      .set({ name: NEW_NAME, isDraft: false, isListed: true, publishedAt: '2026-02-01 00:00:00' })
      .where(eq(boardClimbs.uuid, renamed));

  it.each([[[NAME, NEW_NAME]], [[NEW_NAME, NAME]]])(
    'gets the climb that has the new name in the file (%s)',
    async (climbs) => {
      await publishWithNewName();
      const added = { ...circuit, climbs };
      expect(await importFile({ circuits: [added] })).toMatchObject({ unresolvedCircuitClimbs: [NEW_NAME] });
      expect(await circuitClimbs()).toEqual([renamed]);

      await addCatalogClimb('same-name-new', NEW_NAME);
      const expected = climbs.map((name) => (name === NAME ? renamed : 'same-name-new'));
      for (const _again of [1, 2]) {
        expect(await importFile({ circuits: [added] })).toMatchObject({ unresolvedCircuitClimbs: [] });
        expect(await circuitClimbs()).toEqual(expected);
      }
    },
  );

  it.each([[[NAME, NEW_NAME]], [[NEW_NAME, NAME]]])(
    'reports the new name when only a renamed draft has it (%s)',
    async (climbs) => {
      await db.update(boardClimbs).set({ name: NEW_NAME }).where(eq(boardClimbs.uuid, renamed));
      const answer = await importFile({ circuits: [{ ...circuit, climbs }] });
      expect(answer).toMatchObject({ unresolvedCircuitClimbs: [NEW_NAME] });
      expect(await circuitClimbs()).toEqual([renamed]);
    },
  );

  it('gets it too when a listed climb has the old name by now', async () => {
    await publishWithNewName();
    await addCatalogClimb('same-name-listed');
    await addCatalogClimb('same-name-new', NEW_NAME);
    await importFile({ circuits: [{ ...circuit, climbs: [NEW_NAME, NAME] }] });
    expect(await circuitClimbs()).toEqual(['same-name-new', renamed]);
  });

  it('keeps it when it got the same new name in the Aurora app', async () => {
    await publishWithNewName();
    await addCatalogClimb('same-name-new', NEW_NAME);
    await importFile({ circuits: [{ ...circuit, climbs: [NEW_NAME] }] });
    expect(await circuitClimbs()).toEqual([renamed]);
  });
});
