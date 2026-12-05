import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { eq, inArray } from 'drizzle-orm';
import sharp from 'sharp';
import { getGradeLabel } from '@boardsesh/db/queries';
import { boardClimbs, boardSessions, boardseshTicks, resourcePrivacy, userProfiles, users } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import {
  buildPersonalSessionExport,
  loadPersonalSessionExport,
  parsePersonalSessionExportSnapshot,
  PersonalSessionExportError,
} from '../personal-session-export';
import { personalSessionCardSvg, renderPersonalSessionCard } from '../session-card';

const createdUsers: string[] = [];
const createdClimbs: string[] = [];
const createdSessions: string[] = [];

afterEach(async () => {
  if (createdSessions.length)
    await db.delete(boardSessions).where(inArray(boardSessions.id, createdSessions.splice(0)));
  if (createdUsers.length) await db.delete(users).where(inArray(users.id, createdUsers.splice(0)));
  if (createdClimbs.length) await db.delete(boardClimbs).where(inArray(boardClimbs.uuid, createdClimbs.splice(0)));
});

async function climber(isPrivate = false): Promise<string> {
  const userId = randomUUID();
  createdUsers.push(userId);
  await db.insert(users).values({ id: userId, name: 'Crew name must stay private', email: `${userId}@test.com` });
  await db.insert(userProfiles).values({ userId, isPrivate });
  return userId;
}

async function session(ownerId: string, isPrivate = false): Promise<string> {
  const sessionId = randomUUID();
  createdSessions.push(sessionId);
  await db.insert(boardSessions).values({
    id: sessionId,
    createdByUserId: ownerId,
    boardPath: '/kilter/1/10/1,20/40',
    name: 'Private garage address',
    notes: 'Private crew recap',
    status: 'ended',
    startedAt: new Date('2026-11-01T05:30:00Z'),
    endedAt: new Date('2026-11-01T06:30:00Z'),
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
  },
): Promise<void> {
  const climbUuid = randomUUID();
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
    edgeLeft: 0,
    edgeRight: 100,
    edgeBottom: 0,
    edgeTop: 150,
  });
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
    climbedAt: '2026-11-01 06:00:00',
  });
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

    const svg = personalSessionCardSvg(snapshot);
    expect(svg).not.toContain('<image');
    expect(svg).toContain('&lt;image');
    expect(svg).toContain('&amp; Rock');
    const pngDataUrl = await renderPersonalSessionCard(snapshot);
    expect(pngDataUrl).toMatch(/^data:image\/png;base64,/);
    const png = Buffer.from(pngDataUrl.slice('data:image/png;base64,'.length), 'base64');
    expect(await sharp(png).metadata()).toMatchObject({ width: 1080, height: 1080, format: 'png' });
    expect(png.byteLength).toBeLessThan(500_000);
    expect(await renderPersonalSessionCard(snapshot)).toBe(pngDataUrl);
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
        hardestClimb: { climbUuid: 'climb', climbName: '🧗'.repeat(180), grade: '6b/V4' },
        laps: [],
        healthKitWorkoutId: null,
      },
      null,
      { title: '🌋'.repeat(130), line: '🌄'.repeat(1250) },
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
});
