import { randomUUID } from 'node:crypto';
import { onTestFinished } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import {
  boardClimbs,
  boardSessionParticipants,
  boardSessions,
  esp32Controllers,
  userBoards,
  users,
} from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import { controllerMutations } from '../../graphql/resolvers/controller/mutations';

const geometry = { layoutId: 1, sizeId: 10, setIds: '1,2,3' };

/** Attach a real owned board to a test session, preserving an existing crew and its queue. */
export async function seedControllerSession(sessionId: string, ownerId: string) {
  const boardUuid = randomUUID();
  const slug = `controller-${boardUuid}`;
  const boardPath = `/b/${slug}/40`;
  const [{ boardId }] = await db
    .insert(userBoards)
    .values({ uuid: boardUuid, slug, ownerId, name: 'Controller board', boardType: 'kilter', ...geometry })
    .returning({ boardId: userBoards.id });
  onTestFinished(async () => {
    await db.delete(boardSessions).where(eq(boardSessions.id, sessionId));
    await db.delete(userBoards).where(eq(userBoards.uuid, boardUuid));
  });
  await db
    .insert(boardSessions)
    .values({ id: sessionId, createdByUserId: ownerId, boardId, boardPath, startedAt: new Date() })
    .onConflictDoUpdate({ target: boardSessions.id, set: { boardId, boardPath } });
  await db.insert(boardSessionParticipants).values({ sessionId, userId: ownerId }).onConflictDoNothing();
  return { boardId, boardUuid, boardPath };
}

/** Register and assign through the human-facing mutations, then return a device-only WS context. */
export async function registerSessionController(sessionId: string, existingOwnerId?: string) {
  const ownerId = existingOwnerId ?? randomUUID();
  if (!existingOwnerId) {
    await db.insert(users).values({ id: ownerId, email: `${ownerId}@controller.test` });
    onTestFinished(async () => {
      await db.delete(users).where(eq(users.id, ownerId));
    });
  }
  await seedControllerSession(sessionId, ownerId);
  const owner = { connectionId: randomUUID(), isAuthenticated: true, userId: ownerId };
  const { controllerId, apiKey } = await controllerMutations.registerController(
    undefined,
    { input: { boardName: 'kilter', ...geometry } },
    owner,
  );
  onTestFinished(async () => {
    await db.delete(esp32Controllers).where(eq(esp32Controllers.id, controllerId));
  });
  await controllerMutations.authorizeControllerForSession(undefined, { controllerId, sessionId }, owner);
  return {
    connectionId: randomUUID(),
    transport: 'ws',
    isAuthenticated: false,
    controllerId,
    controllerApiKey: apiKey,
    controllerOwnerUserId: ownerId,
  } satisfies ConnectionContext;
}

/** Back a stored queue item with a visible catalogue row. */
export async function seedControllerClimb(uuid: string) {
  await db.insert(boardClimbs).values({ uuid, boardType: 'kilter', layoutId: 1, isListed: true, isDraft: false });
  onTestFinished(async () => {
    await db.delete(boardClimbs).where(eq(boardClimbs.uuid, uuid));
  });
}
