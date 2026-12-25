// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  breaks,
  counted,
  has,
  held,
  lineOf,
  lines,
  openComments,
  press,
  pressOn,
  refused,
  resetComments,
  server,
  video,
} from './comments-harness';

import { ANSWERS, ASKED, comment, COMMENTS, MINE } from '../../../dev/fixtures/comments';

/** What the ⋯ on a comment has. */
const options = (words: string) =>
  [...lineOf(words).getByRole('group').querySelectorAll('button')].map((each) => each.textContent);
const isThere = (words: string) => lines().some((line) => line.includes(words));
const THEIRS = 'Is the left foot';
const OWN = 'Sent it the same way';

beforeEach(() => {
  resetComments();
  server.comments = COMMENTS.map((each) => (each === MINE ? { ...each, userId: 'me' } : each));
  server.replies = ANSWERS;
});
afterEach(cleanup);

describe('what the ⋯ has', () => {
  it('is Delete on their own, and Report and Block on anybody else’s', async () => {
    await openComments();
    expect([options(OWN), options(THEIRS)]).toEqual([['Delete'], ['Report comment', 'Block Robin']]);
  });

  it('is Remove as well on a video of theirs', async () => {
    await openComments({ isMine: true });
    expect([options(OWN), options(THEIRS)]).toEqual([
      ['Delete'],
      ['Remove from your video', 'Report comment', 'Block Robin'],
    ]);
  });

  it('is nothing where a comment was deleted', async () => {
    server.comments = [comment({ isDeleted: true, body: null, replyCount: 2 })];
    await openComments();
    expect([screen.queryByRole('group'), has(/^Reply/), has('Show 2 replies')]).toEqual([null, false, true]);
  });
});

describe('Delete', () => {
  it('asks first, and says the replies stay', async () => {
    server.comments = [comment({ uuid: 'mine', userId: 'me', body: 'Mine', replyCount: 2 })];
    await openComments();
    await pressOn('Mine', 'Delete');
    const [asked] = server.asked;
    expect([asked.title, asked.message]).toEqual(['Delete this comment?', 'It goes for everyone. The replies stay.']);
    expect([server.sent, counted, isThere('Mine')]).toEqual([[], [], true]);
  });

  it('takes it away at once', async () => {
    const { wait, end } = held();
    server.take = wait;
    server.answers = [true];
    await openComments();
    await pressOn(OWN, 'Delete');
    expect([server.sent, counted, isThere(OWN)]).toEqual([[['delete', MINE.uuid]], [-1], false]);
    server.comments = server.comments.filter(({ uuid }) => uuid !== MINE.uuid);
    await end();
    expect([counted, isThere(OWN)]).toEqual([[-1, 'kept'], false]);
  });

  it('puts it back when that fails, and asks whether to try again', async () => {
    server.take = breaks;
    server.answers = [true];
    await openComments();
    await pressOn(OWN, 'Delete');
    expect([counted, isThere(OWN), server.asked.length]).toEqual([[-1, 'taken back'], true, 2]);
    expect(server.asked[1].title).toBe('That didn’t delete. Try again.');
  });

  it('takes a second one away while the first is still on its way', async () => {
    const { wait, end } = held();
    server.take = wait;
    server.answers = [true, true];
    server.comments = [
      comment({ uuid: 'a', userId: 'me', body: 'One' }),
      comment({ uuid: 'b', userId: 'me', body: 'Two' }),
    ];
    await openComments();
    await pressOn('One', 'Delete');
    await pressOn('Two', 'Delete');
    expect([server.sent, lines()]).toEqual([
      [
        ['delete', 'a'],
        ['delete', 'b'],
      ],
      [],
    ]);
    await end();
  });

  const deleteTwo = async () => {
    const [one, two] = [held(), held()];
    const [first, second] = [
      comment({ uuid: 'a', userId: 'me', body: 'One' }),
      comment({ uuid: 'b', userId: 'me', body: 'Two' }),
    ];
    server.answers = [true, true];
    server.comments = [first, second];
    await openComments();
    server.take = one.wait;
    await pressOn('One', 'Delete');
    server.take = two.wait;
    await pressOn('Two', 'Delete');
    return { one, two, first, second };
  };

  it('doesn’t bring back the second one when the first is gone', async () => {
    const { one, two, second } = await deleteTwo();
    server.comments = [second];
    await one.end();
    expect(lines()).toEqual([]);
    server.comments = [];
    const before = server.reads.length;
    await two.end();
    expect([lines(), server.reads.length]).toEqual([[], before + 1]);
  });

  it('brings back only the one that failed', async () => {
    const { one, two } = await deleteTwo();
    await two.end(breaks());
    expect(lines().map((line) => line.includes('Two'))).toEqual([true]);
    await one.end();
  });

  it('has it back before the list was asked for again', async () => {
    const { wait, end } = held();
    server.take = wait;
    server.answers = [true];
    await openComments();
    await pressOn(OWN, 'Delete');
    server.read = held().wait;
    await end(breaks());
    expect(isThere(OWN)).toBe(true);
  });
});

describe('Remove from your video', () => {
  it('says that it goes for everyone, that the replies stay, and that nobody is told', async () => {
    server.answers = [true];
    await openComments({ isMine: true });
    await pressOn(THEIRS, 'Remove from your video');
    expect([server.asked[0].title, server.asked[0].message]).toEqual([
      'Remove this comment?',
      'It goes for everyone. The replies stay. Robin isn’t told.',
    ]);
    expect([server.sent, counted]).toEqual([[['remove', ASKED.uuid]], [-1, 'kept']]);
  });
});

describe('Report', () => {
  it('hides it at once with the replies under it, holds the video, and offers five reasons', async () => {
    const { wait, end } = held();
    server.report = wait;
    await openComments();
    await press('Show 2 replies');
    await pressOn(THEIRS, 'Report comment');
    expect(video.did).toEqual(['pause']);
    const reasons = [...screen.getByRole('dialog').querySelectorAll('button')].map((each) => each.textContent);
    expect(reasons.length).toBe(6);
    await press(reasons[3] ?? '');
    expect([server.sent, counted]).toEqual([[['report', ASKED.uuid, 'SPAM', null]], [-3]]);
    expect([isThere(THEIRS), isThere('Yes, right on the edge')]).toEqual([false, false]);
    await end();
    expect([counted, isThere(THEIRS)]).toEqual([[-3, 'kept'], false]);
    await press('close the report');
    expect(video.did).toEqual(['pause', 'play']);
  });

  it('brings it back when the report did not arrive', async () => {
    server.report = breaks;
    await openComments();
    await pressOn(THEIRS, 'Report comment');
    await press('Spam');
    expect([isThere(THEIRS), counted]).toEqual([true, [-3, 'taken back']]);
    expect(server.toldSentry.length).toBe(1);
  });

  it('is as good as sent for one that was gone already', async () => {
    server.report = refused('NOT_FOUND');
    await openComments();
    await pressOn(THEIRS, 'Report comment');
    await press('Spam');
    expect([isThere(THEIRS), counted]).toEqual([false, [-3, 'kept']]);
  });
});

describe('Block', () => {
  it('asks, blocks, and says so in a dialog, because the player covers a toast', async () => {
    server.answers = [true];
    await openComments();
    await pressOn(THEIRS, 'Block Robin');
    expect([server.asked[0].title, server.blocked, server.told.length]).toEqual(['Block Robin?', ['story-robin'], 1]);
  });

  it('does nothing when they think better of it', async () => {
    await openComments();
    await pressOn(THEIRS, 'Block Robin');
    expect([server.blocked, server.told]).toEqual([[], []]);
  });
});
