// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BetaLink, Climb } from '@boardsesh/shared-schema';
import { app } from './fake-app';
import { finger } from './fake-gestures';
import { list } from './fake-list';
import { resetSession, sessionPage } from './fake-session';
import { has, press, settled, startOver } from './watching';

import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { native } from '../../video-post/__tests__/fake-native';
import { openVideo, type VideosFrom, type VideoToWatch } from '../open-video';
import { VideoScreen } from '../VideoScreen';

const ON_CLIMB: VideosFrom = { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: 'Left Hand First' };
const BY_KIM: VideosFrom = { kind: 'climber', userId: 'kim', pageSize: 30 };
const OF_SESSION: VideosFrom = { kind: 'session', sessionId: 'session-1' };
const climb = { uuid: 'climb-1', name: 'Left Hand First', difficulty: '6a/V3' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const theirs = (...ids: string[]) => ids.map((id) => shownRow(row({ id })));
const link = (url: string, by: string) => ({ link: url, foreign_username: by }) as BetaLink;
const linkItem = (each: BetaLink) => ({ kind: 'link' as const, key: each.link, link: each });
const REEL = link('https://www.instagram.com/reel/1/', 'morgan');
const TIKTOK = link('https://www.tiktok.com/@kim/video/2', 'kim');
const close = vi.fn();

/** Opens the last video of a list, and swipes on. */
async function open(from: VideosFrom, videos: readonly ShownVideo[], more: Partial<VideoToWatch> = {}) {
  const video = videos[videos.length - 1];
  openVideo({ video, list: { videos, from }, ...more });
  const page = () => <VideoScreen id={video.id} onClose={() => close()} />;
  const view = render(page());
  await settled();
  const again = async () => {
    view.rerender(page());
    await settled();
  };
  await list.dragsTo(videos.length);
  return { again };
}
const end = () => screen.getByTestId('end-page').textContent;
const title = () => screen.getByTestId('end-title').getAttribute('aria-label');
const asked = (words: string) => app.done.filter((each) => each.startsWith(words)).length;

beforeEach(() => {
  startOver();
  close.mockClear();
  resetSession();
});
afterEach(cleanup);

describe('after the last video of a climb', () => {
  it('says that was all, and with one video that is the first swipe', async () => {
    await open(ON_CLIMB, theirs('one'), { climb, board });
    expect(title()).toBe('That’s every video on Left Hand First');
    expect(native.said.at(-1)).toBe('That’s every video on Left Hand First');
    // Nobody who can post and no links: only ✕ and the words, and no heading over nothing.
    const buttons = screen.getAllByRole('button', { hidden: false }).map((each) => each.textContent);
    expect(buttons.filter((each) => !each?.includes('swipe'))).toEqual(['Close', 'Previous video: end-title']);
    expect(end()).not.toContain('more on');
  });

  it.each([
    ['both', [REEL, TIKTOK], '2 more on Instagram and TikTok'],
    ['one reel', [REEL], '1 more on Instagram'],
    ['one from TikTok', [TIKTOK], '1 more on TikTok'],
  ])('has the links as cards: %s', async (_which, links, heading) => {
    app.climbList.items = links.map(linkItem);
    await open(ON_CLIMB, theirs('one'), { climb, board });
    expect(end()).toContain(heading);
    press(`@${links[0].foreign_username}`);
    expect(app.done).toEqual([`open ${links[0].link}`]);
  });

  it('says so when a link does not open', async () => {
    app.climbList.items = [linkItem(REEL)];
    app.linkOpens = false;
    await open(ON_CLIMB, theirs('one'), { climb, board });
    press('@morgan');
    await settled();
    expect(app.told).toHaveLength(1);
  });

  it('lets them add a video where they can post one, of this climb the way it hangs', async () => {
    const pick = vi.fn();
    app.posting = { pick, addLink: () => {}, showPosting: () => {} };
    await open(ON_CLIMB, theirs('one'), { climb, board });
    press('Add video');
    expect(pick).toHaveBeenCalledWith('climb-1 at 6a/V3, from the climb');
  });

  it('has no Add video when nobody knows the board, as after a notice', async () => {
    app.posting = { pick: () => {}, addLink: () => {}, showPosting: () => {} };
    await open(ON_CLIMB, theirs('one'));
    expect(has('Add video')).toBe(false);
  });

  it('does not say that was all before it knows', async () => {
    Object.assign(app.climbList, { isKnown: false });
    const { again } = await open(ON_CLIMB, theirs('one'), { climb, board });
    expect(end()).not.toContain('every video');
    Object.assign(app.climbList, { isError: true });
    await again();
    expect(title()).toBe('The rest of the videos didn’t load.');
    press('Try again');
    expect(app.done).toEqual(['the videos of kilter climb-1 again']);
  });

  it('makes room for a video that comes in while they are here', async () => {
    Object.assign(app.climbList, { isKnown: false });
    const { again } = await open(ON_CLIMB, theirs('one'), { climb, board });
    const items = theirs('one', 'two').map((video) => ({ kind: 'video' as const, key: video.id, video }));
    Object.assign(app.climbList, { isKnown: true, items });
    await again();
    expect(native.said.at(-1)).toMatch(/^Video 2 of 2, /);
  });

  it('goes back by name, and closes with ✕ but not with a pull', async () => {
    await open(ON_CLIMB, theirs('one'), { climb, board });
    finger.pullsDown(300, 2000);
    expect(close).not.toHaveBeenCalled();
    press('Previous video: end-title');
    await settled();
    expect(native.said.at(-1)).toMatch(/^Video 1 of 1, /);
  });
});

describe('after the last video of a climber', () => {
  it.each([
    ['somebody', row(), 'That’s all of Kim’s videos'],
    [
      'somebody without a name',
      row({ climber: { id: 'x', displayName: '', avatarUrl: null } }),
      'That’s all of their videos',
    ],
    ['their own', myRow(), 'That’s all of your videos'],
  ])('says whose they were: %s', async (_whose, video, words) => {
    app.posting = { pick: () => {}, addLink: () => {}, showPosting: () => {} };
    await open(BY_KIM, [shownRow(video)]);
    expect([title(), has('Add video')]).toEqual([words, false]);
  });

  it('asks for the next page once with two videos to go, and again only at the next end', async () => {
    const rows = (count: number) => Array.from({ length: count }, (_, index) => row({ id: `video-${index + 1}` }));
    Object.assign(app.climberList, { rows: rows(5), hasMore: true });
    openVideo({ video: shownRow(row()), list: { videos: rows(5).map(shownRow), from: BY_KIM } });
    const page = () => <VideoScreen id="video-1" onClose={() => close()} />;
    const { rerender } = render(page());
    await settled();
    const pages = async () => {
      rerender(page());
      await settled();
      return asked('more of kim, 30');
    };
    await list.dragsTo(2);
    expect(await pages()).toBe(0);
    await list.dragsTo(3);
    expect(await pages()).toBe(1);
    // Under way. Swiping on does not ask twice.
    app.climberList.isLoadingMore = true;
    await list.dragsTo(4);
    expect(await pages()).toBe(1);
    Object.assign(app.climberList, { rows: rows(10), isLoadingMore: false });
    expect([await pages(), list.count()]).toEqual([1, 11]);
    await list.dragsTo(8);
    expect(await pages()).toBe(2);
    // A page of videos that are not for them has nothing new in it, so they are still at the end.
    app.climberList.isLoadingMore = true;
    await pages();
    app.climberList.isLoadingMore = false;
    expect(await pages()).toBe(3);
  });

  it('offers to try again when the next page did not come', async () => {
    Object.assign(app.climberList, { isError: true });
    await open(BY_KIM, theirs('one'));
    press('Try again');
    expect(app.done).toEqual(['the videos of kim again']);
  });
});

describe('after the last video of a session', () => {
  it('says that was all, and has the ones that came since the page was opened', async () => {
    sessionPage.data = { videos: [row({ id: 'one' }), row({ id: 'two' })] };
    await open(OF_SESSION, theirs('one'));
    expect(native.said.at(-1)).toMatch(/^Video 2 of 2, /);
    await list.dragsTo(2);
    expect(title()).toBe('That’s every video from this session');
    expect(has('Add video')).toBe(false);
  });

  it('does not say so before the page is there, and offers to try again when it did not come', async () => {
    const { again } = await open(OF_SESSION, theirs('one'));
    expect(end()).not.toContain('every video');
    // From the session screen, which does not ask for them.
    sessionPage.data = {};
    await again();
    expect(end()).not.toContain('every video');
    sessionPage.isError = true;
    await again();
    expect(title()).toBe('The rest of the videos didn’t load.');
    press('Try again');
    expect(app.done).toEqual(['the videos of session-1 again']);
  });
});
