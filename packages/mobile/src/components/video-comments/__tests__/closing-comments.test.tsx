// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  breaks,
  counted,
  field,
  has,
  held,
  openComments,
  panel,
  press,
  pressOn,
  refused,
  resetComments,
  server,
  settled,
  types,
  video,
} from './comments-harness';

import { ANSWERS, COMMENTS } from '../../../dev/fixtures/comments';

const OPEN = 'open the comments';
const said = () => screen.queryByRole('alert')?.textContent ?? null;
const redraw = async () => {
  act(() => video.redraw());
  await settled();
};
const tap = async (name: string) => {
  await press(name);
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));
};

beforeEach(() => {
  resetComments();
  server.comments = COMMENTS;
  server.replies = ANSWERS;
});
afterEach(cleanup);

describe('comments that close while one is being sent', () => {
  it('keep nothing of what went up, so it can’t go up twice', async () => {
    const { wait, end } = held();
    server.write = wait;
    await openComments();
    await pressOn('Is the left foot', 'Reply, Robin');
    await types('Once');
    await press('Post');
    await press('Close');
    await end();
    await press(OPEN);
    expect([field().value, has('Stop replying')]).toEqual(['', false]);
    await press('Post');
    expect([server.written.length, counted]).toEqual([1, [1, 'kept']]);
  });

  it('are still sending when they open again', async () => {
    const { wait, end } = held();
    server.write = wait;
    await openComments();
    await types('Once');
    await press('Post');
    await press('Close');
    await press(OPEN);
    await press('Post');
    await end();
    expect([server.written.length, field().value]).toEqual([1, '']);
  });

  it('say why it was refused when they open again, with the words', async () => {
    const { wait, end } = held();
    server.write = wait;
    await openComments();
    await types('My words');
    await press('Post');
    await press('Close');
    await end(refused('COMMENT_WORDS_REFUSED')());
    await press(OPEN);
    expect([said(), field().value]).toEqual(['This can’t be posted. Change the words and try again.', 'My words']);
  });

  it('ask for the rules when they open again, and not over the video', async () => {
    const { wait, end } = held();
    server.write = wait;
    await openComments();
    await types('My words');
    await press('Post');
    await press('Close');
    await end(refused('CLIMB_VIDEO_RULES')());
    expect(server.sent).toEqual([]);
    await press(OPEN);
    expect(server.sent).toEqual([['rules', 'comment']]);
  });
});

describe('what they type while the last one is on its way', () => {
  it.each([
    ['After it', 'First. And second', 'And second'],
    ['Something else', 'Second', 'Second'],
  ])('stays: %s', async (_what, typed, left) => {
    const { wait, end } = held();
    server.write = wait;
    await openComments();
    await types('First.');
    await press('Post');
    await types(typed);
    await end();
    expect([field().value, document.activeElement === field()]).toEqual([left, true]);
  });
});

describe('a video that goes while its comments are open', () => {
  it.each<[string, () => void]>([
    ['is gone', () => void (video.isThere = false)],
    ['has its comments switched off', () => void (server.commentsOpen = false)],
    ['is no longer in front of them', () => void (video.isActive = false)],
  ])('%s: takes them along, and doesn’t bring them back', async (_what, happens) => {
    await openComments();
    happens();
    await redraw();
    expect(panel()).toBeNull();
    Object.assign(video, { isThere: true, isActive: true });
    server.commentsOpen = true;
    await redraw();
    expect([panel(), has(OPEN)]).toEqual([null, true]);
  });

  it('closes the rules too', async () => {
    server.write = refused('CLIMB_VIDEO_RULES');
    await openComments();
    await types('My words');
    await press('Post');
    expect(screen.queryByTestId('rules')).not.toBeNull();
    video.isThere = false;
    await redraw();
    expect(screen.queryByTestId('rules')).toBeNull();
  });
});

describe('the video under comments at 90%', () => {
  it('waits, because nobody can see it, and goes on at half height', async () => {
    await openComments();
    await press('swipe up on comments-handle');
    expect(video.did).toEqual(['pause']);
    await press('swipe down on comments-handle');
    expect(video.did).toEqual(['pause', 'play']);
  });

  it('comes back for a time they tap, and stays there', async () => {
    await openComments();
    await press('swipe up on comments-handle');
    await press('0:12', 'link');
    expect([screen.getByTestId('comments-handle').dataset.value, video.phase, video.at]).toEqual([
      'Half the screen',
      'paused',
      12,
    ]);
  });
});

describe('a screen reader', () => {
  it('goes on from the button that opened them', async () => {
    server.screenReader = true;
    await openComments();
    await tap('Close');
    expect(server.focused.at(-1)).toBe(OPEN);
  });

  it('is not sent anywhere for somebody without one', async () => {
    await openComments();
    await tap('Close');
    expect(server.focused).toEqual([]);
  });
});

it('keeps the words when it fails with the comments closed', async () => {
  server.write = breaks;
  await openComments();
  await types('My words');
  await press('Post');
  await press('Close');
  await press(OPEN);
  expect(field().value).toBe('My words');
});
