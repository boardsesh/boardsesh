import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { asc, eq, sql } from 'drizzle-orm';
import { boardClimbs, boardseshTicks, playlistClimbs, playlistOwnership, playlists, users } from '@boardsesh/db/schema';
import { getBoardHolePlacements } from '@boardsesh/board-constants/product-sizes';
import { serveLogbookImports } from './helpers/logbook-import-server';
import { db } from '../db/client';

vi.mock('../handlers/auth-admission', () => ({
  validateHttpAuthToken: async (token: string) => ({ available: true, auth: { userId: token } }),
}));

/**
 * #9205: an Aurora file that lists one climb or circuit twice. Both rows get the
 * same id, and Postgres refuses an insert that has one id twice.
 */

const CLIMBER = 'same-climb-twice-climber';
const [firstPlacement, secondPlacement] = getBoardHolePlacements('kilter')['1-1'];
const startOn = ([, , x, y]: typeof firstPlacement) => [{ x, y, role: 'start' }];
const FIRST_FRAMES = `p${firstPlacement[0]}r42`;
const SECOND_FRAMES = `p${secondPlacement[0]}r42`;

const climb = {
  name: 'Twice In The File',
  layout: 'Kilter Board Original',
  created_at: '2026-01-02 18:30:00',
  is_draft: true,
  holds: startOn(firstPlacement),
};
const published = { ...climb, is_draft: false };
const laterHolds = startOn(secondPlacement);

const ascent = {
  climb: climb.name,
  angle: 40,
  count: 1,
  climbed_at: '2026-01-03 18:30:00',
  created_at: '2026-01-03 18:31:00',
};
const nextDay = { climbed_at: '2026-01-04 18:30:00', created_at: '2026-01-04 18:31:00' };

let imports: Awaited<ReturnType<typeof serveLogbookImports>>;

/** The last line of the import's stream, which says how it ended. */
async function importFile(file: Record<string, unknown>): Promise<unknown> {
  const body = { boardType: 'kilter', data: { user: { username: 'climber' }, ...file } };
  const response = await imports.post('/aurora', body, CLIMBER);
  return JSON.parse((await response.text()).trim().split('\n').at(-1) ?? '');
}

const savedClimbs = () =>
  db
    .select({ uuid: boardClimbs.uuid, frames: boardClimbs.frames, isDraft: boardClimbs.isDraft })
    .from(boardClimbs)
    .where(eq(boardClimbs.userId, CLIMBER));

const savedTicks = () =>
  db
    .select({ climbUuid: boardseshTicks.climbUuid, status: boardseshTicks.status })
    .from(boardseshTicks)
    .where(eq(boardseshTicks.userId, CLIMBER))
    .orderBy(asc(boardseshTicks.climbedAt));

beforeAll(async () => {
  imports = await serveLogbookImports();
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS boardsesh_ticks_aurora_id_unique ON boardsesh_ticks (aurora_id)`,
  );
  await db
    .insert(users)
    .values({ id: CLIMBER, email: `${CLIMBER}@test.com`, name: 'Same Climb Twice' })
    .onConflictDoNothing();
});

beforeEach(async () => {
  await db.delete(boardseshTicks).where(eq(boardseshTicks.userId, CLIMBER));
  await db.delete(boardClimbs).where(eq(boardClimbs.userId, CLIMBER));
});

afterAll(() => imports.close());

describe('a climb that is in the file twice', () => {
  it.each([
    ['two drafts', [climb, { ...climb, holds: laterHolds }], { isDraft: true, frames: SECOND_FRAMES }],
    [
      'two published climbs',
      [published, { ...published, holds: laterHolds }],
      { isDraft: false, frames: SECOND_FRAMES },
    ],
    [
      'a draft, then the published climb',
      [climb, { ...published, holds: laterHolds }],
      { isDraft: false, frames: SECOND_FRAMES },
    ],
    [
      'the published climb, then a draft',
      [published, { ...climb, holds: laterHolds }],
      { isDraft: false, frames: FIRST_FRAMES },
    ],
  ])('saves one climb for %s', async (_order, climbs, expected) => {
    expect(await importFile({ climbs })).toMatchObject({
      type: 'complete',
      results: { climbs: { imported: 1, skipped: 1, failed: 0 } },
    });
    expect(await savedClimbs()).toEqual([expect.objectContaining(expected)]);
  });

  it('keeps every other climb, and every log on the one listed twice', async () => {
    const other = { ...climb, name: 'Once In The File' };
    const answer = await importFile({
      climbs: [climb, other, climb],
      ascents: [ascent, { ...ascent, ...nextDay }],
      attempts: [{ ...ascent, angle: 45 }],
    });

    expect(answer).toMatchObject({
      type: 'complete',
      results: {
        climbs: { imported: 2, skipped: 1, failed: 0 },
        ascents: { imported: 2, skipped: 0, failed: 0 },
        attempts: { imported: 1, skipped: 0, failed: 0 },
      },
    });
    expect(await savedClimbs()).toHaveLength(2);
    const ticks = await savedTicks();
    expect(ticks.map((tick) => tick.status).sort()).toEqual(['attempt', 'flash', 'send']);
    expect(new Set(ticks.map((tick) => tick.climbUuid)).size).toBe(1);
  });

  it('keeps the draft when the catalog already has the published climb', async () => {
    const catalogUuid = 'same-climb-twice-catalog';
    await db.insert(boardClimbs).values({
      uuid: catalogUuid,
      boardType: 'kilter',
      layoutId: 1,
      name: climb.name,
      frames: SECOND_FRAMES,
      isDraft: false,
      isListed: true,
    });
    try {
      expect(await importFile({ climbs: [climb, { ...published, holds: laterHolds }] })).toMatchObject({
        type: 'complete',
        results: { climbs: { imported: 1, skipped: 1, failed: 0 } },
      });
      expect(await savedClimbs()).toEqual([expect.objectContaining({ isDraft: true, frames: FIRST_FRAMES })]);
    } finally {
      await db.delete(boardClimbs).where(eq(boardClimbs.uuid, catalogUuid));
    }
  });

  it('saves the published climb over the draft an earlier import saved', async () => {
    await importFile({ climbs: [climb] });
    expect(await importFile({ climbs: [climb, { ...published, holds: laterHolds }] })).toMatchObject({
      type: 'complete',
      results: { climbs: { imported: 1, skipped: 1, failed: 0 } },
    });
    expect(await savedClimbs()).toEqual([expect.objectContaining({ isDraft: false, frames: SECOND_FRAMES })]);
  });

  it('leaves a saved draft alone when the file only has the published climb', async () => {
    await importFile({ climbs: [climb] });
    expect(await importFile({ climbs: [{ ...published, holds: laterHolds }] })).toMatchObject({
      type: 'complete',
      results: { climbs: { imported: 0, skipped: 1, failed: 0 } },
    });
    expect(await savedClimbs()).toEqual([expect.objectContaining({ isDraft: true, frames: FIRST_FRAMES })]);
  });

  it('can be imported again', async () => {
    const file = { climbs: [published, published], ascents: [ascent] };
    await importFile(file);
    expect(await importFile(file)).toMatchObject({
      type: 'complete',
      results: { climbs: { imported: 0, skipped: 2 }, ascents: { imported: 0, skipped: 1 } },
    });
    expect(await savedClimbs()).toHaveLength(1);
    expect(await savedTicks()).toHaveLength(1);
  });
});

it('counts a circuit that is in the file twice as one', async () => {
  const other = { ...climb, name: 'Once In The File' };
  const circuit = { name: 'Warm up', color: 'ff0000', created_at: '2026-01-02 18:30:00', climbs: [climb.name] };
  expect(
    await importFile({ climbs: [climb, other], circuits: [circuit, { ...circuit, climbs: [climb.name, other.name] }] }),
  ).toMatchObject({ type: 'complete', results: { circuits: { imported: 1, skipped: 1, failed: 0 } } });

  const saved = await db
    .select({ playlist: playlists.name, climb: boardClimbs.name })
    .from(playlistOwnership)
    .innerJoin(playlists, eq(playlists.id, playlistOwnership.playlistId))
    .innerJoin(playlistClimbs, eq(playlistClimbs.playlistId, playlists.id))
    .innerJoin(boardClimbs, eq(boardClimbs.uuid, playlistClimbs.climbUuid))
    .where(eq(playlistOwnership.userId, CLIMBER))
    .orderBy(asc(playlistClimbs.position));
  expect(saved).toEqual([
    { playlist: 'Warm up', climb: climb.name },
    { playlist: 'Warm up', climb: other.name },
  ]);
});
