// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from './fake-app';
import { finger } from './fake-gestures';
import { list } from './fake-list';
import { AWAY, has, pickSpeed, player, plays, press, settled, startOver, STREAM, watch, words } from './watching';

import { takenDown } from '../../../dev/fixtures/videos';
import { myRow, post, row, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { shownPost, shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { videoLikes } from '../../../lib/climb-videos/video-likes';
import { reports } from '../../video-compare/__tests__/fake-video';
import { native, styleOf } from '../../video-post/__tests__/fake-native';
import { openVideo } from '../open-video';
import { VideoScreen } from '../VideoScreen';

const withLikes = (likeCount: number, viewerLiked = false) => shownRow(row({ likeCount, viewerLiked }));
const heart = () => screen.queryByTestId('like-burst');
const isPlaying = () => player().playing;
/** The words under the buttons on the rail, from the top. */
const rail = () => screen.getByTestId('page-words').lastElementChild?.textContent;

beforeEach(() => {
  startOver();
  goneVideos.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the heart on the rail', () => {
  it('is the first button, with a word until there is something to count', async () => {
    app.compare = () => {};
    await watch();
    expect([rail(), has('Like, 0 likes'), has('Compare')]).toEqual(['LikeCompare', true, true]);
  });

  it('counts short, and tells a screen reader the whole number and whose turn it is', async () => {
    await watch(withLikes(1234));
    expect([rail(), has('Like, 1234 likes')]).toEqual(['1.2k', true]);
    press('Like, 1234 likes');
    expect(has('Remove like, 1235 likes')).toBe(true);
    const button = screen.getByRole('button', { name: 'Remove like, 1235 likes' });
    expect(button.getAttribute('aria-selected')).toBe('true');
  });

  it('likes with the app’s own vote, and takes it back', async () => {
    app.vote = async (wantVoted) => ({ userVote: wantVoted ? 1 : null, upvotes: wantVoted ? 13 : 12 });
    await watch(withLikes(12));
    press('Like, 12 likes');
    await settled();
    expect(app.votedOn).toEqual({ entityType: 'climb_video', entityId: 'video-1', value: 1 });
    press('Remove like, 13 likes');
    await settled();
    expect([has('Like, 12 likes'), app.votes, app.haptics]).toEqual([true, [true, false], 2]);
  });

  it('goes back when it did not save, says so, and asks the server how it is', async () => {
    app.vote = async () => {
      throw new Error('no');
    };
    await watch(withLikes(12));
    press('Like, 12 likes');
    expect(has('Remove like, 13 likes')).toBe(true);
    await settled();
    expect([has('Like, 12 likes'), app.told]).toEqual([true, ['That didn’t save. Try again.']]);
    expect(app.refreshed).toEqual(['climbVideos', 'userVideos', 'climbVideoFeed', 'climbVideoCounts']);
  });

  it('asks the server too, and says nothing, when only the like they took back failed', async () => {
    app.vote = async (wantVoted) => {
      if (wantVoted) {
        throw new Error('no');
      }
      return { userVote: null, upvotes: 12 };
    };
    await watch(withLikes(12));
    press('Like, 12 likes');
    press('Remove like, 13 likes');
    await settled();
    expect([app.votes, has('Like, 12 likes'), app.told]).toEqual([[true, false], true, []]);
    expect(app.refreshed).toEqual(['climbVideos', 'userVideos', 'climbVideoFeed', 'climbVideoCounts']);
  });

  it('says nothing about it any more once the player is closed', async () => {
    let fail = () => {};
    app.vote = () => new Promise((_resolve, reject) => (fail = () => reject(new Error('no'))));
    const { unmount } = await watch(withLikes(12));
    press('Like, 12 likes');
    unmount();
    fail();
    await settled();
    expect([app.told, videoLikes.get('video-1')]).toEqual([[], { liked: false, count: 12 }]);
  });

  it('sends one request at a time, and the last wish wins', async () => {
    const answers: (() => void)[] = [];
    app.vote = (wantVoted) =>
      new Promise((resolve) =>
        answers.push(() => resolve({ userVote: wantVoted ? 1 : null, upvotes: wantVoted ? 13 : 12 })),
      );
    await watch(withLikes(12));
    press('Like, 12 likes');
    press('Remove like, 13 likes');
    press('Like, 12 likes');
    press('Remove like, 13 likes');
    expect([app.votes, has('Like, 12 likes')]).toEqual([[true], true]);
    await act(async () => answers[0]());
    expect([app.votes, has('Like, 12 likes')]).toEqual([[true, false], true]);
    await act(async () => answers[1]());
    expect([app.votes, has('Like, 12 likes')]).toEqual([[true, false], true]);
  });
});

describe('who can’t like it', () => {
  const likes = () => screen.queryAllByRole('button', { name: /^(Like|Remove like)/ }).length;

  it.each<[string, ShownVideo]>([
    ['is still going up', shownPost(post({ status: UPLOADING }))],
    ['is being prepared', shownRow(myRow({ state: 'PROCESSING' }))],
    ['is hidden while we check it', { ...shownRow(myRow()), stage: takenDown('CHECKING') }],
    ['was taken down', { ...shownRow(myRow()), stage: takenDown('ABUSE') }],
  ])('leaves the heart off one of their own that %s, and two taps are two taps', async (_what, video) => {
    await watch(video);
    expect(likes()).toBe(0);
    finger.tapsTwice();
    expect([app.votes, heart(), app.haptics]).toEqual([[], null, 0]);
  });

  it('is not the climber of a live one', async () => {
    await watch(shownRow(myRow({ likeCount: 3 })));
    press('Like, 3 likes');
    expect(app.votes).toEqual([true]);
  });

  it('is an admin who is looking at a report', async () => {
    await watch(shownRow(row()), { review: {} as never });
    expect(likes()).toBe(0);
  });

  it('is told so without a signal, with no like that isn’t there', async () => {
    app.isOffline = true;
    await watch(withLikes(12));
    await plays();
    press('Like, 12 likes');
    finger.tapsTwice();
    await settled();
    expect([app.votes, heart(), has('Like, 12 likes'), isPlaying()]).toEqual([[], null, true, true]);
    expect(app.told).toEqual(Array(2).fill('You’re offline. A like needs signal.'));
  });

  it('signs in first', async () => {
    app.isSignedIn = false;
    await watch(withLikes(12));
    press('Like, 12 likes');
    await settled();
    expect([app.pushed.at(-1), app.votes]).toEqual(['/auth/login', []]);
  });
});

describe('two taps on the video', () => {
  it('like it, with a heart where the finger was and the video as it was', async () => {
    await watch(withLikes(12));
    await plays();
    finger.taps();
    // The first of them is a tap like any other, and waits for nothing.
    expect([isPlaying(), heart(), app.votes]).toEqual([false, null, []]);
    finger.tapsAgain(350, { x: 100, y: 200 });
    expect([isPlaying(), app.votes, app.haptics]).toEqual([true, [true], 1]);
    expect(has('Remove like, 13 likes')).toBe(true);
    // The video starts under the clock, 47 points down.
    const { width, height, left, top } = styleOf(heart()?.firstElementChild ?? null);
    expect([Number(left) + Number(width) / 2, Number(top) + Number(height) / 2]).toEqual([100, 247]);
    await settled();
  });

  it('put the heart in the same place where the page starts under the clock', async () => {
    native.window = { width: 800, height: 600 };
    await watch();
    await plays();
    finger.tapsTwice({ x: 100, y: 200 });
    const { top, height } = styleOf(heart()?.firstElementChild ?? null);
    // The finger is told from under the clock, 47 points down, and the heart is placed from the very top.
    expect(Number(top) + Number(height) / 2).toBe(247);
    await settled();
  });

  it('leave a paused video paused', async () => {
    await watch();
    await plays();
    finger.taps();
    expect(isPlaying()).toBe(false);
    finger.tapsTwice();
    expect([isPlaying(), app.votes]).toEqual([false, [true]]);
  });

  it('leave it playing just before the end too', async () => {
    await watch();
    await plays();
    reports(STREAM, 19.91);
    finger.tapsTwice();
    await settled();
    expect([isPlaying(), app.votes]).toEqual([true, [true]]);
  });

  it('are two taps when they are further apart', async () => {
    await watch();
    await plays();
    finger.taps();
    finger.tapsAgain(351);
    expect([isPlaying(), app.votes, heart()]).toEqual([true, [], null]);
  });

  it('never take a like back, and give a heart all the same', async () => {
    await watch(withLikes(13, true));
    await plays();
    finger.tapsTwice();
    expect([heart() !== null, app.votes, has('Remove like, 13 likes'), isPlaying()]).toEqual([true, [], true, true]);
  });

  it('go on with every quick tap after them', async () => {
    await watch();
    await plays();
    finger.tapsTwice();
    finger.tapsAgain(200);
    finger.tapsAgain(200);
    expect([isPlaying(), app.votes, app.haptics]).toEqual([true, [true], 3]);
  });

  it('work in slow motion, where the rail is away', async () => {
    await watch();
    await plays();
    pickSpeed('Half speed');
    finger.tapsTwice();
    expect([words(), app.votes, heart() !== null, player().playbackRate]).toEqual([AWAY, [true], true, 0.5]);
  });

  it('are none with a hold or a drag between them, or instead of the second one', async () => {
    await watch();
    await plays();
    finger.taps();
    finger.holds();
    finger.letsGo();
    finger.taps();
    finger.startsToDrag();
    finger.endsDrag(0);
    // As soon after the first as a second tap could be.
    finger.tapsAgain(200);
    expect([app.votes, heart()]).toEqual([[], null]);
  });

  it('are none when a swipe takes the second finger', async () => {
    await watch();
    await plays();
    finger.taps();
    finger.goesUpOrDown();
    finger.isUpAgain(-200);
    expect([app.votes, heart(), isPlaying()]).toEqual([[], null, false]);
  });

  it('show the heart for a moment, and only fade it with Reduce Motion', async () => {
    vi.useFakeTimers();
    app.reduceMotion = true;
    await watch();
    await plays();
    finger.tapsTwice();
    expect(styleOf(heart()?.firstElementChild ?? null).transform).toEqual([{ scale: 1 }]);
    act(() => void vi.advanceTimersByTime(700));
    expect(heart()).toBeNull();
  });
});

describe('the same video in another place', () => {
  const videos = Array.from({ length: 5 }, (_, index) => shownRow(row({ id: `video-${index}`, likeCount: 12 })));
  const open = async () => {
    openVideo({ video: videos[0], list: { videos, from: { kind: 'climber', userId: 'kim' } } });
    const view = render(<VideoScreen id="video-0" onClose={() => {}} />);
    await settled();
    return view;
  };
  const isLikedOn = (index: number) =>
    within(screen.getByTestId(`page ${index}`)).queryByRole('button', { name: 'Remove like, 13 likes' }) !== null;
  beforeEach(() => {
    app.vote = async () => ({ userVote: 1, upvotes: 13 });
  });

  it('is liked when its page comes back, and when the old list opens it again', async () => {
    const { unmount } = await open();
    act(() => within(screen.getByTestId('page 0')).getByRole('button', { name: 'Like, 12 likes' }).click());
    await settled();
    for (const index of [1, 2, 3]) {
      await list.dragsTo(index);
    }
    expect(screen.queryByTestId('page 0')).toBeNull();
    for (const index of [2, 1, 0]) {
      await list.dragsTo(index);
    }
    expect([isLikedOn(0), isLikedOn(1), app.votes]).toEqual([true, false, [true]]);
    unmount();
    await open();
    expect(isLikedOn(0)).toBe(true);
  });

  it('draws only the page it is on again', async () => {
    await open();
    app.drawn.length = 0;
    act(() => within(screen.getByTestId('page 0')).getByRole('button', { name: 'Like, 12 likes' }).click());
    await settled();
    expect(new Set(app.drawn)).toEqual(new Set(['video-0']));
  });
});
