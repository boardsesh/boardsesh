import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';

vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));

import { db } from '../db/client';
import { maskDatabaseError } from '../graphql/mask-error';
import { socialCommentMutations } from '../graphql/resolvers/social/comments';
import { socialProposalMutations } from '../graphql/resolvers/social/proposals/mutations';
import { en } from '../services/comment-filter/lists/en';
import { logger } from '../utils/logger';
import { SocialEntityTypeSchema } from '../validation/schemas';

const WRITER = 'word-filter-writer';
const CLIMB = 'word-filter-climb';
// From the list, so that this file says nothing itself.
const REFUSED = `Well climbed, ${en.refused[0]}`;
const refusal = {
  message: "This can't be posted. Change the words and try again.",
  extensions: { code: 'COMMENT_WORDS_REFUSED' },
};

const makeContext = () =>
  ({ connectionId: `word-filter-${randomUUID()}`, isAuthenticated: true, userId: WRITER }) as ConnectionContext;
const add = (entityType: string, body: string, entityId = CLIMB) =>
  socialCommentMutations.addComment(null, { input: { entityType, entityId, body } }, makeContext());
const edit = (commentUuid: string, body: string) =>
  socialCommentMutations.updateComment(null, { input: { commentUuid, body } }, makeContext());
const commentsOfWriter = () => db.select().from(dbSchema.comments).where(eq(dbSchema.comments.userId, WRITER));

beforeAll(async () => {
  await db.insert(dbSchema.users).values({ id: WRITER, email: `${WRITER}@test.com`, name: WRITER });
  await db.insert(dbSchema.boardClimbs).values({
    uuid: CLIMB,
    boardType: 'kilter',
    layoutId: 1,
    name: 'Word filter climb',
    isListed: true,
    isDraft: false,
    frames: 'p1r1',
  });
});

beforeEach(async () => {
  vi.restoreAllMocks();
  await db.delete(dbSchema.comments).where(eq(dbSchema.comments.userId, WRITER));
});

// Videos take likes before they take comments, so every comment on one is refused earlier.
const COMMENTABLE = SocialEntityTypeSchema.options.filter((entityType) => entityType !== 'climb_video');

describe('the word filter on comments', () => {
  it.each(COMMENTABLE)('refuses a new comment on a %s and stores nothing', async (entityType) => {
    await expect(add(entityType, REFUSED)).rejects.toMatchObject(refusal);
    expect(await commentsOfWriter()).toEqual([]);
  });

  it('refuses any comment on a video, whatever it says', async () => {
    await expect(add('climb_video', 'Heel hook the start')).rejects.toThrow('Videos take no comments yet');
    expect(await commentsOfWriter()).toEqual([]);
  });

  it('refuses an edit and keeps what was there', async () => {
    const comment = await add('climb', 'Heel hook the start');
    await expect(edit(comment.uuid, REFUSED)).rejects.toMatchObject(refusal);
    expect((await commentsOfWriter()).map(({ body }) => body)).toEqual(['Heel hook the start']);
  });

  it('lets climbers swear, in a new comment and in an edit', async () => {
    const comment = await add('climb', 'Holy shit, that crux');
    await expect(edit(comment.uuid, 'Fucking hard, that crux')).resolves.toMatchObject({
      body: 'Fucking hard, that crux',
      userDisplayName: WRITER,
    });
  });

  it('says which list it was in the logs, and nothing that the climber wrote', async () => {
    const lines = (['info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(logger, level));
    const error = await add('climb', REFUSED).catch((refused: unknown) => refused);
    expect(lines.flatMap((line) => line.mock.calls)).toEqual([['[CommentFilter] Refused a comment', { list: 'en' }]]);
    expect(JSON.stringify(error).includes(en.refused[0])).toBe(false);
    // The words are what an installed app may show, so production must not mask them.
    expect(maskDatabaseError(error)).toBe(error);
  });

  it('takes a report that quotes the words it is about', async () => {
    const report = await socialProposalMutations.reportClimb(
      null,
      { input: { climbUuid: CLIMB, boardType: 'kilter', kind: 'hide', reason: `The name says ${en.refused[0]}` } },
      makeContext(),
    );
    expect(report.status).toBe('created');
    expect(await commentsOfWriter()).toHaveLength(1);
  });
});
