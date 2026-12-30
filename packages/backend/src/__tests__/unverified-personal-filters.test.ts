import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { SignJWT } from 'jose';
import { sql } from 'drizzle-orm';
import { boardClimbs, boardClimbStats, users } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { createYogaInstance } from '../graphql/yoga';

// A bearer that no longer verifies is read as anonymous, so public operations
// keep working. A search with a personal filter must not be: nobody is left to
// filter for, and the whole catalogue came back as the climber's "Unsent" list.

const VIEWER = 'unverified-filters-viewer';
const PLAYLIST_UUID = 'unverified-filters-playlist';
const LAYOUT_ID = 99791;
const SENT = 'unverified-filters-sent';
const UNSENT = 'unverified-filters-unsent';
const BOARD = { boardName: 'kilter', layoutId: LAYOUT_ID, sizeId: 1, setIds: '1', angle: 40 };

const SEARCH = 'query ($input: ClimbSearchInput!) { result: searchClimbs(input: $input) { climbs { uuid } } }';
const COUNT = 'query ($input: ClimbSearchInput!) { result: searchClimbs(input: $input) { totalCount } }';
const PLAYLIST =
  'query ($input: GetPlaylistClimbsInput!) { result: playlistClimbs(input: $input) { climbs { uuid } } }';
const SMART = 'query ($input: GetSmartPlaylistInput!) { result: smartPlaylist(input: $input) { climbs { uuid } } }';

const PLAYLIST_INPUT = { ...BOARD, playlistId: PLAYLIST_UUID };
const SMART_INPUT = {
  type: 'MOST_REPEATED',
  userId: VIEWER,
  activeBoardName: 'kilter',
  activeAngle: 40,
  activeLayoutId: LAYOUT_ID,
  activeSizeId: 1,
};
const SETTERS = 'query ($input: PlaylistSettersInput!) { result: playlistSetters(input: $input) { username } }';

type Bearer = 'valid' | 'expired' | 'none';

async function mobileToken(expiresInSeconds: number): Promise<string> {
  const nowSeconds = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(VIEWER)
    .setIssuer('boardsesh')
    .setAudience('boardsesh-mobile')
    .setIssuedAt(nowSeconds - 8 * 24 * 60 * 60)
    .setExpirationTime(nowSeconds + expiresInSeconds)
    .sign(new TextEncoder().encode(process.env.NEXTAUTH_SECRET));
}

async function request(bearer: Bearer, query: string, input: Record<string, unknown>) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (bearer !== 'none') {
    headers.Authorization = `Bearer ${await mobileToken(bearer === 'valid' ? 3600 : -3600)}`;
  }
  const response = await createYogaInstance().fetch('http://localhost/graphql', {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables: { input } }),
  });
  const body = (await response.json()) as {
    data?: { result: { climbs?: { uuid: string }[] } } | null;
    errors?: { message: string; extensions?: { code?: string } }[];
  };
  return {
    status: response.status,
    uuids: body.data?.result.climbs?.map((climb) => climb.uuid).sort(),
    codes: body.errors?.map((error) => error.extensions?.code),
  };
}

const REFUSED = { status: 401, uuids: undefined, codes: ['UNAUTHENTICATED'] };

describe('personal climb filters sent with a bearer that no longer verifies', () => {
  beforeAll(async () => {
    await db.insert(users).values({ id: VIEWER, email: `${VIEWER}@test.invalid` });
    await db.insert(boardClimbs).values(
      [SENT, UNSENT].map((uuid) => ({
        uuid,
        boardType: 'kilter',
        layoutId: LAYOUT_ID,
        isListed: true,
        isDraft: false,
        name: uuid,
        setterUsername: 'unverified-filters-setter',
        frames: 'p1r1',
        compatibleSizeIds: [1],
        requiredSetIds: [1],
      })),
    );
    await db.insert(boardClimbStats).values(
      [SENT, UNSENT].map((climbUuid) => ({
        boardType: 'kilter',
        climbUuid,
        angle: 40,
        displayDifficulty: 16,
        ascensionistCount: 3,
        qualityAverage: 3,
      })),
    );
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, attempt_count, climbed_at)
      VALUES ('unverified-filters-tick', ${VIEWER}, 'kilter', ${SENT}, 40, 'send'::tick_status, 1, '2026-06-01 10:00:00')
    `);
    await db.execute(sql`
      WITH playlist AS (
        INSERT INTO playlists (uuid, name, board_type, layout_id, is_public)
        VALUES (${PLAYLIST_UUID}, 'Unverified filters', 'kilter', ${LAYOUT_ID}, true)
        RETURNING id
      ), ownership AS (
        INSERT INTO playlist_ownership (playlist_id, user_id, role) SELECT id, ${VIEWER}, 'owner' FROM playlist
      )
      INSERT INTO playlist_climbs (playlist_id, climb_uuid, angle, position)
      SELECT playlist.id, climb.uuid, 40, climb.position
      FROM playlist, (VALUES (${SENT}, 0), (${UNSENT}, 1)) AS climb(uuid, position)
    `);
  });

  it('filters for the climber while the bearer verifies', async () => {
    const unsentOnly = { status: 200, uuids: [UNSENT] };
    expect(await request('valid', SEARCH, { ...BOARD, hideCompleted: true })).toMatchObject(unsentOnly);
    expect(await request('valid', PLAYLIST, { ...PLAYLIST_INPUT, view: { hideCompleted: true } })).toMatchObject(
      unsentOnly,
    );
  });

  it.each([
    { hideAttempted: true },
    { hideCompleted: true },
    { showOnlyAttempted: true },
    { showOnlyCompleted: true },
    { minUserRating: 3 },
    { onlyRatedByMe: true },
    { onlyFavorited: true },
    { onlyFollowedAuthors: true },
    { onlyDrafts: true },
    { hideCompleted: true, useMyGrades: true },
  ])('refuses a climb search with %o', async (filters) => {
    expect(await request('expired', SEARCH, { ...BOARD, ...filters })).toMatchObject(REFUSED);
  });

  it('refuses the count behind the filter sheet too', async () => {
    expect(await request('expired', COUNT, { ...BOARD, hideCompleted: true })).toMatchObject({
      status: 401,
      codes: ['UNAUTHENTICATED'],
    });
  });

  it('refuses a personal filter on a playlist and on a smart list', async () => {
    const view = { hideCompleted: true };
    expect(await request('expired', PLAYLIST, { ...PLAYLIST_INPUT, view })).toMatchObject(REFUSED);
    expect(await request('expired', SMART, { ...SMART_INPUT, view })).toMatchObject(REFUSED);
  });

  it.each([
    ['no personal filter', {}],
    ['personal filters switched off', { hideCompleted: false, minUserRating: 0 }],
    ["the crowd's grade as the documented fallback", { useMyGrades: true, minGrade: 10, maxGrade: 20 }],
  ])('still answers a search anonymously with %s', async (_label, filters) => {
    expect(await request('expired', SEARCH, { ...BOARD, ...filters })).toMatchObject({
      status: 200,
      uuids: [SENT, UNSENT],
    });
  });

  it('still answers playlists without a personal filter anonymously', async () => {
    const everyClimb = { status: 200, uuids: [SENT, UNSENT] };
    expect(await request('expired', PLAYLIST, PLAYLIST_INPUT)).toMatchObject(everyClimb);
    expect(await request('expired', PLAYLIST, { ...PLAYLIST_INPUT, view: { sortBy: 'name' } })).toMatchObject(
      everyClimb,
    );
    // The viewer has no repeats, so an answered smart list is an empty one.
    expect(await request('expired', SMART, { ...SMART_INPUT, view: { sortBy: 'name' } })).toMatchObject({
      status: 200,
      codes: undefined,
    });
  });

  // Only their owner may read these, so anyone else is answered an empty list.
  // An owner whose bearer expired is not anyone else: "empty" would be untrue.
  const OWNER_ONLY_LISTS = ['CLIMB_LATER', 'LIKED_CLIMBS', 'CREATED_CLIMBS', 'RECOMMENDED_AT_LEVEL'];

  it.each(OWNER_ONLY_LISTS)('refuses %s, a list only its owner may read', async (type) => {
    expect(await request('expired', SMART, { type, userId: VIEWER })).toMatchObject(REFUSED);
    expect(await request('valid', SMART, { type, userId: VIEWER })).toMatchObject({ status: 200, codes: undefined });
    expect(await request('none', SMART, { type, userId: VIEWER })).toMatchObject({ status: 200, uuids: [] });
  });

  it('refuses the setter picker of an owner-only list, and only of that', async () => {
    const setters = (smartType: string) => ({ smartType, userId: VIEWER });
    expect(await request('expired', SETTERS, setters('CLIMB_LATER'))).toMatchObject(REFUSED);
    expect(await request('expired', SETTERS, setters('LIKED_CLIMBS'))).toMatchObject(REFUSED);
    expect(await request('none', SETTERS, setters('CLIMB_LATER'))).toMatchObject({ status: 200, codes: undefined });
    expect(await request('expired', SETTERS, setters('PROJECTS'))).toMatchObject({ status: 200, codes: undefined });
  });

  it('still answers a public logbook list anonymously', async () => {
    const input = { type: 'PROJECTS', userId: VIEWER };
    expect(await request('expired', SMART, input)).toMatchObject({ status: 200, codes: undefined });
  });

  it('leaves a caller who sent no credential on the anonymous list', async () => {
    const everyClimb = { status: 200, uuids: [SENT, UNSENT] };
    expect(await request('none', SEARCH, { ...BOARD, hideCompleted: true })).toMatchObject(everyClimb);
    expect(await request('none', PLAYLIST, { ...PLAYLIST_INPUT, view: { hideCompleted: true } })).toMatchObject(
      everyClimb,
    );
  });

  it("does not count a spray wall's shared drafts as personal", async () => {
    const input = { ...BOARD, boardName: 'spray', onlyDrafts: true, draftScope: 'WALL' };
    expect(await request('expired', SEARCH, input)).toMatchObject({ status: 200, uuids: [] });
  });
});
