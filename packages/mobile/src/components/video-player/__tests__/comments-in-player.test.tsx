// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { app } from './fake-app';
import { finger } from './fake-gestures';
import { list } from './fake-list';
import { AWAY, has, player, plays, press, settled, SHOWN, startOver, watch, words } from './watching';

import { takenDown } from '../../../dev/fixtures/videos';
import { myRow, post, row, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import { shownPost, shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { videoCommentCounts } from '../../../lib/climb-videos/video-comment-counts';

const rail = () => screen.getByTestId('page-words').lastElementChild?.textContent;
const panel = () => screen.queryByRole('region');
const withComments = (commentCount: number) => shownRow(row({ commentCount }));

beforeEach(() => {
  startOver();
  videoCommentCounts.clear();
  app.commentsOpen = true;
});
afterEach(cleanup);

describe('the button for comments', () => {
  it('is under the heart, with a word until there is something to count', async () => {
    app.compare = () => {};
    await watch();
    expect([rail(), has('Comments')]).toEqual(['LikeCommentsCompare', true]);
  });

  it('counts short, and tells a screen reader the whole number', async () => {
    await watch(withComments(1234));
    expect([rail(), has('1234 comments')]).toEqual(['Like1.2k', true]);
  });

  it('follows a list that comes in while they watch', async () => {
    await watch(withComments(3));
    act(() => videoCommentCounts.hear([{ id: 'video-1', commentCount: 9 }], videoCommentCounts.now()));
    expect(has('9 comments')).toBe(true);
  });

  it('is not there while comments are not open to them', async () => {
    app.commentsOpen = false;
    await watch(withComments(3));
    expect(rail()).toBe('Like');
  });

  it.each<[string, ShownVideo]>([
    ['is still going up', shownPost(post({ status: UPLOADING }))],
    ['is being prepared', shownRow(myRow({ state: 'PROCESSING' }))],
    ['is hidden while we check it', { ...shownRow(myRow()), stage: takenDown('CHECKING') }],
    ['was taken down', { ...shownRow(myRow()), stage: takenDown('ABUSE') }],
  ])('is not there on one of their own that %s', async (_what, video) => {
    await watch(video);
    expect(rail()).not.toContain('Comments');
  });

  it('is there on one of their own that everybody can watch', async () => {
    await watch(shownRow(myRow()));
    press('Comments');
    expect(panel()?.getAttribute('aria-label')).toBe('Comments on video-1, theirs');
  });

  it('is not there for an admin who is looking at a report', async () => {
    await watch(withComments(3), { review: {} as never });
    expect(rail()).toBe('');
  });
});

describe('coming from a notice about a comment', () => {
  const commentsAt = { commentUuid: 'comment-1', parentCommentUuid: null };

  it('opens the comments at that comment, without a tap', async () => {
    await watch(withComments(3), { commentsAt });
    expect(panel()?.dataset.at).toBe('comment-1');
  });

  it('does not open them again when they swipe back to it, nor on another video', async () => {
    const first = withComments(3);
    const videos = [first, ...['two', 'three', 'four'].map((id) => ({ ...first, id }))];
    const from = { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: null } as const;
    await watch(first, { commentsAt, list: { videos, from } });
    expect(screen.getAllByRole('region', { hidden: true })).toHaveLength(1);
    press('close the comments');
    // Far enough for its page to go.
    await list.dragsTo(3);
    expect(panel()).toBeNull();
    await list.dragsTo(0);
    expect(panel()).toBeNull();
  });

  it('has nothing to open on a video that nobody else can watch', async () => {
    await watch({ ...shownRow(myRow()), stage: takenDown('ABUSE') }, { commentsAt });
    expect(panel()).toBeNull();
  });
});

describe('a video with its comments open', () => {
  const open = async () => {
    await watch(withComments(3));
    await plays();
    press('3 comments');
  };

  it('keeps playing, with everything of its own out of the way', async () => {
    await open();
    expect(panel()).not.toBeNull();
    expect([player().playing, words(), has('Close'), has('Half speed'), screen.queryByTestId('scrubber')]).toEqual([
      true,
      AWAY,
      false,
      false,
      null,
    ]);
    press('close the comments');
    expect([panel(), player().playing, words(), has('Close'), has('Half speed')]).toEqual([
      null,
      true,
      SHOWN,
      true,
      true,
    ]);
  });

  it('can’t be swiped away, and two taps give no heart', async () => {
    await open();
    expect(finger.listening('swipe')).toBe(0);
    finger.tapsTwice();
    await settled();
    expect([app.votes, screen.queryByTestId('like-burst')]).toEqual([[], null]);
    press('close the comments');
    expect(finger.listening('swipe')).toBe(1);
  });

  it('closes them when the video is no longer theirs to see', async () => {
    await open();
    app.isReported = true;
    // Anything that draws the page again.
    press('one more comment');
    expect([panel(), has('4 comments')]).toEqual([null, false]);
  });

  it('counts at once, and back when it did not save', async () => {
    await open();
    press('one more comment');
    press('one that fails');
    press('close the comments');
    expect(has('4 comments')).toBe(true);
  });

  it('goes to whoever wrote something, and closes the player for that', async () => {
    await open();
    press('face in the comments');
    await settled();
    expect(app.pushed.at(-1)).toEqual({ pathname: '/users/[userId]', params: { userId: 'user-3' } });
  });
});
