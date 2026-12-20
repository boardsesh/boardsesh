import { beforeAll, describe, expect, it } from 'vite-plus/test';
import * as dbSchema from '@boardsesh/db/schema';
import type { ProfileSummaryInput } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { tickQueries } from '../graphql/resolvers/ticks/queries';
import {
  ALL_TIME,
  insertClimb,
  insertTick,
  insertUsers,
  profileSummaryFor,
  viewerContext,
} from './helpers/profile-summary-fixture';

/**
 * `profileSummary` against real rows: one climber's logbook with a twin Aurora
 * import, a climb hidden again by its setter, someone else's draft, a climb the
 * community hid and a private spray wall, read by the climber, by another
 * climber and anonymously. The summary must count exactly what `userTicks`
 * shows each reader, because the Profile draws both side by side.
 */

const OWNER = 'profile-summary-owner';
const FRIEND = 'profile-summary-friend';
const SETTER = 'profile-summary-setter';
const SESSION_ID = 'profile-summary-session';
const SPRAY_LAYOUT_ID = 990_811;
const BOARD_UUID = 'profile-summary-kilter-board';

const HARD = 'ps-hard';
const MEDIUM = 'ps-medium';
const REDRAFTED = 'ps-redrafted';
const OTHERS_DRAFT = 'ps-others-draft';
const COMMUNITY_HIDDEN = 'ps-community-hidden';
const SPRAY = 'ps-spray';

const twinImport = { origin: 'aurora_pull' as const, auroraType: 'ascents' as const, auroraSyncedAt: null };

beforeAll(async () => {
  await insertUsers(OWNER, FRIEND, SETTER);
  const [ownerBoard] = await db
    .insert(dbSchema.userBoards)
    .values({
      uuid: BOARD_UUID,
      slug: BOARD_UUID,
      ownerId: OWNER,
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      name: 'Profile summary home board',
    })
    .returning({ id: dbSchema.userBoards.id });
  await db.insert(dbSchema.userBoards).values({
    uuid: 'profile-summary-spray-board',
    slug: 'profile-summary-spray-board',
    ownerId: OWNER,
    boardType: 'spray',
    layoutId: SPRAY_LAYOUT_ID,
    sizeId: SPRAY_LAYOUT_ID,
    setIds: '1',
    name: 'Profile summary garage',
    isPublic: false,
  });
  await db.insert(dbSchema.sprayWalls).values({ boardUuid: 'profile-summary-spray-board', layoutId: SPRAY_LAYOUT_ID });
  await db
    .insert(dbSchema.boardSessions)
    .values({ id: SESSION_ID, boardPath: 'kilter/1/10/1,20/40', createdByUserId: OWNER, isPublic: true });

  await insertClimb(HARD);
  await insertClimb(MEDIUM, { boardType: 'tension', layoutId: 9 });
  // Published once, then hidden again by its setter: the climber who logged it
  // keeps it, nobody else sees it through their logbook.
  await insertClimb(REDRAFTED, { userId: SETTER, isDraft: true, publishedAt: '2026-01-01 00:00:00' });
  await insertClimb(OTHERS_DRAFT, { userId: SETTER, isDraft: true });
  await insertClimb(COMMUNITY_HIDDEN, { isHidden: true });
  await insertClimb(SPRAY, { boardType: 'spray', layoutId: SPRAY_LAYOUT_ID, userId: OWNER });

  await insertTick('ps-t-hard', OWNER, HARD, {
    difficulty: 24,
    boardId: ownerBoard.id,
    sessionId: SESSION_ID,
    climbedAt: '2026-03-12 18:00:00',
  });
  await insertTick('ps-t-hard-try', OWNER, HARD, {
    status: 'attempt',
    difficulty: null,
    sessionId: SESSION_ID,
    climbedAt: '2026-03-12 17:30:00',
  });
  // Aurora stored this send twice: one tick, not two.
  await insertTick('ps-t-medium-a', OWNER, MEDIUM, {
    ...twinImport,
    boardType: 'tension',
    difficulty: 18,
    auroraId: 'ps-aur-a',
  });
  await insertTick('ps-t-medium-b', OWNER, MEDIUM, {
    ...twinImport,
    boardType: 'tension',
    difficulty: 18,
    auroraId: 'ps-aur-b',
  });
  await insertTick('ps-t-redrafted', OWNER, REDRAFTED, { difficulty: 22 });
  await insertTick('ps-t-others-draft', OWNER, OTHERS_DRAFT, { difficulty: 21 });
  await insertTick('ps-t-hidden', OWNER, COMMUNITY_HIDDEN, { difficulty: 26 });
  await insertTick('ps-t-spray', OWNER, SPRAY, { boardType: 'spray', angle: 30, difficulty: 16 });
});

/** Every row `userTicks` gives this reader, across the boards the climber logged on. */
async function userTicksCount(viewerId: string | null): Promise<number> {
  const perBoard = await Promise.all(
    ['kilter', 'tension', 'spray'].map((boardType) =>
      tickQueries.userTicks(undefined, { userId: OWNER, boardType }, viewerContext(viewerId)),
    ),
  );
  return perBoard.reduce((total, rows) => total + rows.length, 0);
}

describe('profileSummary visibility', () => {
  it('counts every own tick for the climber, an Aurora twin once', async () => {
    const summary = await profileSummaryFor(OWNER, ALL_TIME, OWNER);
    expect(summary.totals).toMatchObject({ ticks: 7, sends: 6, flashes: 0, hasImportedTicks: true });
    expect(summary.totals.ticks).toBe(await userTicksCount(OWNER));
    expect(summary.hero.key).toBe('hero.self.allTime');
    expect(summary.boards.map((board) => `${board.boardType}:${board.layoutId}`)).toEqual(
      expect.arrayContaining(['kilter:1', 'tension:9', `spray:${SPRAY_LAYOUT_ID}`]),
    );
  });

  it.each([
    ['another climber', FRIEND],
    ['an anonymous reader', null],
  ])('shows %s only what userTicks shows them', async (_label, viewerId) => {
    const summary = await profileSummaryFor(OWNER, ALL_TIME, viewerId);
    // Not the redrafted climb, not the setter's draft, not the private wall.
    expect(summary.totals).toMatchObject({ ticks: 4, sends: 3, hasImportedTicks: null });
    expect(summary.totals.ticks).toBe(await userTicksCount(viewerId));
    expect(summary.hero.key).toBe('hero.other.allTime');
    const climbUuids = summary.topSends.map((send) => send.climbUuid);
    expect(climbUuids).not.toContain(REDRAFTED);
    expect(climbUuids).not.toContain(OTHERS_DRAFT);
    expect(climbUuids).not.toContain(SPRAY);
    expect(JSON.stringify(summary)).not.toContain(String(SPRAY_LAYOUT_ID));
  });

  it('keeps a hidden-again climb in its climber’s summary, and a draft without its name', async () => {
    const { topSends } = await profileSummaryFor(OWNER, ALL_TIME, OWNER);
    expect(topSends.find((send) => send.climbUuid === REDRAFTED)).toMatchObject({ climbName: `Climb ${REDRAFTED}` });
    expect(topSends.find((send) => send.climbUuid === OTHERS_DRAFT)).toMatchObject({
      climbName: null,
      layoutId: null,
      frames: null,
      renderBoard: null,
    });
  });

  it('counts a climb the community hid but never puts it forward', async () => {
    for (const viewerId of [OWNER, FRIEND]) {
      const summary = await profileSummaryFor(OWNER, ALL_TIME, viewerId);
      expect(summary.gradePyramid[0]).toMatchObject({ difficulty: 26, boardType: 'kilter', sends: 1 });
      expect(summary.topSends.map((send) => send.climbUuid)).not.toContain(COMMUNITY_HIDDEN);
      expect(summary.recap?.topSend?.climbUuid).toBe(HARD);
    }
  });
});

describe('profileSummary top sends', () => {
  it('carries the frames and the board the send was logged on, hardest first', async () => {
    const { topSends } = await profileSummaryFor(OWNER, ALL_TIME, FRIEND);
    expect(topSends.map((send) => send.climbUuid)).toEqual([HARD, MEDIUM]);
    expect(topSends[0]).toMatchObject({
      boardType: 'kilter',
      layoutId: 1,
      climbName: `Climb ${HARD}`,
      angle: 40,
      difficulty: 24,
      status: 'send',
      date: '2026-03-12',
      frames: `p1r12p2r13-${HARD}`,
      renderBoard: { layoutId: 1, sizeId: 10, setIds: [1, 20] },
    });
    expect(topSends[1]).toMatchObject({ boardType: 'tension', layoutId: 9, frames: `p1r12p2r13-${MEDIUM}` });
  });
});

describe('profileSummary scope', () => {
  it('narrows every number to one board, keeping every board in the menu', async () => {
    const tension = await profileSummaryFor(OWNER, { period: 'allTime', boardType: 'tension' }, OWNER);
    expect(tension.totals).toMatchObject({ ticks: 1, sends: 1 });
    expect(tension.topSends.map((send) => send.climbUuid)).toEqual([MEDIUM]);
    // The setter's draft has no layout the climber may see: its own row.
    expect(tension.boards.map((board) => `${board.boardType}:${board.layoutId}`).sort()).toEqual(
      ['kilter:1', 'kilter:null', `spray:${SPRAY_LAYOUT_ID}`, 'tension:9'].sort(),
    );

    const kilterLayout = await profileSummaryFor(OWNER, { period: 'allTime', boardType: 'kilter', layoutId: 1 }, OWNER);
    expect(kilterLayout.scope).toMatchObject({ boardType: 'kilter', layoutId: 1 });
    // The hard send and its attempt, the redrafted and the hidden climbs. The
    // setter's draft has no layout the climber may see, so no layout filter keeps it.
    expect(kilterLayout.totals).toMatchObject({ ticks: 4, sends: 3 });
  });

  it('answers "anything imported" for the whole account, whatever the scope', async () => {
    // The only imported ticks are the Tension Aurora twins in March 2026. A Kilter-only scope, a
    // month with no ticks at all (which falls back to all time) and a year with sends all ask
    // the same account-wide question: the import hint must not appear for an empty month.
    const scopes: Array<[string, ProfileSummaryInput]> = [
      ['a board with only native ticks', { period: 'allTime', boardType: 'kilter' }],
      ['a month with only native ticks', { period: 'month', month: '2026-03', boardType: 'kilter' }],
      ['an empty month', { period: 'month', month: '2025-01' }],
    ];
    for (const [label, input] of scopes) {
      const summary = await profileSummaryFor(OWNER, input, OWNER);
      expect({ label, imported: summary.totals.hasImportedTicks }).toEqual({ label, imported: true });
    }
    // Still the owner's alone.
    const visited = await profileSummaryFor(OWNER, { period: 'allTime', boardType: 'kilter' }, FRIEND);
    expect(visited.totals.hasImportedTicks).toBeNull();
    expect(visited.recap?.totals.hasImportedTicks ?? null).toBeNull();
  });

  it('says nothing was imported for a climber who only ever logged here', async () => {
    const summary = await profileSummaryFor(SETTER, ALL_TIME, SETTER);
    expect(summary.totals.hasImportedTicks).toBe(false);
  });

  it('rejects a malformed month instead of guessing one', async () => {
    await expect(profileSummaryFor(OWNER, { period: 'month', month: '2026-13' }, OWNER)).rejects.toThrow();
    await expect(profileSummaryFor(OWNER, { period: 'month', timeZone: 'x'.repeat(65) }, OWNER)).rejects.toThrow();
  });
});

describe('profileSummary recap sessions', () => {
  it('gives the session id back to the climber alone', async () => {
    const own = await profileSummaryFor(OWNER, ALL_TIME, OWNER);
    expect(own.recap?.sessions.map((session) => session.key)).toContain(`session:${SESSION_ID}`);

    const other = await profileSummaryFor(OWNER, ALL_TIME, FRIEND);
    const keys = other.recap?.sessions.map((session) => session.key) ?? [];
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
    expect(JSON.stringify(other)).not.toContain(SESSION_ID);
  });
});
