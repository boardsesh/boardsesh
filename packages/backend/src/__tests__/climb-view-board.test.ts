import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type * as GraphQLModule from 'graphql';
import { expect, it, vi } from 'vite-plus/test';
import { resourcePrivacy, userBoards, users } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { schema } from '../graphql/index';

const { graphql } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

async function readClimbBoard(slug: string, viewerId?: string) {
  const result = await graphql({
    schema,
    source: `query ClimbViewBoardBySlug($slug: String!) {
      boardBySlug(slug: $slug) {
        uuid slug boardType layoutId sizeId setIds name isPublic isUnlisted gymIsListed
      }
    }`,
    contextValue: { connectionId: randomUUID(), isAuthenticated: !!viewerId, userId: viewerId },
    variableValues: { slug },
  });
  expect(result.errors).toBeUndefined();
  return result.data?.boardBySlug;
}

async function makeBoard(isPublic = true) {
  const ownerId = randomUUID();
  await db.insert(users).values({ id: ownerId, email: ownerId + '@example.com', name: 'Board owner' });
  const uuid = randomUUID();
  const slug = 'wall-' + uuid;
  await db.insert(userBoards).values({
    uuid,
    slug,
    ownerId,
    isPublic,
    name: 'Home wall',
    boardType: 'tension',
    layoutId: 9,
    sizeId: 1,
    setIds: '1',
  });
  return { uuid, slug, ownerId };
}

it('checks the current audience in one read per anonymous climb page, including after revocation', async () => {
  const { uuid, slug, ownerId } = await makeBoard();
  const select = vi.spyOn(db, 'select');
  try {
    expect(await readClimbBoard(slug)).toMatchObject({ uuid, slug, gymIsListed: null });
    expect(select).toHaveBeenCalledOnce();
    await db.insert(resourcePrivacy).values({ kind: 'board', resourceId: uuid, ownerId, audience: 'only_me' });
    select.mockClear();
    expect(await readClimbBoard(slug)).toBeNull();
    expect(select).toHaveBeenCalledOnce();
    expect(await readClimbBoard(slug, ownerId)).toMatchObject({ uuid });
  } finally {
    select.mockRestore();
  }
});

it('keeps an active private slug masked even when an old link points at another public board', async () => {
  const { slug } = await makeBoard(false);
  const survivor = await makeBoard();
  const loser = await makeBoard();
  await db
    .update(userBoards)
    .set({ deletedAt: new Date(), slug, mergedIntoBoardUuid: survivor.uuid })
    .where(eq(userBoards.uuid, loser.uuid));
  expect(await readClimbBoard(slug)).toBeNull();
});

it('a merged slug cannot transfer link-only access to a different owner’s board', async () => {
  const survivor = await makeBoard(false);
  const loser = await makeBoard();
  await db.insert(resourcePrivacy).values({
    kind: 'board',
    resourceId: survivor.uuid,
    ownerId: survivor.ownerId,
    audience: 'unlisted',
  });
  await db
    .update(userBoards)
    .set({ deletedAt: new Date(), mergedIntoBoardUuid: survivor.uuid })
    .where(eq(userBoards.uuid, loser.uuid));
  expect(await readClimbBoard(survivor.slug)).toMatchObject({ uuid: survivor.uuid });
  expect(await readClimbBoard(loser.slug)).toBeNull();
});
