import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { readCommentRefusal } from '@boardsesh/graphql/errors';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { socialCommentMutations } from '../graphql/resolvers/social/comments';
import { climbVideoWorld, viewer, type ClimbVideoWorld } from './helpers/climb-video-world';

const access = vi.hoisted(() => ({ isStillThere: false }));
vi.mock('../graphql/resolvers/shared/activity-privacy', async (original) => {
  const actual = await original<typeof import('../graphql/resolvers/shared/activity-privacy')>();
  return {
    ...actual,
    canReadSocialEntity: (...asked: Parameters<typeof actual.canReadSocialEntity>) =>
      access.isStillThere ? Promise.resolve(true) : actual.canReadSocialEntity(...asked),
  };
});

// These refusals have no code, so the app and www go by the words. With other words they say "Give it another go".

let world: ClimbVideoWorld;
beforeEach(async () => {
  world = await climbVideoWorld();
});
afterEach(() => {
  access.isStillThere = false;
});

/** What the climber is told, and the server's own words when nobody knows them. */
const comment = (entityType: SocialEntityType, entityId: string) =>
  socialCommentMutations
    .addComment(null, { input: { entityType, entityId, body: 'Nice' } }, viewer(world.people.stranger))
    .then(
      () => 'went up',
      (error: Error) => readCommentRefusal({ response: { errors: [error] } }) ?? error.message,
    );

const KINDS: [string, SocialEntityType, string][] = [
  ['a log', 'tick', ''],
  ['a session', 'session', ''],
  ['a playlist', 'playlist_climb', ':_all'],
  ['a climb', 'climb', ''],
  ['a board', 'board', ''],
  ['a gym', 'gym', ''],
];

describe('a comment on something that is gone', () => {
  it.each(KINDS)('is refused as gone on %s', async (_what, entityType, rest) => {
    await expect(comment(entityType, `${randomUUID()}${rest}`)).resolves.toBe('gone');
  });

  it.each(KINDS)('is refused as gone on %s that goes at that moment', async (_what, entityType, rest) => {
    access.isStillThere = true;
    await expect(comment(entityType, `${randomUUID()}${rest}`)).resolves.toBe('gone');
  });

  it('is refused as gone on a climb that was taken out of the playlist', async () => {
    const uuid = randomUUID();
    const { climbUuid } = await world.addClimb();
    const [{ id: playlistId }] = await db
      .insert(schema.playlists)
      .values({ uuid, name: 'Projects', boardType: 'kilter', isPublic: true })
      .returning({ id: schema.playlists.id });
    await db.insert(schema.playlistOwnership).values({ playlistId, userId: world.people.owner });
    await db.insert(schema.playlistClimbs).values({ playlistId, climbUuid, position: 0 });
    await expect(comment('playlist_climb', `${uuid}:${climbUuid}`)).resolves.toBe('went up');
    await db.delete(schema.playlistClimbs).where(eq(schema.playlistClimbs.playlistId, playlistId));
    await expect(comment('playlist_climb', `${uuid}:${climbUuid}`)).resolves.toBe('gone');
    access.isStillThere = true;
    await expect(comment('playlist_climb', `${uuid}:${climbUuid}`)).resolves.toBe('gone');
  });

  it('is refused as gone on a climb whose setter took it back', async () => {
    const { climbUuid } = await world.addClimb();
    await expect(comment('climb', climbUuid)).resolves.toBe('went up');
    await db.update(schema.boardClimbs).set({ isListed: false }).where(eq(schema.boardClimbs.uuid, climbUuid));
    await expect(comment('climb', climbUuid)).resolves.toBe('gone');
  });
});
