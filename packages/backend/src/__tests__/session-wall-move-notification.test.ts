import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { pubsub } from '../pubsub';
import { ensureSessionRecordExists } from '../services/room-manager/client-lifecycle';
import { updateSessionBoardPathIfChanged } from '../services/room-manager/session-discovery';

const OWNER = 'wall-move-notification-owner';
const OTHER = 'wall-move-notification-other';

beforeEach(async () => {
  await db
    .insert(schema.users)
    .values([OWNER, OTHER].map((id) => ({ id, name: id, email: `${id}@example.test` })))
    .onConflictDoNothing();
});
afterEach(() => vi.restoreAllMocks());

async function publicWall(ownerId: string) {
  const uuid = randomUUID();
  const [board] = await db
    .insert(schema.userBoards)
    .values({
      uuid,
      slug: uuid,
      ownerId,
      name: uuid,
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,2',
      isPublic: true,
    })
    .returning({ id: schema.userBoards.id, slug: schema.userBoards.slug });
  return { id: Number(board.id), path: `/b/${board.slug}/40` };
}

describe('committed public wall move notification', () => {
  it('notifies this session with the original participant, without duplicate no-op events', async () => {
    const own = await publicWall(OWNER);
    const foreign = await publicWall(OTHER);
    const sessionId = randomUUID();
    await ensureSessionRecordExists(sessionId, own.path, OWNER);
    const sessionEvent = vi.spyOn(pubsub, 'publishSessionEvent').mockImplementation(() => {});
    expect(await updateSessionBoardPathIfChanged(sessionId, foreign.path, OWNER, 'origin-participant')).toBe(own.path);
    expect(sessionEvent).toHaveBeenCalledExactlyOnceWith(sessionId, {
      __typename: 'SessionBoardPathChanged',
      boardPath: foreign.path,
      changedByParticipantId: 'origin-participant',
      wallChanged: true,
    });
    expect(await updateSessionBoardPathIfChanged(sessionId, foreign.path, OWNER, 'origin-participant')).toBeNull();
    expect(sessionEvent).toHaveBeenCalledOnce();
  });

  it('marks an angle change as keeping the wall, so peers only apply the path', async () => {
    const own = await publicWall(OWNER);
    const sessionId = randomUUID();
    await ensureSessionRecordExists(sessionId, own.path, OWNER);
    const sessionEvent = vi.spyOn(pubsub, 'publishSessionEvent').mockImplementation(() => {});
    const steeper = own.path.replace(/\/40$/, '/45');
    expect(await updateSessionBoardPathIfChanged(sessionId, steeper, OWNER, 'origin-participant')).toBe(own.path);
    expect(sessionEvent).toHaveBeenCalledExactlyOnceWith(sessionId, {
      __typename: 'SessionBoardPathChanged',
      boardPath: steeper,
      changedByParticipantId: 'origin-participant',
      wallChanged: false,
    });
  });

  it('changes only the angle on the stored route, preserving set order and ignoring the submitted view', async () => {
    const sessionId = randomUUID();
    const original = '/es/kilter/1/10/2,1/40/list';
    await ensureSessionRecordExists(sessionId, original, OWNER);
    const sessionEvent = vi.spyOn(pubsub, 'publishSessionEvent').mockImplementation(() => {});
    const tilt = () => updateSessionBoardPathIfChanged(sessionId, 'kilter/1/10/1,2/45/play', OWNER, 'member', true);
    expect(await tilt()).toBe(original);
    expect(await tilt()).toBeNull();
    expect(sessionEvent).toHaveBeenCalledOnce();
    const [session] = await db.select().from(schema.boardSessions).where(eq(schema.boardSessions.id, sessionId));
    expect(session).toMatchObject({ boardPath: '/es/kilter/1/10/2,1/45/list', boardId: null });
  });

  it('rejects another wall, stale geometry and missing angles before publishing', async () => {
    const own = await publicWall(OWNER);
    const other = await publicWall(OTHER);
    const sessionId = randomUUID();
    await ensureSessionRecordExists(sessionId, own.path, OWNER);
    const sessionEvent = vi.spyOn(pubsub, 'publishSessionEvent').mockImplementation(() => {});
    for (const path of [other.path, 'kilter/1/10/3/45', 'kilter/2/10/1,2/45', 'kilter/1/11/1,2/45']) {
      await expect(updateSessionBoardPathIfChanged(sessionId, path, OWNER, 'member', true)).rejects.toMatchObject({
        extensions: { code: 'SESSION_BOARD_CHANGED' },
      });
    }
    await expect(
      updateSessionBoardPathIfChanged(sessionId, 'kilter/1/10/1,2', OWNER, 'member', true),
    ).rejects.toMatchObject({
      extensions: { code: 'BAD_USER_INPUT' },
    });
    expect(sessionEvent).not.toHaveBeenCalled();
    const [session] = await db.select().from(schema.boardSessions).where(eq(schema.boardSessions.id, sessionId));
    expect(session).toMatchObject({ boardPath: own.path, boardId: own.id });
  });

  it('publishes the targeted refresh even when the subsequent preview lookup fails', async () => {
    const own = await publicWall(OWNER);
    const foreign = await publicWall(OTHER);
    const sessionId = randomUUID();
    await ensureSessionRecordExists(sessionId, own.path, OWNER);
    const sessionEvent = vi.spyOn(pubsub, 'publishSessionEvent').mockImplementation(() => {});
    vi.spyOn(pubsub, 'getSessionBoard').mockRejectedValue(new Error('preview unavailable'));
    // The move has committed, so the failed kiosk refresh is logged, not thrown.
    await expect(updateSessionBoardPathIfChanged(sessionId, foreign.path, OWNER)).resolves.toBe(own.path);
    expect(sessionEvent).toHaveBeenCalledExactlyOnceWith(sessionId, {
      __typename: 'SessionBoardPathChanged',
      boardPath: foreign.path,
      changedByParticipantId: null,
      wallChanged: true,
    });
    const [session] = await db
      .select({ boardId: schema.boardSessions.boardId, boardPath: schema.boardSessions.boardPath })
      .from(schema.boardSessions)
      .where(eq(schema.boardSessions.id, sessionId));
    expect(session).toEqual({ boardId: foreign.id, boardPath: foreign.path });
  });
});
