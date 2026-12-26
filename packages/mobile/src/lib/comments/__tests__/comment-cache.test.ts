import { QueryClient } from '@tanstack/react-query';
import type { Comment } from '@boardsesh/shared-schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { putIn, refreshAfterComment, repliesKey, takeOut, threadKey } from '../comment-cache';

const on = { entityType: 'climb_video', entityId: 'v' } as const;
const comment = (uuid: string, more: Partial<Comment> = {}): Comment =>
  ({ uuid, body: `${uuid} says`, isDeleted: false, replyCount: 0, parentCommentUuid: null, ...more }) as Comment;
const page = (...comments: Comment[]) => ({ comments, hasMore: false });

let client: QueryClient;
const thread = () =>
  client.getQueryData<{ pages: { comments: Comment[] }[] }>(threadKey(on))?.pages.flatMap(({ comments }) => comments);
const replies = () => client.getQueryData<{ comments: Comment[] }>(repliesKey(on, 'a'))?.comments;
const sheet = () => client.getQueryData<{ comments: Comment[] }>(['comments', 'climb_video', 'v'])?.comments;
const uuids = (comments?: Comment[]) => comments?.map(({ uuid }) => uuid);

beforeEach(() => {
  client = new QueryClient();
  const reply = comment('a1', { parentCommentUuid: 'a' });
  client.setQueryData(threadKey(on), {
    pages: [page(comment('a', { replyCount: 1 }), comment('b')), page(comment('c'))],
    pageParams: [0, 2],
  });
  client.setQueryData(repliesKey(on, 'a'), page(reply));
  client.setQueryData(['comments', 'climb_video', 'v'], page(comment('a', { replyCount: 1 }), comment('b')));
  client.setQueryData(['comments', 'climb_video', 'other'], page(comment('b')));
});

describe('takeOut', () => {
  it('takes it out of every list of that thread, and puts it back', async () => {
    const putBack = await takeOut(client, on, comment('b'));
    expect(uuids(thread())).toEqual(['a', 'c']);
    expect(uuids(sheet())).toEqual(['a']);
    expect(client.getQueryData<{ comments: Comment[] }>(['comments', 'climb_video', 'other'])?.comments).toHaveLength(
      1,
    );
    putBack();
    expect(uuids(thread())).toEqual(['a', 'b', 'c']);
    expect(uuids(sheet())).toEqual(['a', 'b']);
  });

  it('puts back only the one that failed, and not another one that went meanwhile', async () => {
    const putBack = await takeOut(client, on, comment('b'));
    await takeOut(client, on, comment('a1', { parentCommentUuid: 'a' }));
    await takeOut(client, on, comment('c'));
    putIn(client, on, comment('new'));
    putBack();
    expect([uuids(thread()), replies(), thread()?.[1].replyCount]).toEqual([['new', 'a', 'b'], [], 0]);
  });

  it('puts the words back in an empty place, and the reply under its comment', async () => {
    const putBackReply = await takeOut(client, on, comment('a1', { parentCommentUuid: 'a' }));
    putBackReply();
    expect([uuids(replies()), thread()?.[0].replyCount]).toEqual([['a1'], 1]);
    const putBack = await takeOut(client, on, comment('a', { replyCount: 1 }));
    putBack();
    expect(thread()?.[0]).toMatchObject({ uuid: 'a', isDeleted: false, body: 'a says', replyCount: 1 });
  });

  it('leaves an empty place over the replies', async () => {
    await takeOut(client, on, comment('a', { replyCount: 1 }));
    expect(thread()?.[0]).toMatchObject({ uuid: 'a', isDeleted: true, body: null, replyCount: 1 });
    expect(uuids(replies())).toEqual(['a1']);
  });

  it('counts a reply down where it was', async () => {
    await takeOut(client, on, comment('a1', { parentCommentUuid: 'a' }));
    expect(replies()).toEqual([]);
    expect(thread()?.[0].replyCount).toBe(0);
  });
});

describe('putIn', () => {
  it('puts a comment first, once', () => {
    putIn(client, on, comment('new'));
    putIn(client, on, comment('new'));
    expect(uuids(thread())).toEqual(['new', 'a', 'b', 'c']);
  });

  it('puts a reply under its comment and counts it there', () => {
    putIn(client, on, comment('a2', { parentCommentUuid: 'a' }));
    expect(uuids(replies())).toEqual(['a2', 'a1']);
    expect(uuids(thread())).toEqual(['a', 'b', 'c']);
    expect(thread()?.[0].replyCount).toBe(2);
  });
});

describe('refreshAfterComment', () => {
  it('asks again for the thread and the feeds that count it', () => {
    client.setQueryData(['activityFeed'], {});
    client.setQueryData(['sessionGroupedFeed'], {});
    refreshAfterComment(client, on);
    const isOld = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated;
    expect([threadKey(on), repliesKey(on, 'a'), ['activityFeed'], ['sessionGroupedFeed']].map(isOld)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(isOld(['comments', 'climb_video', 'other'])).toBe(false);
  });
});
