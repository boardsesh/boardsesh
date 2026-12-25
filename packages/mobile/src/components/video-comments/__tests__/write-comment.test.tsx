// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  breaks,
  counted,
  field,
  has,
  held,
  lines,
  openComments,
  press,
  pressOn,
  refused,
  resetComments,
  says,
  server,
  settled,
  types,
} from './comments-harness';

import { ANSWERS, ASKED, COMMENTS } from '../../../dev/fixtures/comments';

const said = () => screen.queryByRole('alert')?.textContent ?? null;
const ON_VIDEO = { entityType: 'climb_video', entityId: 'video-1' };

beforeEach(() => {
  resetComments();
  server.comments = COMMENTS;
  server.replies = ANSWERS;
});
afterEach(cleanup);

describe('writing a comment', () => {
  it('puts it on top, counts it, and empties the field', async () => {
    await openComments();
    await types('  Heel at 0:07  ');
    await press('Post');
    expect(server.written).toEqual([{ ...ON_VIDEO, body: 'Heel at 0:07' }]);
    expect([lines()[0].includes('Heel at'), field().value, counted]).toEqual([true, '', [1, 'kept']]);
  });

  it('sends nothing for only spaces, and stops at the length the server takes', async () => {
    await openComments();
    await types('   ');
    await press('Post');
    expect([server.written, field().maxLength]).toEqual([[], 2000]);
  });

  it('sends it once, however often they tap', async () => {
    const { wait, end } = held();
    server.write = wait;
    await openComments();
    await types('Once');
    // Twice before the button knows, and once after.
    const button = screen.getByRole('button', { name: 'Post' });
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await press('Post');
    await end();
    expect([server.written.length, counted]).toEqual([1, [1, 'kept']]);
  });

  it('puts a reply under the comment it answers, and opens the replies', async () => {
    await openComments();
    await pressOn('Is the left foot', 'Reply, Robin');
    expect(document.activeElement).toBe(field());
    await types('The big one');
    await press('Post');
    expect(server.written).toEqual([{ ...ON_VIDEO, body: 'The big one', parentCommentUuid: ASKED.uuid }]);
    expect(has('Stop replying')).toBe(false);
    expect(server.reads.some(({ parent }) => parent === ASKED.uuid)).toBe(true);
  });

  it('is one level deep: an answer to a reply goes under the same comment', async () => {
    await openComments();
    await press('Show 2 replies');
    await pressOn('Yes, right on the edge', 'Reply, Morgan');
    await types('Thanks');
    await press('Post');
    expect(server.written[0].parentCommentUuid).toBe(ASKED.uuid);
  });

  it('is a comment of its own again once they stop replying', async () => {
    await openComments();
    await pressOn('Is the left foot', 'Reply, Robin');
    await press('Stop replying');
    await types('Nice');
    await press('Post');
    expect(server.written).toEqual([{ ...ON_VIDEO, body: 'Nice' }]);
  });
});

describe('a comment that does not go up', () => {
  it.each<[string, () => Promise<unknown>, string]>([
    [
      'with a word we don’t take',
      refused('COMMENT_WORDS_REFUSED'),
      'This can’t be posted. Change the words and try again.',
    ],
    ['where comments are off', refused('CLIMB_VIDEO_COMMENTS_OFF'), 'Comments on videos are off right now.'],
    ['from somebody who can’t post', refused('CLIMB_VIDEO_POSTING_STOPPED'), 'You can’t comment on videos right now.'],
    ['too soon after the last ones', refused('RATE_LIMITED'), 'That was a lot at once. Try again in a minute.'],
    ['on a video that is gone', says('Content not available'), 'You can’t comment on this any more.'],
    [
      'under a comment that is gone',
      says('Parent comment not found'),
      'That comment is gone, so you can’t reply to it.',
    ],
    [
      'under a comment that was deleted',
      says('Cannot reply to a deleted comment'),
      'That comment is gone, so you can’t reply to it.',
    ],
    ['for no reason we know', breaks, "Couldn't post your comment. Give it another go."],
  ])('%s says why, and keeps the words', async (_what, write, words) => {
    server.write = write;
    await openComments();
    await types('My words');
    await press('Post');
    expect([said(), field().value, counted]).toEqual([words, 'My words', [1, 'taken back']]);
    // It is about the last try, so it goes when they change something.
    await types('Other words');
    expect(said()).toBeNull();
  });

  it('isn’t sent without a signal, and keeps the words too', async () => {
    server.isOffline = true;
    await openComments();
    await types('My words');
    await press('Post');
    expect([server.written, field().value, counted]).toEqual([[], 'My words', []]);
    expect(said()).toBe('You’re offline. Post it when you have signal.');
  });

  it('for the rules asks for those, and then goes up without typing it again', async () => {
    server.write = refused('CLIMB_VIDEO_RULES');
    await openComments();
    await types('My words');
    await press('Post');
    expect([server.sent, said(), field().value]).toEqual([[['rules', 'comment']], null, 'My words']);
    server.write = async () => true;
    act(() => server.agree?.());
    await settled();
    expect(server.written.map(({ body }) => body)).toEqual(['My words', 'My words']);
    expect([field().value, counted]).toEqual(['', [1, 'taken back', 1, 'kept']]);
  });

  it('says nothing to somebody else who signed in meanwhile', async () => {
    const { wait, end } = held();
    server.write = wait;
    await openComments();
    await types('My words');
    await press('Post');
    server.account = 2;
    await end(breaks());
    expect(said()).toBeNull();
  });

  it('shows nobody else a comment that went up after they signed out', async () => {
    const { wait, end } = held();
    server.write = wait;
    await openComments();
    await types('My words');
    await press('Post');
    server.account = 2;
    await end();
    expect(lines().some((line) => line.includes('My words'))).toBe(false);
  });
});
