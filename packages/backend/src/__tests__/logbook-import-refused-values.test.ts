import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import { getBoardHolePlacements } from '@boardsesh/board-constants/product-sizes';
import { serveLogbookImports } from './helpers/logbook-import-server';
import { db } from '../db/client';

vi.mock('../handlers/auth-admission', () => ({
  validateHttpAuthToken: async (token: string) => ({ available: true, auth: { userId: token } }),
}));

/**
 * A logbook file with a value the database refuses, through the real importers.
 * The climber has to read which value it is: importing the same file again fails
 * the same way.
 */

const CLIMBER = 'refused-values-climber';
const KILTER_CLIMB = 'Refused Values Fixture';
const MOON_CLIMB = 'Refused Values Moon';
const MOON_PROBLEM = 884201;
const MOON_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const SIX_A_PLUS = 17;

const [, , holdX, holdY] = getBoardHolePlacements('kilter')['1-1'][0];
const hold = { x: holdX, y: holdY, role: 'start' };

const ascent = {
  climb: KILTER_CLIMB,
  angle: 40,
  count: 1,
  climbed_at: '2026-01-02 18:30:00',
  created_at: '2026-01-02 18:31:00',
};
const otherAscent = { ...ascent, climbed_at: '2026-01-03 18:30:00' };
const climb = {
  name: 'My Project',
  layout: 'Kilter Board Original',
  created_at: '2026-01-02 18:30:00',
  is_draft: true,
  holds: [hold],
};
const moonBoardRow = {
  lineNumber: 14,
  name: MOON_CLIMB,
  grade: '6A+',
  tries: 'Project',
  attempts: 2,
  rating: 3,
  date: '02/01/2026',
};

let imports: Awaited<ReturnType<typeof serveLogbookImports>>;

type ImportOutcome = { status: number; type: string; error?: string };

/** The last line of the import's stream, which says how it ended. */
async function outcome(path: '/aurora' | '/moonboard', body: unknown): Promise<ImportOutcome> {
  const response = await imports.post(path, body, CLIMBER);
  const lines = (await response.text()).trim().split('\n');
  return { status: response.status, ...(JSON.parse(lines[lines.length - 1]) as Omit<ImportOutcome, 'status'>) };
}

const importAurora = (file: Record<string, unknown>) =>
  outcome('/aurora', { boardType: 'kilter', data: { user: { username: 'climber' }, ...file } });
const importMoonBoard = (row: Record<string, unknown>) =>
  outcome('/moonboard', { data: { logs: [{ ...moonBoardRow, ...row }] } });

const fileProblem = (error: string) => ({ status: 200, type: 'error', code: 'BAD_USER_INPUT', error });

beforeAll(async () => {
  imports = await serveLogbookImports();
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS boardsesh_ticks_aurora_id_unique ON boardsesh_ticks (aurora_id)`,
  );
  // As in packages/db, where this index is what limits the length of a name.
  await db.execute(sql`CREATE INDEX IF NOT EXISTS board_climbs_name_idx ON board_climbs (board_type, name)`);
  await db.execute(sql`
    INSERT INTO users (id, email, name, created_at, updated_at)
    VALUES (${CLIMBER}, ${`${CLIMBER}@test.com`}, 'Refused Values', now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  const moonClimbUuid = uuidv5(`moonboard:${MOON_PROBLEM}`, MOON_NAMESPACE);
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, frames_count, is_draft, is_listed, created_at)
    VALUES
      ('refused-values-kilter', 'kilter', 1, 'test-setter', ${KILTER_CLIMB}, 'p1r42', 1, false, true, '2024-01-01'),
      (${moonClimbUuid}, 'moonboard', 2, 'test-setter', ${MOON_CLIMB}, 'p1r42', 1, false, true, '2024-01-01')
  `);
  await db.execute(sql`
    INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty)
    VALUES ('moonboard', ${moonClimbUuid}, 40, ${SIX_A_PLUS})
  `);
});

beforeEach(async () => {
  await db.execute(sql`DELETE FROM boardsesh_ticks WHERE user_id = ${CLIMBER}`);
  await db.execute(sql`DELETE FROM board_climbs WHERE user_id = ${CLIMBER}`);
});

afterAll(() => imports.close());

describe('an Aurora export with a value we cannot save', () => {
  it('imports the rows around it when they are fine', async () => {
    expect(await importAurora({ ascents: [ascent], climbs: [climb] })).toMatchObject({
      type: 'complete',
      results: { ascents: { imported: 1 }, climbs: { imported: 1 } },
    });
  });

  it.each([
    [{ climbed_at: 'unknown' }, '"climbed_at" should be a date like 2026-01-31 18:30:00'],
    [{ climbed_at: '31/12/2025 10:00:00' }, '"climbed_at" should be a date like 2026-01-31 18:30:00'],
    [{ climbed_at: '0000-01-01 00:00:00' }, '"climbed_at" should be a date like 2026-01-31 18:30:00'],
    [{ climbed_at: '' }, '"climbed_at" is missing'],
    [{ created_at: 'unknown' }, '"created_at" should be a date like 2026-01-31 18:30:00'],
    [{ angle: 40.5 }, '"angle" should be a whole number'],
    [{ count: 1.5 }, '"count" should be a whole number'],
    [{ count: 1e12 }, '"count" isn\'t something we can read'],
    [{ is_ascent: false, tries: 1.5 }, '"tries" should be a whole number'],
  ])('names the ascent and the field for %j', async (row, problem) => {
    expect(await importAurora({ ascents: [otherAscent, { ...ascent, ...row }] })).toEqual(
      fileProblem(`We couldn't read the ascent of "${KILTER_CLIMB}" in this file: ${problem}.`),
    );
  });

  it.each([
    ['the climb', { climbs: [climb, { ...climb, name: 'My\0Project' }] }, '"name" has a character in it that'],
    ['the climb', { climbs: [climb, { ...climb, holds: [hold, { ...hold, x: -0.5 }] }] }, '"holds" isn\'t something'],
    ['the attempt on', { attempts: [{ ...ascent, climb: 'My\0Project' }] }, '"climb" has a character in it that'],
    [
      'the circuit',
      { circuits: [{ name: 'Warm up', color: 'ff0000', created_at: '2026-01-02', climbs: ['My\0Project'] }] },
      '"climbs" isn\'t something',
    ],
  ])('names %s and the field', async (row, file, problem) => {
    const answer = await importAurora(file);
    expect(answer).toEqual(fileProblem(expect.stringContaining(problem)));
    expect(answer.error).toMatch(new RegExp(`^We couldn't read ${row} "`));
  });

  it('still imports a file whose bad row is not one it saves', async () => {
    const unknownClimb = { ...ascent, climb: 'No Such Climb', climbed_at: 'unknown' };
    expect(await importAurora({ ascents: [ascent, unknownClimb, { ...ascent, count: 1.5 }] })).toMatchObject({
      type: 'complete',
      results: { ascents: { imported: 1, skipped: 1, failed: 1 } },
    });
  });
});

describe('a long climb name', () => {
  it('imports the longest name in the Kilter catalogue', async () => {
    expect(await importAurora({ climbs: [climb, { ...climb, name: '\u{1F38C}'.repeat(1321) }] })).toMatchObject({
      type: 'complete',
      results: { climbs: { imported: 2, failed: 0 } },
    });
  });

  it('says so when the name is too long for the database', async () => {
    const longName = Array.from({ length: 1000 }, (_, index) => String.fromCodePoint(0x4e00 + index * 7)).join('');
    expect(await importAurora({ climbs: [climb, { ...climb, name: longName }] })).toEqual(
      fileProblem(
        `A climb name in this file is too long for us to save, and the longest one is "${longName.slice(0, 60)}…".`,
      ),
    );
  });
});

describe('a MoonBoard CSV with a value we cannot save', () => {
  it('imports the row when it is fine', async () => {
    expect(await importMoonBoard({})).toMatchObject({ type: 'complete', results: { attempts: { imported: 1 } } });
  });

  it.each([
    [{ attempts: 1e12 }, '"attempts" isn\'t something we can read'],
    [{ tries: '999999999999 try' }, '"tries" is more tries than we can save'],
    [{ comment: 'So\0close' }, '"comment" has a character in it that we can\'t save'],
    [{ name: 'My\0Project' }, '"name" has a character in it that we can\'t save'],
  ])('names the line and the field for %j', async (row, problem) => {
    expect(await importMoonBoard(row)).toEqual(fileProblem(`We couldn't read line 14 in this file: ${problem}.`));
  });
});
