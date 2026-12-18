import { randomUUID } from 'node:crypto';
import * as schema from '@boardsesh/db/schema';
import { RECAP_MIN_SENDS } from '@boardsesh/profile-stats';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { insertClimb, insertTick, insertUsers } from '../../../__tests__/helpers/profile-summary-fixture';
import { db } from '../../../db/client';
import { gradeBars } from '../grades';
import { loadArtworkModel } from '../load';
import { getSessionShareScope } from '../session';

vi.mock('../../../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn(async () => {}) }));

const settings = { style: 'card', gradeFormat: 'v-grade', branded: true } as const;
const host = 'art-host';
const member = 'art-member';
const outsider = 'art-outsider';
const owner = 'art-owner';
const privateOwner = 'art-private';
const hostPhoto = 'https://example.test/host.png';
const privatePhoto = 'https://example.test/private.png';
const frames = 'p1140r12p1155r15';
const climbId = randomUUID();

beforeAll(async () => {
  await insertUsers(host, member, outsider, owner, privateOwner);
  await db.insert(schema.userProfiles).values([
    { userId: host, displayName: 'A real name', avatarUrl: hostPhoto },
    { userId: member, displayName: 'A hidden name', avatarUrl: privatePhoto, isPrivate: true },
    { userId: owner, displayName: 'Public Profile', avatarUrl: hostPhoto },
    { userId: privateOwner, isPrivate: true },
  ]);
  await insertClimb(climbId, { frames, setterUsername: 'Set By', compatibleSizeIds: [10], requiredSetIds: [1] });
  await db.insert(schema.boardClimbStats).values({
    boardType: 'kilter',
    climbUuid: climbId,
    angle: 40,
    ascensionistCount: 2,
    displayDifficulty: 16,
  });
});

async function createSession({ active = false, restricted = false, hostOnly = false } = {}) {
  const id = randomUUID();
  const [wall] = await db
    .insert(schema.userBoards)
    .values({
      uuid: randomUUID(),
      slug: `wall-${id}`,
      ownerId: outsider,
      name: 'Wall',
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      isPublic: true,
    })
    .returning({ id: schema.userBoards.id });
  const boardId = Number(wall.id);
  const startedAt = new Date('2025-11-22T10:00:00Z');
  await db.insert(schema.boardSessions).values({
    id,
    createdByUserId: host,
    boardId,
    boardPath: 'kilter/1/10/1,20/40',
    isPublic: !restricted,
    startedAt,
    status: active ? 'active' : 'ended',
    endedAt: active ? null : new Date('2025-11-22T12:00:00Z'),
  });
  await db.insert(schema.boardSessionParticipants).values({ sessionId: id, userId: member, joinedAt: startedAt });
  if (restricted) {
    await db.insert(schema.resourcePrivacy).values({
      kind: 'session',
      resourceId: id,
      ownerId: host,
      audience: 'invite_only',
    });
    await db.insert(schema.resourceGrants).values([
      { kind: 'session', resourceId: id, userId: member, status: 'approved' },
      { kind: 'session', resourceId: id, userId: outsider, status: 'approved' },
    ]);
  }
  const tick = { boardId, sessionId: id };
  const input = { ...settings, kind: 'session', id, crew: true } as const;
  await insertTick(randomUUID(), host, climbId, { ...tick, difficulty: null, climbedAt: '2025-11-22 10:05:00' });
  if (hostOnly) {
    return input;
  }
  await insertTick(randomUUID(), member, climbId, {
    ...tick,
    difficulty: 20,
    status: 'flash',
    climbedAt: '2025-11-22 11:00:00',
  });
  await insertTick(randomUUID(), member, climbId, {
    ...tick,
    difficulty: 26,
    status: 'attempt',
    climbedAt: '2025-11-22 11:15:00',
  });
  return input;
}

describe('completed sessions', () => {
  it('counts an Aurora-imported ascent once in an inferred session and its grade chart', async () => {
    const id = randomUUID();
    await db.insert(schema.boardSessions).values({
      id,
      createdByUserId: host,
      origin: 'inferred',
      boardPath: null,
      status: 'ended',
    });
    for (const auroraId of ['art-aurora-a', 'art-aurora-b']) {
      await insertTick(randomUUID(), host, climbId, {
        sessionId: id,
        origin: 'aurora_pull',
        auroraId,
        climbedAt: '2025-08-05 17:00:00',
        status: 'flash',
      });
    }
    expect(await getSessionShareScope(id, host)).toBe('personal');
    expect(await loadArtworkModel({ ...settings, kind: 'session', id, crew: false }, host)).toMatchObject({
      sends: 1,
      flashes: 1,
      bars: [{ grade: 'V5', difficulty: 20, count: 1 }],
    });
  });

  it('offers only personal results for a sole contributor and crew results for a non-logging participant', async () => {
    const input = await createSession({ restricted: true, hostOnly: true });
    expect(await getSessionShareScope(input.id, host)).toBe('personal');
    expect(await loadArtworkModel(input, host)).toBeNull();
    expect(await loadArtworkModel({ ...input, crew: false }, host)).toMatchObject({ sends: 1, crew: null });
    expect(await getSessionShareScope(input.id, member)).toBe('crew');
    expect(await loadArtworkModel(input, member)).toMatchObject({ sends: 1, crew: { count: 1 } });
    expect(await loadArtworkModel({ ...input, crew: false }, member)).toBeNull();
  });

  it('counts private crew results but independently masks avatars and excludes only-me ticks', async () => {
    const input = await createSession({ restricted: true });
    const kept = randomUUID();
    await insertTick(kept, member, climbId, { sessionId: input.id, difficulty: 30, climbedAt: '2025-11-22 11:30:00' });
    await db.insert(schema.contentPrivacy).values({
      entityType: 'tick',
      entityId: kept,
      ownerId: member,
      audience: 'only_me',
    });
    const model = await loadArtworkModel(input, host);
    expect(model).toEqual({
      kind: 'session',
      sends: 2,
      flashes: 1,
      hardest: 'V5',
      durationMinutes: 70,
      bars: [
        { grade: 'V3', count: 1, difficulty: 16 },
        { grade: 'V5', count: 1, difficulty: 20 },
      ],
      crew: { count: 2, avatarUrls: [hostPhoto, null] },
    });
    const personal = await loadArtworkModel({ ...input, crew: false }, member);
    expect(personal).toMatchObject({ kind: 'session', crew: null, sends: 2, flashes: 1, durationMinutes: 30 });
  });

  it('keeps a public account anonymous on a foreign wall without dropping their sends', async () => {
    const input = await createSession();
    const climber = 'art-anonymous';
    await insertUsers(climber);
    await db.insert(schema.userProfiles).values({
      userId: climber,
      anonymousOnForeignBoards: true,
      avatarUrl: 'https://example.test/anonymous.png',
    });
    await db.insert(schema.boardSessionParticipants).values({
      sessionId: input.id,
      userId: climber,
      joinedAt: new Date('2025-11-22T10:00:00Z'),
    });
    await insertTick(randomUUID(), climber, climbId, {
      sessionId: input.id,
      climbedAt: '2025-11-22 10:25:00',
      difficulty: 16,
    });
    expect(await loadArtworkModel(input, host)).toMatchObject({
      sends: 3,
      crew: { count: 3, avatarUrls: [null, hostPhoto, null] },
      bars: [
        { grade: 'V3', count: 2 },
        { grade: 'V5', count: 1 },
      ],
    });
  });

  it('checks both spray walls when an original tick points to a public canonical climb', async () => {
    const input = await createSession({ hostOnly: true });
    async function addWall(layoutId: number, isPublic: boolean) {
      const uuid = randomUUID();
      const [wall] = await db
        .insert(schema.userBoards)
        .values({
          uuid,
          slug: uuid,
          ownerId: member,
          boardType: 'spray',
          name: 'Hidden wall',
          layoutId,
          sizeId: layoutId,
          setIds: '1',
          isPublic,
        })
        .returning({ id: schema.userBoards.id });
      await db.insert(schema.sprayWalls).values({ boardUuid: uuid, layoutId });
      const climbUuid = randomUUID();
      await insertClimb(climbUuid, { boardType: 'spray', layoutId });
      return { boardId: Number(wall.id), uuid, climbUuid };
    }
    const original = await addWall(83001, false);
    const canonical = await addWall(83002, true);
    const missing = randomUUID();
    await db.insert(schema.boardClimbAliases).values(
      [original.climbUuid, missing].map((aliasUuid) => ({
        boardType: 'spray',
        aliasUuid,
        canonicalUuid: canonical.climbUuid,
        source: 'test',
      })),
    );
    const sessionId = input.id;
    await db.insert(schema.sessionBoards).values({ sessionId, boardId: original.boardId });
    const tick = {
      sessionId,
      boardId: original.boardId,
      boardType: 'spray',
      climbedAt: '2025-11-22 10:20:00',
      difficulty: 20,
    };
    await insertTick(randomUUID(), member, original.climbUuid, tick);
    expect(await getSessionShareScope(sessionId, host)).toBe('personal');
    expect(await loadArtworkModel(input, host)).toBeNull();
    // The wall's owner still has access, so its numbers count for them.
    expect(await loadArtworkModel(input, member)).toMatchObject({ sends: 2, hardest: 'V5' });
    await insertTick(randomUUID(), member, missing, { ...tick, difficulty: 30 });
    await db.update(schema.userBoards).set({ isPublic: true }).where(eq(schema.userBoards.uuid, original.uuid));
    expect(await getSessionShareScope(sessionId, host)).toBe('both');
    expect(await loadArtworkModel(input, host)).toMatchObject({ sends: 2, hardest: 'V5' });
    await db
      .update(schema.sprayWalls)
      .set({ hiddenAt: new Date() })
      .where(eq(schema.sprayWalls.boardUuid, original.uuid));
    expect(await getSessionShareScope(sessionId, host)).toBe('personal');
    expect(await loadArtworkModel(input, host)).toBeNull();
  });

  it('revokes both exports immediately and rejects an invitee who never joined', async () => {
    const input = await createSession({ restricted: true });
    expect(await getSessionShareScope(input.id, outsider)).toBeNull();
    expect(await getSessionShareScope(input.id, member)).toBe('both');
    expect(await loadArtworkModel(input, outsider)).toBeNull();
    expect(await loadArtworkModel(input, member)).toMatchObject({ sends: 2 });
    await db
      .update(schema.resourceGrants)
      .set({ status: 'revoked' })
      .where(and(eq(schema.resourceGrants.userId, member), eq(schema.resourceGrants.resourceId, input.id)));
    expect(await loadArtworkModel(input, member)).toBeNull();
    expect(await loadArtworkModel({ ...input, crew: false }, member)).toBeNull();
    expect(await getSessionShareScope(input.id, member)).toBeNull();
  });

  it('rejects live sessions, anonymous callers and non-members even with public links', async () => {
    const active = await createSession({ active: true });
    const ended = await createSession();
    expect(await getSessionShareScope(active.id, host)).toBeNull();
    expect(await getSessionShareScope(ended.id, null)).toBeNull();
    expect(await loadArtworkModel(active, host)).toBeNull();
    expect(await loadArtworkModel({ ...active, crew: false }, member)).toBeNull();
    expect(await loadArtworkModel(ended, null)).toBeNull();
    expect(await loadArtworkModel(ended, outsider)).toBeNull();
    expect(await loadArtworkModel(ended, member)).toMatchObject({ crew: { count: 2 } });
  });
});

describe('public artwork', () => {
  it('draws the requested board and grade at the selected angle', async () => {
    const input = {
      ...settings,
      kind: 'climb',
      id: climbId,
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      angle: 40,
      mirrored: false,
    } as const;
    expect(await loadArtworkModel({ ...input, gradeFormat: 'both' }, null)).toMatchObject({
      kind: 'climb',
      grade: 'V3 / 6A',
      angle: 40,
      setter: 'Set By',
      art: { frames, setIds: '1,20', boardName: 'kilter', mirrored: false },
    });
    expect(await loadArtworkModel({ ...input, setIds: '20' }, null)).toBeNull();
    expect(await loadArtworkModel({ ...input, boardType: 'spray' }, null)).toBeNull();
    for (const visibility of [{ isDraft: true }, { isListed: false }, { isHidden: true }]) {
      const id = randomUUID();
      await insertClimb(id, { userId: owner, frames, ...visibility });
      expect(await loadArtworkModel({ ...input, id }, owner)).toBeNull();
    }
  });

  it('uses the public playlist count and artwork, and rechecks publication on every export', async () => {
    const id = randomUUID();
    const [playlist] = await db
      .insert(schema.playlists)
      .values({
        uuid: id,
        boardType: 'kilter',
        layoutId: 1,
        name: 'Fridays',
        isPublic: true,
      })
      .returning({ id: schema.playlists.id });
    const playlistId = playlist.id;
    await db.insert(schema.playlistOwnership).values({ playlistId, userId: owner, role: 'owner' });
    await db.insert(schema.playlistClimbs).values({ playlistId, climbUuid: climbId, angle: 40, position: 0 });
    const input = { ...settings, kind: 'playlist', id } as const;
    expect(await loadArtworkModel(input, owner)).toMatchObject({
      kind: 'playlist',
      name: 'Fridays',
      climbCount: 1,
      art: { frames, boardName: 'kilter', sizeId: 10 },
    });
    await db.update(schema.playlists).set({ isPublic: false }).where(eq(schema.playlists.id, playlistId));
    expect(await loadArtworkModel(input, owner)).toBeNull();
  });

  it('uses distinct public sends for profiles, including when the owner shares', async () => {
    const input = { ...settings, kind: 'profile', id: owner } as const;
    await insertTick(randomUUID(), owner, climbId, { status: 'flash', difficulty: 16 });
    await insertTick(randomUUID(), owner, climbId, { difficulty: 16, climbedAt: '2025-10-01 13:00:00' });
    expect(await loadArtworkModel(input, owner)).toMatchObject({
      kind: 'profile',
      name: 'Public Profile',
      avatarUrl: hostPhoto,
      sends: 1,
      flashes: 1,
      hardest: 'V3',
      bars: [{ grade: 'V3', count: 1, difficulty: 16 }],
    });
    expect(await loadArtworkModel({ ...input, id: privateOwner }, privateOwner)).toBeNull();
  });

  it('uses board-specific grade labels even at equal difficulty', () => {
    const rows = [
      { boardType: 'kilter', difficulty: 16, sends: 1 },
      { boardType: 'moonboard', difficulty: 16, sends: 2 },
    ];
    expect(gradeBars(rows, 'v-grade').map((bar) => bar.grade)).toEqual(['V2', 'V3']);
    expect(gradeBars(rows, 'font')).toEqual([{ grade: '6A', difficulty: 16, count: 3 }]);
  });
});

it('reads only the signed-in climber’s private recap, with the selected period, timezone and board', async () => {
  for (let index = 0; index < RECAP_MIN_SENDS; index++) {
    const uuid = randomUUID();
    await insertClimb(uuid);
    await insertTick(randomUUID(), privateOwner, uuid, { climbedAt: '2025-01-31 22:00:00', difficulty: 16 });
  }
  const input = { ...settings, kind: 'month', period: '2025-02', timeZone: 'Australia/Sydney' } as const;
  expect(await loadArtworkModel(input, null)).toBeNull();
  expect(await loadArtworkModel(input, outsider)).toBeNull();
  expect(await loadArtworkModel({ ...input, timeZone: 'UTC' }, privateOwner)).toBeNull();
  expect(await loadArtworkModel({ ...input, boardType: 'tension' }, privateOwner)).toBeNull();
  expect(await loadArtworkModel(input, privateOwner)).toMatchObject({
    kind: 'month',
    recap: { sends: RECAP_MIN_SENDS, climbingDays: 1 },
    hardest: 'V3',
  });
  expect(
    await loadArtworkModel({ ...input, kind: 'year', period: '2025', gradeFormat: 'font' }, privateOwner),
  ).toMatchObject({ kind: 'year', recap: { sends: RECAP_MIN_SENDS, climbingDays: 1 }, hardest: '6A' });
});
