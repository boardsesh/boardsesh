import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { eq, inArray } from 'drizzle-orm';
import sharp from 'sharp';
import { getGradeLabel } from '@boardsesh/db/queries';
import { deriveWorkoutStages, type SessionWorkoutPlan } from '@boardsesh/workout-summary';
import {
  boardClimbAliases,
  boardClimbs,
  boardSessions,
  boardseshTicks,
  gyms,
  resourcePrivacy,
  sprayWalls,
  userBoards,
  userProfiles,
  users,
} from '@boardsesh/db/schema';
import { db } from '../../db/client';
import {
  buildPersonalSessionExport,
  loadPersonalSessionExport,
  parsePersonalSessionExportSnapshot,
  PersonalSessionExportError,
} from '../personal-session-export';
import { personalSessionCardSvg, renderPersonalSessionCard, sessionCardLayers } from '../session-card';
import { buildCardWorkoutBlocks } from '../session-card-model';
import { englishSessionT } from '../export-workout';

const createdUsers: string[] = [];
const createdClimbs: string[] = [];
const createdSessions: string[] = [];
const createdGyms: number[] = [];
const createdSprayWallBoards: string[] = [];
const createdAliases: string[] = [];

afterEach(async () => {
  if (createdSprayWallBoards.length) {
    await db.delete(sprayWalls).where(inArray(sprayWalls.boardUuid, createdSprayWallBoards.splice(0)));
  }
  if (createdAliases.length) {
    await db.delete(boardClimbAliases).where(inArray(boardClimbAliases.aliasUuid, createdAliases.splice(0)));
  }
  if (createdSessions.length) {
    await db.delete(boardSessions).where(inArray(boardSessions.id, createdSessions.splice(0)));
  }
  if (createdGyms.length) {
    await db.delete(gyms).where(inArray(gyms.id, createdGyms.splice(0)));
  }
  if (createdUsers.length) {
    await db.delete(users).where(inArray(users.id, createdUsers.splice(0)));
  }
  if (createdClimbs.length) {
    await db.delete(boardClimbs).where(inArray(boardClimbs.uuid, createdClimbs.splice(0)));
  }
});

async function climber(isPrivate = false): Promise<string> {
  const userId = randomUUID();
  createdUsers.push(userId);
  await db.insert(users).values({ id: userId, name: 'Crew name must stay private', email: `${userId}@test.com` });
  await db.insert(userProfiles).values({ userId, isPrivate });
  return userId;
}

async function session(
  ownerId: string,
  isPrivate = false,
  startedAt = new Date('2026-11-01T05:30:00Z'),
): Promise<string> {
  const sessionId = randomUUID();
  createdSessions.push(sessionId);
  await db.insert(boardSessions).values({
    id: sessionId,
    createdByUserId: ownerId,
    boardPath: '/kilter/1/10/1,20/40',
    name: 'Private garage address',
    notes: 'Private crew recap',
    status: 'ended',
    startedAt,
    endedAt: new Date(startedAt.getTime() + 60 * 60 * 1000),
    timezone: 'America/New_York',
    origin: 'explicit',
    isPublic: !isPrivate,
  });
  if (isPrivate) {
    await db.insert(resourcePrivacy).values({ kind: 'session', resourceId: sessionId, ownerId, audience: 'only_me' });
  }
  return sessionId;
}

async function tick(
  userId: string,
  sessionId: string,
  options: {
    name: string;
    difficulty: number;
    status?: 'send' | 'flash' | 'attempt';
    attemptCount?: number;
    draftOwnerId?: string;
    hiddenByCommunity?: boolean;
    climbUuid?: string;
    boardId?: number;
    climbedAt?: string;
  },
): Promise<string> {
  const climbUuid = options.climbUuid ?? randomUUID();
  if (!options.climbUuid) {
    await insertClimb(climbUuid, options);
  }
  await db.insert(boardseshTicks).values({
    uuid: randomUUID(),
    userId,
    sessionId,
    boardType: 'kilter',
    climbUuid,
    angle: 40,
    status: options.status ?? 'send',
    difficulty: options.difficulty,
    attemptCount: options.attemptCount ?? 1,
    climbedAt: options.climbedAt ?? '2026-11-01 06:00:00',
    boardId: options.boardId,
  });
  return climbUuid;
}

async function insertClimb(
  climbUuid: string,
  options: { name: string; draftOwnerId?: string; hiddenByCommunity?: boolean },
): Promise<void> {
  createdClimbs.push(climbUuid);
  await db.insert(boardClimbs).values({
    boardType: 'kilter',
    uuid: climbUuid,
    layoutId: 1,
    setterUsername: 'Setter',
    userId: options.draftOwnerId,
    name: options.name,
    frames: 'p1r1',
    framesCount: 1,
    isDraft: !!options.draftOwnerId,
    isListed: true,
    isHidden: options.hiddenByCommunity === true,
    edgeLeft: 0,
    edgeRight: 100,
    edgeBottom: 0,
    edgeTop: 150,
  });
}

async function board(
  ownerId: string,
  options: {
    name: string;
    isPublic?: boolean;
    hideLocation?: boolean;
    gym?: { name: string; isPublic: boolean };
    /** Attach a `spray_walls` row an admin hid. The board keeps the Kilter config so the tick helper fits it. */
    hiddenSprayWall?: boolean;
  },
): Promise<number> {
  let gymId: number | null = null;
  if (options.gym) {
    const [gym] = await db
      .insert(gyms)
      .values({ uuid: randomUUID(), name: options.gym.name, ownerId, isPublic: options.gym.isPublic })
      .returning({ id: gyms.id });
    gymId = gym.id;
    createdGyms.push(gym.id);
  }
  const [row] = await db
    .insert(userBoards)
    .values({
      uuid: randomUUID(),
      slug: `card-${randomUUID()}`,
      ownerId,
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      name: options.name,
      locationName: 'Private street address',
      isPublic: options.isPublic ?? true,
      hideLocation: options.hideLocation ?? false,
      gymId,
    })
    .returning({ id: userBoards.id, uuid: userBoards.uuid });
  if (options.hiddenSprayWall) {
    createdSprayWallBoards.push(row.uuid);
    await db.insert(sprayWalls).values({
      boardUuid: row.uuid,
      layoutId: 900_000_000 + Math.floor(Math.random() * 90_000_000),
      hiddenAt: new Date('2026-11-20T00:00:00Z'),
    });
  }
  return row.id;
}

describe('personal session export', () => {
  it('keeps crew grades and hardest sends out, and counts every logged try', async () => {
    const owner = await climber();
    const guest = await climber();
    const sessionId = await session(owner);
    await tick(owner, sessionId, { name: 'My flash', difficulty: 16, status: 'flash', attemptCount: 0 });
    await tick(owner, sessionId, { name: 'My project', difficulty: 18, attemptCount: 3 });
    await tick(owner, sessionId, { name: 'Still working', difficulty: 20, status: 'attempt', attemptCount: 4 });
    await tick(guest, sessionId, { name: 'Crew hardest', difficulty: 25, status: 'flash' });

    const snapshot = await loadPersonalSessionExport(sessionId, owner);

    expect(snapshot.summary).toMatchObject({
      sends: 2,
      flashes: 1,
      attempts: 8,
      hardestClimb: { name: 'My project', grade: getGradeLabel(18, 'kilter') },
      gradeDistribution: [
        { grade: getGradeLabel(16, 'kilter'), count: 1 },
        { grade: getGradeLabel(18, 'kilter'), count: 1 },
      ],
      durationSeconds: 3600,
    });
    expect(snapshot.activity.startDateLocal).toBe('2026-11-01T01:30:00');
    expect(snapshot.activity.description).toContain('8 total tries');
    expect(snapshot.activity.description).not.toContain('Logged with Boardsesh');
    expect(snapshot.summary.featured).toMatchObject({
      reason: 'hardest',
      name: 'My project',
      grade: getGradeLabel(18, 'kilter'),
      tries: 3,
      workoutPlace: null,
      art: { boardName: 'kilter', layoutId: 1, angle: 40, frames: 'p1r1', mirrored: false },
    });
    expect(snapshot.summary.board).toMatchObject({
      boardType: 'kilter',
      boardName: null,
      gymName: null,
      otherBoardCount: 0,
    });
    expect(snapshot.summary.board?.configLine).toMatch(/^Kilter · .* · 40°$/);
    expect(snapshot.summary.sendDots).toEqual([
      { grade: getGradeLabel(16, 'kilter'), flash: true },
      { grade: getGradeLabel(18, 'kilter'), flash: false },
    ]);
    expect(JSON.stringify(snapshot)).not.toContain('Crew hardest');
    expect(JSON.stringify(snapshot)).not.toContain(getGradeLabel(25, 'kilter'));
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
    expect(parsePersonalSessionExportSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
    expect(() => parsePersonalSessionExportSnapshot({ ...snapshot, summary: null })).toThrow(
      PersonalSessionExportError,
    );
    expect(() =>
      parsePersonalSessionExportSnapshot({
        ...snapshot,
        summary: { ...snapshot.summary, sends: Number.POSITIVE_INFINITY },
      }),
    ).toThrow('Saved session export is unavailable');

    const guestSnapshot = await loadPersonalSessionExport(sessionId, guest);
    expect(guestSnapshot.summary).toMatchObject({ sends: 1, flashes: 1, attempts: 1 });
    expect(guestSnapshot.summary.hardestClimb?.name).toBe('Crew hardest');
  });

  it('exports an opted-in private owner without names, notes or location metadata', async () => {
    const owner = await climber(true);
    const sessionId = await session(owner, true);
    await tick(owner, sessionId, { name: 'My send', difficulty: 18 });

    const snapshot = await loadPersonalSessionExport(sessionId, owner);

    expect(snapshot.summary.sends).toBe(1);
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('Private garage');
    expect(serialized).not.toContain('Private crew');
    expect(serialized).not.toContain('Crew name');
    expect(serialized).not.toContain(owner);
  });

  it('does not publish another setter’s draft even when the exporter has a tick on it', async () => {
    const owner = await climber();
    const setter = await climber();
    const sessionId = await session(owner);
    await tick(owner, sessionId, { name: 'Visible climb', difficulty: 16 });
    await tick(owner, sessionId, { name: 'Unreleased draft', difficulty: 25, draftOwnerId: setter });

    const snapshot = await loadPersonalSessionExport(sessionId, owner);

    expect(snapshot.summary.sends).toBe(1);
    expect(snapshot.summary.hardestClimb?.name).toBe('Visible climb');
    expect(JSON.stringify(snapshot)).not.toContain('Unreleased draft');
  });

  it('rejects nonparticipants, unfinished recordings and inferred sessions', async () => {
    const owner = await climber();
    const stranger = await climber();
    const sessionId = await session(owner);
    await tick(owner, sessionId, { name: 'Own climb', difficulty: 16 });
    await expect(loadPersonalSessionExport(sessionId, stranger)).rejects.toThrow(PersonalSessionExportError);

    await db.update(boardSessions).set({ status: 'active', endedAt: null }).where(eq(boardSessions.id, sessionId));
    await expect(loadPersonalSessionExport(sessionId, owner)).rejects.toThrow('not ended');
    await db
      .update(boardSessions)
      .set({ status: 'ended', endedAt: new Date('2026-11-01T06:30:00Z'), origin: 'inferred' })
      .where(eq(boardSessions.id, sessionId));
    await expect(loadPersonalSessionExport(sessionId, owner)).rejects.toThrow('Only recorded sessions');
  });

  it('does not substitute the crew’s workout when the owner has no personal ticks', async () => {
    const owner = await climber();
    const guest = await climber();
    const sessionId = await session(owner);
    await tick(guest, sessionId, { name: 'Guest send', difficulty: 18 });

    await expect(loadPersonalSessionExport(sessionId, owner)).rejects.toThrow('No exportable climbs');
  });

  it('keeps the personal workout title and rejects invented or invalid session time', () => {
    const record = {
      sessionId: 'recording',
      createdByUserId: 'owner',
      startedAt: '2026-11-01T05:30:00Z',
      endedAt: '2026-11-01T06:30:00Z',
      durationMinutes: 60,
      boardType: 'moonboard',
      totalSends: 2,
      totalAttempts: 4,
      hardestClimb: null,
      laps: [],
      healthKitWorkoutId: null,
    };
    const workout = { title: '4x4 at V4', line: 'Workout: 4x4 V4 2/16 reps' };

    expect(buildPersonalSessionExport(record, null, workout).activity).toMatchObject({
      name: '4x4 at V4 — 2 sends',
      description: expect.stringContaining(workout.line),
    });
    expect(buildPersonalSessionExport(record, null, null).summary.boardLabel).toBe('MoonBoard');
    expect(() => buildPersonalSessionExport({ ...record, startedAt: null }, null, null)).toThrow('unavailable');
    expect(() => buildPersonalSessionExport({ ...record, endedAt: '2026-10-31T01:00:00Z' }, null, null)).toThrow(
      'invalid',
    );
  });

  it('renders a square PNG with literal untrusted names and no external image fetches', async () => {
    const owner = await climber();
    const sessionId = await session(owner);
    await tick(owner, sessionId, { name: '& Rock <image href="https://bad.test"/>', difficulty: 18 });
    const snapshot = await loadPersonalSessionExport(sessionId, owner);

    const svg = (await sessionCardLayers(snapshot, 'square')).svg;
    expect(svg).not.toContain('<image');
    expect(svg).toContain('&lt;image');
    expect(svg).toContain('&amp; Rock');
    expect(personalSessionCardSvg(snapshot)).not.toContain('<image');
    const startedAt = performance.now();
    const pngDataUrl = await renderPersonalSessionCard(snapshot);
    expect(performance.now() - startedAt).toBeLessThan(5000);
    expect(pngDataUrl).toMatch(/^data:image\/png;base64,/);
    const png = Buffer.from(pngDataUrl.slice('data:image/png;base64,'.length), 'base64');
    expect(await sharp(png).metadata()).toMatchObject({ width: 1080, height: 1080, format: 'png' });
    expect(png.byteLength).toBeLessThan(700_000);
    expect(await renderPersonalSessionCard(snapshot)).toBe(pngDataUrl);

    const story = await renderPersonalSessionCard(snapshot, 'story');
    const storyPng = Buffer.from(story.slice('data:image/png;base64,'.length), 'base64');
    expect(await sharp(storyPng).metadata()).toMatchObject({ width: 1080, height: 1920, format: 'png' });
  });

  it('round-trips long astral climb and workout names through a saved snapshot', async () => {
    const snapshot = buildPersonalSessionExport(
      {
        sessionId: 'emoji-recording',
        createdByUserId: 'owner',
        startedAt: '2026-11-01T05:30:00Z',
        endedAt: '2026-11-01T06:30:00Z',
        durationMinutes: 60,
        boardType: 'kilter',
        totalSends: 1,
        totalAttempts: 1,
        hardestClimb: null,
        laps: [],
        healthKitWorkoutId: null,
      },
      null,
      { title: '🌋'.repeat(130), line: '🌄'.repeat(1250) },
      { fields: {}, hardestClimb: { climbName: '🧗'.repeat(180), grade: '6b/V4' } },
    );
    expect(Array.from(snapshot.summary.hardestClimb!.name)).toHaveLength(160);
    expect(Array.from(snapshot.summary.workout!.title)).toHaveLength(120);
    expect(Array.from(snapshot.summary.workout!.line)).toHaveLength(1200);
    expect(snapshot.activity.name.length).toBeGreaterThan(240);

    const savedSnapshot = parsePersonalSessionExportSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(savedSnapshot).toEqual(snapshot);
    expect(await renderPersonalSessionCard(savedSnapshot)).toMatch(/^data:image\/png;base64,/);
    expect(() =>
      parsePersonalSessionExportSnapshot({
        ...savedSnapshot,
        summary: { ...savedSnapshot.summary, hardestClimb: { name: '🧗'.repeat(161), grade: '6b/V4' } },
      }),
    ).toThrow(PersonalSessionExportError);
  });
  it('never lights the exporter’s own draft, even when it is their hardest send', async () => {
    const owner = await climber();
    const sessionId = await session(owner);
    await tick(owner, sessionId, { name: 'Published', difficulty: 16 });
    await tick(owner, sessionId, { name: 'My secret draft', difficulty: 24, draftOwnerId: owner });

    const snapshot = await loadPersonalSessionExport(sessionId, owner);

    expect(snapshot.summary.sends).toBe(2);
    expect(snapshot.summary.featured?.name).toBe('Published');
    // The activity text is as public as the card: the hardest it names is the published one.
    expect(snapshot.summary.hardestClimb?.name).toBe('Published');
    expect(snapshot.activity.description).toContain('Hardest: Published');
    expect(JSON.stringify(snapshot)).not.toContain('My secret draft');
  });

  it('never names a climb the community hid, on the board or in the activity text', async () => {
    const owner = await climber();
    const sessionId = await session(owner);
    await tick(owner, sessionId, { name: 'Ordinary send', difficulty: 16 });
    await tick(owner, sessionId, { name: 'Hidden by reports', difficulty: 24, hiddenByCommunity: true });

    const snapshot = await loadPersonalSessionExport(sessionId, owner);

    expect(snapshot.summary.sends).toBe(2);
    expect(snapshot.summary.featured?.name).toBe('Ordinary send');
    expect(snapshot.summary.hardestClimb?.name).toBe('Ordinary send');
    expect(JSON.stringify(snapshot)).not.toContain('Hidden by reports');
  });

  it('names nothing for a spray wall an admin hid', async () => {
    const owner = await climber();
    const hiddenWall = await board(owner, {
      name: 'Reported wall name',
      gym: { name: 'Reported wall gym', isPublic: true },
      hiddenSprayWall: true,
    });
    const sessionId = await session(owner);
    await tick(owner, sessionId, { name: 'Wall send', difficulty: 18, boardId: hiddenWall });
    const snapshot = await loadPersonalSessionExport(sessionId, owner);
    expect(snapshot.summary.featured?.name).toBe('Wall send');
    expect(snapshot.summary.board).toMatchObject({ boardName: null, gymName: null });
    expect(JSON.stringify(snapshot)).not.toContain('Reported wall');

    // With nothing featurable, the card falls back to the first tick's board, under the same rule.
    const fallbackSession = await session(owner);
    await tick(owner, fallbackSession, {
      name: 'Reported climb',
      difficulty: 18,
      boardId: hiddenWall,
      hiddenByCommunity: true,
    });
    const fallback = await loadPersonalSessionExport(fallbackSession, owner);
    expect(fallback.summary.featured).toBeNull();
    expect(fallback.summary.board).toMatchObject({ boardName: null, gymName: null });
    expect(JSON.stringify(fallback)).not.toContain('Reported wall');
  });

  it('keeps a set of more than 24 planned reps loadable after save and reload', () => {
    const plan: SessionWorkoutPlan = {
      version: 1,
      stages: [
        {
          id: 'long',
          kind: 'fourByFour',
          targetGrade: 18,
          pacing: { mode: 'afterTick', restSeconds: 60, repsPerSet: 40 },
          items: [{ queueItemUuid: 'q-long', climbUuid: 'long-climb', angle: 40 }],
        },
      ],
    };
    const ticks = Array.from({ length: 30 }, (_unused, index) => ({
      uuid: `long-${index}`,
      climbUuid: 'long-climb',
      angle: 40,
      status: 'send' as const,
      climbedAt: `2026-11-01 06:${String(index).padStart(2, '0')}:00`,
    }));
    const workoutBlocks = buildCardWorkoutBlocks(
      deriveWorkoutStages(plan, [], ticks),
      () => 'V4',
      new Map(),
      englishSessionT,
    );
    const record = {
      sessionId: 'long-sets',
      createdByUserId: 'owner',
      startedAt: '2026-11-01T05:30:00Z',
      endedAt: '2026-11-01T06:30:00Z',
      durationMinutes: 60,
      boardType: 'kilter',
      totalSends: 30,
      totalAttempts: 30,
      hardestClimb: null,
      laps: [],
      healthKitWorkoutId: null,
    };
    const snapshot = buildPersonalSessionExport(record, null, null, {
      fields: { workoutBlocks, featured: null, board: null },
      hardestClimb: null,
    });
    expect(parsePersonalSessionExportSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);

    // A snapshot the read would refuse fails here, where the export can still retry.
    const tooLong = { ...workoutBlocks[0], repsPerSet: 40 };
    let buildError: unknown;
    try {
      buildPersonalSessionExport(record, null, null, {
        fields: { workoutBlocks: [tooLong], featured: null, board: null },
        hardestClimb: null,
      });
    } catch (error) {
      buildError = error;
    }
    expect(buildError).toBeInstanceOf(PersonalSessionExportError);
    expect(buildError).toMatchObject({ retryable: true, message: 'Session export could not be prepared' });
  });

  it('calls a send harder than every earlier one a new high point, and a returning climb a project', async () => {
    const owner = await climber();
    const earlier = await session(owner, false, new Date('2026-10-01T05:30:00Z'));
    const projectClimb = await tick(owner, earlier, {
      name: 'Old project',
      difficulty: 18,
      status: 'attempt',
      attemptCount: 6,
      climbedAt: '2026-10-01 06:00:00',
    });
    await tick(owner, earlier, { name: 'Old best', difficulty: 20, climbedAt: '2026-10-01 06:10:00' });

    const projectSession = await session(owner);
    await tick(owner, projectSession, { name: 'Old project', difficulty: 18, climbUuid: projectClimb });
    expect((await loadPersonalSessionExport(projectSession, owner)).summary.featured).toMatchObject({
      reason: 'projectSent',
      name: 'Old project',
      // Six tries last month, then the send.
      tries: 7,
    });

    // A climb first logged under an alias uuid is the same project once merged.
    const aliasUuid = randomUUID();
    const canonical = randomUUID();
    await insertClimb(canonical, { name: 'Merged project' });
    createdAliases.push(aliasUuid);
    await db
      .insert(boardClimbAliases)
      .values({ boardType: 'kilter', aliasUuid, canonicalUuid: canonical, source: 'backfill' });
    await db.insert(boardseshTicks).values({
      uuid: randomUUID(),
      userId: owner,
      sessionId: earlier,
      boardType: 'kilter',
      climbUuid: aliasUuid,
      angle: 40,
      status: 'attempt',
      difficulty: 18,
      attemptCount: 3,
      climbedAt: '2026-10-01 06:20:00',
    });
    const mergedSession = await session(owner, false, new Date('2026-11-03T05:30:00Z'));
    await tick(owner, mergedSession, {
      name: 'Merged project',
      difficulty: 18,
      climbUuid: canonical,
      climbedAt: '2026-11-03 06:00:00',
    });
    expect((await loadPersonalSessionExport(mergedSession, owner)).summary.featured).toMatchObject({
      reason: 'projectSent',
      name: 'Merged project',
      tries: 4,
    });

    const bestSession = await session(owner, false, new Date('2026-11-02T05:30:00Z'));
    await tick(owner, bestSession, { name: 'New best', difficulty: 22, climbedAt: '2026-11-02 06:00:00' });
    expect((await loadPersonalSessionExport(bestSession, owner)).summary.featured).toMatchObject({
      reason: 'personalBest',
      name: 'New best',
    });
  });

  it('names a public board and its public gym, but never a stranger’s private board or a private gym', async () => {
    const owner = await climber();
    const gymOwner = await climber();
    const publicBoard = await board(gymOwner, {
      name: 'Startup Kilter Board',
      gym: { name: 'Startup Climbing Gym', isPublic: true },
    });
    const publicSession = await session(owner);
    await tick(owner, publicSession, { name: 'Gym send', difficulty: 18, boardId: publicBoard });
    const publicSnapshot = await loadPersonalSessionExport(publicSession, owner);
    expect(publicSnapshot.summary.board).toMatchObject({
      boardName: 'Startup Kilter Board',
      gymName: 'Startup Climbing Gym',
    });
    expect(JSON.stringify(publicSnapshot)).not.toContain('Private street address');

    const privateGymBoard = await board(gymOwner, {
      name: 'Members Wall',
      gym: { name: 'Secret Gym', isPublic: false },
    });
    const privateGymSession = await session(owner);
    await tick(owner, privateGymSession, { name: 'Members send', difficulty: 18, boardId: privateGymBoard });
    expect((await loadPersonalSessionExport(privateGymSession, owner)).summary.board).toMatchObject({
      boardName: 'Members Wall',
      gymName: null,
    });

    const strangersBoard = await board(gymOwner, { name: 'Garage of a stranger', isPublic: false });
    const garageSession = await session(owner);
    await tick(owner, garageSession, { name: 'Garage send', difficulty: 18, boardId: strangersBoard });
    const garageSnapshot = await loadPersonalSessionExport(garageSession, owner);
    expect(garageSnapshot.summary.board).toMatchObject({ boardName: null, gymName: null });
    expect(JSON.stringify(garageSnapshot)).not.toContain('Garage of a stranger');

    const ownGarage = await board(owner, { name: 'My garage', isPublic: false, hideLocation: true });
    const ownSession = await session(owner);
    await tick(owner, ownSession, { name: 'Home send', difficulty: 18, boardId: ownGarage });
    expect((await loadPersonalSessionExport(ownSession, owner)).summary.board).toMatchObject({
      boardName: 'My garage',
      gymName: null,
    });
  });

  it('still parses and draws a snapshot stored before the v2 card fields', async () => {
    const owner = await climber();
    const sessionId = await session(owner);
    await tick(owner, sessionId, { name: 'Old snapshot climb', difficulty: 18 });
    const snapshot = await loadPersonalSessionExport(sessionId, owner);
    const v1Keys = [
      'sessionId',
      'boardLabel',
      'startedAt',
      'durationSeconds',
      'sends',
      'flashes',
      'attempts',
      'hardestClimb',
      'gradeDistribution',
      'workout',
    ] as const;
    const v1Summary = Object.fromEntries(v1Keys.map((key) => [key, snapshot.summary[key]]));
    const stored = parsePersonalSessionExportSnapshot(JSON.parse(JSON.stringify({ ...snapshot, summary: v1Summary })));

    expect(stored.summary.featured).toBeUndefined();
    expect(personalSessionCardSvg(stored)).toContain('Old snapshot climb');
  });
});
