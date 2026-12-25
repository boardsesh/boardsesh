import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import {
  boardClimbHolds,
  boardClimbs,
  boardClimbStats,
  boardseshTicks,
  playlistClimbs,
  playlistOwnership,
  playlists,
  users,
} from '@boardsesh/db/schema';
import { getBoardHolePlacements } from '@boardsesh/board-constants/product-sizes';
import { serveLogbookImports } from './helpers/logbook-import-server';
import { db } from '../db/client';
import { climbMutations } from '../graphql/resolvers/climbs/mutations';

vi.mock('../handlers/auth-admission', () => ({
  validateHttpAuthToken: async (token: string) => ({ available: true, auth: { userId: token } }),
}));
vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../lib/web-revalidate', () => ({ notifyClimbRevalidated: vi.fn(async () => undefined) }));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn(async () => undefined) }));

/**
 * #9236: a climb the climber published in Boardsesh stays as it is there when
 * they import the same Aurora file again. A draft keeps following the file.
 */

const CLIMBER = 'published-climb-climber';
const [firstPlacement, secondPlacement, thirdPlacement] = getBoardHolePlacements('kilter')['1-1'];
const startOn = ([, , x, y]: typeof firstPlacement) => [{ x, y, role: 'start' }];
const framesOn = ([placementId]: typeof firstPlacement) => `p${placementId}r42`;

const draft = {
  name: 'Published Later',
  layout: 'Kilter Board Original',
  created_at: '2026-01-02 18:30:00',
  is_draft: true,
  holds: startOn(firstPlacement),
  description: 'From the file',
};
const published = { ...draft, is_draft: false };
const otherDraft = { ...draft, name: 'Still A Draft' };
const ascent = {
  climb: draft.name,
  angle: 40,
  count: 1,
  climbed_at: '2026-01-03 18:30:00',
  created_at: '2026-01-03 18:31:00',
};

const laterAscent = { ...ascent, climbed_at: '2026-01-05 18:30:00' };

const setter = { connectionId: 'conn-1', isAuthenticated: true, userId: CLIMBER } as unknown as ConnectionContext;

let imports: Awaited<ReturnType<typeof serveLogbookImports>>;

/** The last line of the import's stream, which says how it ended. */
async function importFile(file: Record<string, unknown>): Promise<unknown> {
  const body = { boardType: 'kilter', data: { user: { username: 'climber' }, ...file } };
  const response = await imports.post('/aurora', body, CLIMBER);
  return JSON.parse((await response.text()).trim().split('\n').at(-1) ?? '');
}

const savedClimbs = () =>
  db.select().from(boardClimbs).where(eq(boardClimbs.userId, CLIMBER)).orderBy(asc(boardClimbs.name));

const savedClimb = async (name: string) => (await savedClimbs()).find((climb) => climb.name === name);

const savedHolds = (climbUuid: string) =>
  db.select().from(boardClimbHolds).where(eq(boardClimbHolds.climbUuid, climbUuid));

const savedTicks = () =>
  db
    .select({ climbUuid: boardseshTicks.climbUuid, angle: boardseshTicks.angle })
    .from(boardseshTicks)
    .where(eq(boardseshTicks.userId, CLIMBER))
    .orderBy(asc(boardseshTicks.climbedAt));

async function importedDraftUuid(): Promise<string> {
  await importFile({ climbs: [draft] });
  const [climb] = await savedClimbs();
  expect(climb).toMatchObject({ isDraft: true, isListed: false, publishedAt: null });
  return climb.uuid;
}

const updateClimb = (uuid: string, edit: Record<string, unknown>) =>
  climbMutations.updateClimb(null, { input: { uuid, boardType: 'kilter', ...edit } }, setter);

/** Sends that climbers logged in Boardsesh. */
const addSends = (climbUuid: string) =>
  db.insert(boardClimbStats).values({ boardType: 'kilter', climbUuid, angle: 45, ascensionistCount: 3 });

/** Import the draft, then publish it with other holds, text and an angle, as the Create screen does. */
async function publishImportedDraft(edit: Record<string, unknown> = {}): Promise<string> {
  const uuid = await importedDraftUuid();
  await updateClimb(uuid, {
    isDraft: false,
    frames: framesOn(secondPlacement),
    description: 'Better in Boardsesh',
    angle: 40,
    ...edit,
  });
  return uuid;
}

async function clearClimber() {
  const uuids = (await savedClimbs()).map((climb) => climb.uuid);
  await db.delete(boardseshTicks).where(eq(boardseshTicks.userId, CLIMBER));
  if (uuids.length > 0) {
    await db.delete(boardClimbHolds).where(inArray(boardClimbHolds.climbUuid, uuids));
    await db.delete(boardClimbStats).where(inArray(boardClimbStats.climbUuid, uuids));
  }
  await db.delete(boardClimbs).where(eq(boardClimbs.userId, CLIMBER));
}

beforeAll(async () => {
  imports = await serveLogbookImports();
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS boardsesh_ticks_aurora_id_unique ON boardsesh_ticks (aurora_id)`,
  );
  await db
    .insert(users)
    .values({ id: CLIMBER, email: `${CLIMBER}@test.com`, name: 'Published Climb' })
    .onConflictDoNothing();
});

beforeEach(clearClimber);

afterAll(async () => {
  await clearClimber();
  await imports.close();
});

describe('importing again after the climb was published in Boardsesh', () => {
  it.each([
    ['as a draft', [draft]],
    ['as published', [published]],
    ['as a draft and as published', [draft, published]],
  ])('changes nothing about it when the file has it %s', async (_how, climbs) => {
    const uuid = await publishImportedDraft();
    const before = await savedClimb(draft.name);
    const holdsBefore = await savedHolds(uuid);
    expect(before).toMatchObject({
      isDraft: false,
      isListed: true,
      frames: framesOn(secondPlacement),
      description: 'Better in Boardsesh',
      angle: 40,
    });
    expect(holdsBefore).toEqual([expect.objectContaining({ holdId: secondPlacement[0] })]);

    // Twice: a repeated import must not change it either.
    for (const _again of [1, 2]) {
      expect(await importFile({ climbs })).toMatchObject({
        type: 'complete',
        results: { climbs: { imported: 0, skipped: climbs.length, failed: 0 } },
      });
      expect(await savedClimbs()).toEqual([before]);
      expect(await savedHolds(uuid)).toEqual(holdsBefore);
    }
  });

  it('still brings in the rest of the file', async () => {
    await importFile({ climbs: [otherDraft] });
    const uuid = await publishImportedDraft();
    const answer = await importFile({
      climbs: [draft, { ...otherDraft, holds: startOn(thirdPlacement) }, { ...draft, name: 'New In The File' }],
      ascents: [ascent, { ...ascent, climb: 'New In The File', climbed_at: '2026-01-04 18:30:00' }],
    });

    expect(answer).toMatchObject({
      type: 'complete',
      results: { climbs: { imported: 2, skipped: 1, failed: 0 }, ascents: { imported: 2, skipped: 0, failed: 0 } },
    });
    const newInTheFile = await savedClimb('New In The File');
    expect(await savedClimb(otherDraft.name)).toMatchObject({ isDraft: true, frames: framesOn(thirdPlacement) });
    expect(newInTheFile).toMatchObject({ isDraft: true, frames: framesOn(firstPlacement) });
    expect(await savedClimb(draft.name)).toMatchObject({ uuid, isDraft: false, isListed: true });
    expect((await savedTicks()).map((tick) => tick.climbUuid)).toEqual([uuid, newInTheFile?.uuid]);
  });

  it('finds logs and circuits by the name in the file when it was renamed in Boardsesh', async () => {
    const uuid = await publishImportedDraft({ name: 'Renamed In Boardsesh' });
    await importFile({ climbs: [draft] });
    // The app sends the climbs, the logs and the circuits of one file as separate requests.
    expect(await importFile({ ascents: [ascent] })).toMatchObject({
      results: { ascents: { imported: 1, failed: 0 }, unresolvedClimbs: [] },
    });
    const circuit = { name: 'Projects', color: 'ff0000', created_at: '2026-01-02 18:30:00', climbs: [draft.name] };
    expect(await importFile({ circuits: [circuit] })).toMatchObject({
      results: { circuits: { imported: 1 }, unresolvedCircuitClimbs: [] },
    });

    expect(await savedClimbs()).toEqual([expect.objectContaining({ uuid, name: 'Renamed In Boardsesh' })]);
    expect(await savedTicks()).toEqual([{ climbUuid: uuid, angle: 40 }]);
    const inCircuit = await db
      .select({ climbUuid: playlistClimbs.climbUuid })
      .from(playlistOwnership)
      .innerJoin(playlists, eq(playlists.id, playlistOwnership.playlistId))
      .innerJoin(playlistClimbs, eq(playlistClimbs.playlistId, playlists.id))
      .where(eq(playlistOwnership.userId, CLIMBER));
    expect(inCircuit).toEqual([{ climbUuid: uuid }]);
  });

  // Aurora writes some emoji as question marks.
  it.each([
    ['Somebody Else', 'Somebody Else'],
    ['Somebody Else?', 'Somebody Else👭'],
  ])('does not give it a log on %s when it was renamed to %s', async (nameInFile, nameInBoardsesh) => {
    await publishImportedDraft({ name: nameInBoardsesh });
    expect(await importFile({ climbs: [draft], ascents: [{ ...ascent, climb: nameInFile }] })).toMatchObject({
      results: { ascents: { imported: 0, failed: 1 }, unresolvedClimbs: [nameInFile] },
    });
    expect(await savedTicks()).toEqual([]);
  });

  // To the import, a climb renamed in the Aurora app is a new climb.
  it('keeps the log on it when it got the same new name in Boardsesh and in the Aurora app', async () => {
    const uuid = await publishImportedDraft({ name: 'New Name' });
    await importFile({ climbs: [draft], ascents: [ascent] });
    const renamedLogs = [ascent, laterAscent].map((logged) => ({ ...logged, climb: 'New Name' }));

    // The file still has the log, but no longer the climb.
    expect(await importFile({ ascents: [renamedLogs[0]] })).toMatchObject({
      results: { ascents: { imported: 0, skipped: 1, failed: 0 }, unresolvedClimbs: [], unresolvedAscentClimbs: [] },
    });
    expect(await importFile({ climbs: [{ ...draft, name: 'New Name' }], ascents: renamedLogs })).toMatchObject({
      results: { ascents: { imported: 1, skipped: 1, failed: 0 }, unresolvedClimbs: [] },
    });
    const newClimb = (await savedClimbs()).find((climb) => climb.uuid !== uuid);
    expect((await savedTicks()).map((tick) => tick.climbUuid)).toEqual([uuid, newClimb?.uuid]);
  });

  // A log in the file only has the climb's name, and two climbs of the climber can share one.
  describe('when another of their climbs has the same name', () => {
    const twin = { ...draft, created_at: '2026-01-02 19:30:00' };
    const publish = (uuid: string, name?: string) => updateClimb(uuid, { isDraft: false, angle: 40, name });

    /** Import a file with one log, publish a climb, and import the file again with a new log. */
    async function expectNewLogToFollow(
      climbs: Record<string, unknown>[],
      logged: typeof ascent,
      publishOne: (loggedUuid: string, otherUuid: string) => Promise<unknown>,
    ) {
      await importFile({ climbs, ascents: [logged] });
      const ticksBefore = await savedTicks();
      expect(ticksBefore).toHaveLength(1);
      const [{ climbUuid: loggedUuid }] = ticksBefore;
      const others = (await savedClimbs()).filter((climb) => climb.uuid !== loggedUuid);
      expect(others).toHaveLength(1);

      await publishOne(loggedUuid, others[0].uuid);

      const ascents = [logged, { ...laterAscent, climb: logged.climb }];
      expect(await importFile({ climbs, ascents })).toMatchObject({
        results: { ascents: { imported: 1, skipped: 1, failed: 0 } },
      });
      expect((await savedTicks()).map((tick) => tick.climbUuid)).toEqual([loggedUuid, loggedUuid]);
    }

    it('puts a new log with the earlier one when the other one is published', () =>
      expectNewLogToFollow([draft, twin], ascent, (_logged, other) => publish(other)));

    it('puts a new log with the earlier one when the other one is published under that name', () =>
      expectNewLogToFollow([draft, otherDraft], { ...ascent, climb: otherDraft.name }, (logged, other) => {
        // Of two climbs that rank the same, the lower id gets the log.
        expect(other < logged).toBe(true);
        return publish(other, otherDraft.name);
      }));

    it('puts a new log with the earlier one when the other one is published and other climbers send it', () =>
      expectNewLogToFollow([draft, twin], ascent, async (_logged, other) => {
        await publish(other);
        await addSends(other);
      }));

    it('puts a new log with the earlier one when the other one is still a draft and gets a send in Boardsesh', () =>
      expectNewLogToFollow([draft, twin], ascent, (_logged, other) => addSends(other)));
  });

  it.each([
    ['the setter hid it again', (uuid: string) => updateClimb(uuid, { isDraft: true })],
    [
      'an approved report hid it',
      (uuid: string) =>
        db.update(boardClimbs).set({ isHidden: true, hiddenAt: new Date() }).where(eq(boardClimbs.uuid, uuid)),
    ],
    [
      'it was taken off the lists',
      (uuid: string) => db.update(boardClimbs).set({ isListed: false }).where(eq(boardClimbs.uuid, uuid)),
    ],
  ])('leaves it hidden after %s', async (_how, hide) => {
    const uuid = await publishImportedDraft();
    await hide(uuid);
    const before = await savedClimbs();

    await importFile({ climbs: [draft, published] });
    await importFile({ climbs: [published] });

    expect(await savedClimbs()).toEqual(before);
  });

  it('keeps a climb that is published while the import runs', async () => {
    const uuid = await importedDraftUuid();
    let importing: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await tx
        .update(boardClimbs)
        .set({
          isDraft: false,
          isListed: true,
          publishedAt: new Date().toISOString(),
          frames: framesOn(secondPlacement),
        })
        .where(eq(boardClimbs.uuid, uuid));
      const [{ pid }] = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);

      importing = importFile({ climbs: [draft] });
      // Commit only once the import waits for this row.
      await vi.waitFor(async () => {
        const waiting = await db.execute(
          sql`SELECT 1 FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`,
        );
        expect(waiting).toHaveLength(1);
      }, 10_000);
    });

    expect(await importing).toMatchObject({ type: 'complete', results: { climbs: { imported: 0, skipped: 1 } } });
    expect(await savedClimbs()).toEqual([
      expect.objectContaining({ uuid, isDraft: false, isListed: true, frames: framesOn(secondPlacement) }),
    ]);
  });
});

describe('importing again when the climb was not published in Boardsesh', () => {
  it('writes the file over a draft that was edited in Boardsesh', async () => {
    const uuid = await importedDraftUuid();
    await updateClimb(uuid, { name: 'Edited Draft', description: 'Edited', frames: framesOn(secondPlacement) });

    expect(await importFile({ climbs: [{ ...draft, holds: startOn(thirdPlacement) }] })).toMatchObject({
      results: { climbs: { imported: 1, skipped: 0, failed: 0 } },
    });
    expect(await savedClimbs()).toEqual([
      expect.objectContaining({
        uuid,
        name: draft.name,
        description: draft.description,
        frames: framesOn(thirdPlacement),
        isDraft: true,
      }),
    ]);
  });

  // Migration 0074 gave every climb an import had saved as published its creation time as
  // `published_at`. Those were listed by mistake, and nobody published them in Boardsesh.
  it.each([null, draft.created_at])('unlists a copy an old import listed (published_at %s)', async (publishedAt) => {
    await importFile({ climbs: [published] });
    await db.update(boardClimbs).set({ isListed: true, publishedAt }).where(eq(boardClimbs.userId, CLIMBER));

    await importFile({ climbs: [published] });

    expect(await savedClimbs()).toEqual([expect.objectContaining({ isDraft: false, isListed: false })]);
  });

  // The file can still have the logs of a climb it no longer lists, so nothing unlists the copy.
  it.each([null, draft.created_at])(
    'puts a new log on a copy an old import listed (published_at %s)',
    async (publishedAt) => {
      await importFile({ climbs: [published], ascents: [ascent] });
      await db.update(boardClimbs).set({ isListed: true, publishedAt }).where(eq(boardClimbs.userId, CLIMBER));
      const [copy] = await savedClimbs();
      await addSends(copy.uuid);
      // They also set a climb of that name in Boardsesh. Its id is the lower one.
      await db.insert(boardClimbs).values({ ...copy, uuid: 'a-climb-set-in-boardsesh' });

      expect(await importFile({ ascents: [ascent, laterAscent] })).toMatchObject({
        results: { ascents: { imported: 1, skipped: 1, failed: 0 } },
      });
      expect((await savedTicks()).map((tick) => tick.climbUuid)).toEqual([copy.uuid, copy.uuid]);
    },
  );
});
