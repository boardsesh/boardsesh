// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Comment } from '@boardsesh/shared-schema';
import {
  breaks,
  counted,
  field,
  held,
  lines,
  openComments,
  press,
  pressOn,
  resetComments,
  server,
  settled,
  types,
} from './comments-harness';

import { ANSWERS, ASKED, comment, COMMENTS } from '../../../dev/fixtures/comments';

const said = () => screen.queryByRole('alert')?.textContent ?? null;
const FAILED = "Couldn't post your comment. Give it another go.";
/** The phone remembers which ones went up, so each is another one, as on the server. */
let made = 0;
const theirs = (more: Partial<Comment> = {}) =>
  comment({
    uuid: `went-up-${(made += 1)}`,
    userId: 'me',
    body: 'My words',
    createdAt: new Date().toISOString(),
    ...more,
  });
/** The server takes it, and nobody hears of it. */
const answerGetsLost =
  (went = theirs()) =>
  async () => {
    if (went.parentCommentUuid) {
      server.replies = [went, ...server.replies];
    } else {
      server.comments = [went, ...server.comments];
    }
    return breaks();
  };
const howOften = () => lines().filter((line) => line.includes('My words')).length;
const post = async () => {
  await types('My words');
  await press('Post');
};

beforeEach(() => {
  resetComments();
  server.comments = COMMENTS;
  server.replies = ANSWERS;
});
afterEach(cleanup);

describe('a comment that went up while its answer got lost', () => {
  it('is as good as sent', async () => {
    server.write = answerGetsLost();
    await openComments();
    await post();
    expect([said(), field().value, howOften(), counted]).toEqual([null, '', 1, [1, 'kept']]);
  });

  it('is found under the comment it answers, also with the replies closed', async () => {
    server.write = answerGetsLost(theirs({ parentCommentUuid: ASKED.uuid }));
    await openComments();
    await pressOn('Is the left foot', 'Reply, Robin');
    await post();
    expect([said(), field().value, howOften()]).toEqual([null, '', 1]);
  });

  it('isn’t sent again when the phone could only look later', async () => {
    server.write = answerGetsLost();
    await openComments();
    server.read = breaks;
    await post();
    expect([said(), field().value]).toEqual([FAILED, 'My words']);
    // Still no way to know, so nothing is sent.
    await press('Post');
    expect([said(), server.written.length]).toEqual([FAILED, 1]);
    server.read = async () => true;
    await press('Post');
    expect([server.written.length, field().value, howOften()]).toEqual([1, '', 1]);
  });

  it('isn’t sent again after they saw it come in', async () => {
    server.write = answerGetsLost();
    await openComments();
    server.read = breaks;
    await post();
    server.read = async () => true;
    await press('Close');
    await press('open the comments');
    expect([howOften(), field().value]).toEqual([1, 'My words']);
    await press('Post');
    expect([server.written.length, field().value, howOften()]).toEqual([1, '', 1]);
  });
});

describe('a comment that really failed', () => {
  const fails = async (setUp: () => void) => {
    setUp();
    server.write = breaks;
    await openComments();
    await post();
    return said();
  };

  it('isn’t mistaken for the same words from before', async () => {
    expect(await fails(() => (server.comments = [theirs(), ...COMMENTS]))).toBe(FAILED);
  });

  it('isn’t mistaken for somebody else’s', async () => {
    const { wait, end } = held();
    server.write = wait;
    await openComments();
    await post();
    server.comments = [theirs({ userId: 'story-robin' }), ...COMMENTS];
    await end(breaks());
    expect(said()).toBe(FAILED);
  });

  it('isn’t mistaken for an old one the phone hadn’t seen', async () => {
    server.replies = [theirs({ parentCommentUuid: ASKED.uuid, createdAt: '2026-01-01T10:00:00.000Z' })];
    server.write = breaks;
    await openComments();
    server.read = breaks;
    await pressOn('Is the left foot', 'Reply, Robin');
    server.read = async () => true;
    await post();
    expect(said()).toBe(FAILED);
  });

  it('isn’t mistaken for a reply from a minute ago, also with the replies closed', async () => {
    server.replies = [theirs({ parentCommentUuid: ASKED.uuid })];
    server.write = breaks;
    await openComments();
    await pressOn('Is the left foot', 'Reply, Robin');
    await post();
    expect([said(), field().value]).toEqual([FAILED, 'My words']);
  });

  it('isn’t mistaken for the same words they sent right before, when the comments didn’t load', async () => {
    server.read = breaks;
    server.write = async () => void (server.comments = [theirs({ uuid: 'new-1' }), ...COMMENTS]);
    await openComments();
    await post();
    expect([said(), field().value]).toEqual([null, '']);
    server.write = breaks;
    server.read = async () => true;
    await post();
    expect([said(), field().value, server.written.length]).toEqual([FAILED, 'My words', 2]);
  });

  it('goes up when they try again', async () => {
    server.write = breaks;
    await openComments();
    await post();
    server.write = async () => true;
    await press('Post');
    await settled();
    expect([server.written.length, field().value, counted]).toEqual([2, '', [1, 'taken back', 1, 'kept']]);
  });
});
