// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BetaLink, Climb } from '@boardsesh/shared-schema';
import { app, resetApp } from './fake-app';
import { finger } from './fake-gestures';
import './player-harness';

import { HOME_WALL, NAMED_BOARD } from '../../../dev/fixtures/videos';
import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos, linkId } from '../../../lib/climb-videos/gone-videos';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { appGoes, native, resetNative } from '../../video-post/__tests__/fake-native';
import { openVideo, videoToWatch, type VideoToWatch } from '../open-video';
import { VideoScreen } from '../VideoScreen';

const MINUTE = 60_000;
const STREAM = '.m3u8';
const climb = { uuid: 'climb-1', name: 'Floats Your Boat', difficulty: '6a/V3' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const closed = vi.fn();
const settled = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const buttons = () =>
  screen.getAllByRole('button').flatMap((each) => (each.getAttribute('aria-label') ?? each.textContent) || []);
/** Says the time under the line, as it does while the video is paused. */
const isStill = () => screen.getByTestId('scrubber').dataset.times === 'true';
const text = () => document.body.textContent ?? '';

async function watch(changes: Partial<ClimbVideo> = {}, from: Partial<VideoToWatch> = { climb, board }) {
  openVideo({ video: shownRow(row(changes)), ...from });
  const view = render(<VideoScreen id="video-1" onClose={closed} />);
  await settled();
  return { ...view, again: () => view.rerender(<VideoScreen id="video-1" onClose={() => closed()} />) };
}
/** It loads, and its first frame is there. */
async function plays() {
  becomes(STREAM, 'readyToPlay', 12);
  await settled();
  // The frame it was told to go to.
  reports(STREAM, newest(STREAM).currentTime);
  fireEvent.scroll(screen.getByTestId('frames'));
}

beforeEach(() => {
  vi.useFakeTimers();
  resetApp();
  goneVideos.clear();
  resetNative();
  players.length = 0;
  closed.mockClear();
  app.links = async () => ({
    hlsUrl: `https://videos/${app.linksAsked}.m3u8`,
    mp4Url: 'https://videos/one.mp4',
    posterUrl: '',
    expiresAt: new Date(Date.now() + 90 * MINUTE).toISOString(),
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("someone else's video", () => {
  it('streams, starts by itself and is silent until they ask', async () => {
    await watch();
    expect(newest(STREAM).source).toEqual({ uri: 'https://videos/1.m3u8', contentType: 'hls', useCaching: false });
    expect(newest(STREAM).playing).toBe(false);
    await plays();
    expect(newest(STREAM)).toMatchObject({ playing: true, muted: true, audioMixingMode: 'mixWithOthers' });
    press('Turn sound on');
    expect(newest(STREAM)).toMatchObject({ playing: true, muted: false, audioMixingMode: 'duckOthers' });
    press('Turn sound off');
    expect(newest(STREAM).muted).toBe(true);
  });

  it('says which climb and whose, and offers what can be done with it', async () => {
    app.compare = vi.fn();
    await watch({ angle: 25 }, { climb, board, leaveClimb: () => {} });
    await plays();
    expect(buttons()).toContain('Floats Your Boat, V3 · 25°');
    expect(text()).toContain('Kilter');
    expect(screen.getByLabelText('Video by Kim')).toBeTruthy();
    expect(buttons().slice(0, 4)).toEqual(['Close', 'Turn sound on', 'Kim’s profile', 'Share link']);
    press('Compare');
    expect(app.compare).toHaveBeenCalledTimes(1);
    for (const own of ['Share to Reels', 'Save video', 'Delete']) {
      expect(screen.queryByRole('button', { name: own })).toBeNull();
    }
  });

  it('has no button for sound when there is none', async () => {
    await watch({ hasAudio: false });
    await plays();
    expect(buttons()).not.toContain('Turn sound on');
  });

  it('shows its picture until the first frame is there, and nothing of it in a replay', async () => {
    await watch();
    expect(screen.getByTestId('masked').contains(screen.getByTestId('still'))).toBe(true);
    expect(screen.getByLabelText('Getting the video ready')).toBeTruthy();
    await plays();
    expect(screen.queryByTestId('still')).toBeNull();
    expect(screen.queryByLabelText('Getting the video ready')).toBeNull();
    expect(screen.getByTestId('masked').contains(screen.getByTestId('frames'))).toBe(true);
    // Behind the video it stays, and that is the video's own picture too.
    expect(screen.getByTestId('masked').contains(screen.getByTestId('behind'))).toBe(true);
  });

  it('goes on by itself after a wait for the network, however long it was', async () => {
    await watch();
    await plays();
    const stream = newest(STREAM);
    const goes = (status: string, playing: boolean) =>
      act(() => {
        Object.assign(stream, { status, playing });
        stream.emit('statusChange');
        stream.emit('playingChange');
      });
    goes('loading', false);
    await pass(3_000);
    expect(isStill()).toBe(false);
    goes('readyToPlay', true);
    await pass(3_000);
    expect(isStill()).toBe(false);
    // One that stands still without loading was stopped, by a call or by headphones that came out.
    goes('readyToPlay', false);
    await pass(3_000);
    await pass(400);
    expect(isStill()).toBe(true);
  });

  it('only shows a spinner for a pause that lasts', async () => {
    await watch();
    await plays();
    const spinner = () => screen.queryByLabelText('Getting the video ready');
    act(() => {
      Object.assign(newest(STREAM), { status: 'loading' }).emit('statusChange');
    });
    await pass(200);
    expect(spinner()).toBeNull();
    await pass(400);
    expect(spinner()).toBeTruthy();
    becomes(STREAM, 'readyToPlay', 12);
    expect(spinner()).toBeNull();
  });
});

describe('links that run out', () => {
  it('are replaced where the video is, still playing, at the speed it had', async () => {
    await watch();
    await plays();
    press('Turn sound on');
    press('Speed');
    press('Half speed');
    reports(STREAM, 3, 5);
    await pass(89 * MINUTE);
    expect(app.linksAsked).toBe(2);
    await plays();
    expect(newest('2.m3u8')).toMatchObject({ currentTime: 5, playing: true, playbackRate: 0.5, muted: false });
    expect(players.filter(({ heard }) => heard)).toHaveLength(1);
  });

  it('leave a paused video paused', async () => {
    await watch();
    await plays();
    reports(STREAM, 4);
    finger.taps();
    await pass(89 * MINUTE);
    await plays();
    expect(newest('2.m3u8')).toMatchObject({ currentTime: 4, playing: false });
  });

  it('are replaced as well when the video stopped on them', async () => {
    await watch();
    await plays();
    reports(STREAM, 6);
    await pass(5 * MINUTE);
    becomes(STREAM, 'error');
    await settled();
    await plays();
    expect(newest('2.m3u8')).toMatchObject({ currentTime: 6, playing: true });
  });
});

describe('a video that does not come', () => {
  it('can be tried again', async () => {
    const works = app.links;
    app.links = async () => {
      throw new Error('Network request failed');
    };
    await watch();
    expect(text()).toContain('The video didn’t load.');
    expect(native.said).toEqual(['The video didn’t load.']);
    press('Try again');
    await settled();
    // Said again for every try that ends the same way.
    expect(native.said).toHaveLength(2);
    app.links = works;
    press('Try again');
    await settled();
    await plays();
    expect(newest(STREAM).playing).toBe(true);
    expect(native.said).toHaveLength(2);
  });

  it('can be tried again when this phone could not play it', async () => {
    await watch();
    becomes(STREAM, 'error');
    await settled();
    expect(text()).toContain('The video didn’t load.');
    press('Try again');
    await settled();
    expect(app.linksAsked).toBe(2);
  });

  it('is gone when the server says so, with nothing left to do with the video but close', async () => {
    app.compare = () => {};
    app.links = async () => {
      throw Object.assign(new Error('no'), {
        response: { status: 200, errors: [{ message: 'no', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } }] },
      });
    };
    await watch();
    expect(text()).toContain('This video isn’t available any more.');
    expect(native.said).toEqual(['This video isn’t available any more.']);
    expect(buttons()).toEqual(['Close', 'Follow', 'Floats Your Boat, V3 · 40°']);
  });
});

describe('leaving the player', () => {
  it('stops for the screen on top, and stands still where it was after it', async () => {
    const { again } = await watch();
    await plays();
    reports(STREAM, 7);
    app.focused = false;
    again();
    expect(players.some(({ heard }) => heard)).toBe(false);
    expect(screen.getByTestId('scrubber').textContent).toContain('7 of');
    app.focused = true;
    again();
    await plays();
    expect(newest(STREAM)).toMatchObject({ currentTime: 7, playing: false });
    press('double tap: watch-stage');
    expect(newest(STREAM).playing).toBe(true);
  });

  it('pauses with the app, and carries on by hand', async () => {
    await watch();
    await plays();
    reports(STREAM, 2);
    appGoes('background');
    expect(newest(STREAM).playing).toBe(false);
    appGoes('active');
    await pass(2_000);
    expect(newest(STREAM)).toMatchObject({ playing: false, currentTime: 2 });
  });

  it('gets a new player when the system took the video away', async () => {
    await watch();
    await plays();
    reports(STREAM, 8);
    appGoes('background');
    becomes(STREAM, 'error');
    const before = players.length;
    appGoes('active');
    await pass(2_000);
    expect(players).toHaveLength(before + 1);
    await plays();
    expect(newest(STREAM)).toMatchObject({ currentTime: 8, playing: false });
  });

  it('closes for the next account', async () => {
    const { again } = await watch();
    app.account = 2;
    again();
    expect(closed).toHaveBeenCalled();
  });

  it('forgets what was open, so an old address is only a link', async () => {
    const { unmount } = await watch();
    expect(videoToWatch('video-1')).not.toBeNull();
    unmount();
    expect(videoToWatch('video-1')).toBeNull();
    // Not a video id, so nothing is asked: the same words as for a video that is gone.
    render(<VideoScreen id="video-1" onClose={closed} />);
    expect(screen.getByRole('region', { name: 'This video isn’t available' })).toBeTruthy();
    expect([closed.mock.calls.length, app.linkedAsked]).toEqual([0, []]);
    render(<VideoScreen id={undefined} onClose={closed} />);
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe('where it was filmed', () => {
  const GYM = { pathname: '/gyms/[gym]', params: { gym: NAMED_BOARD.gymUuid } };

  it('opens the gym once the player is out of the way', async () => {
    app.dismissed = 'aborted';
    await watch({ board: NAMED_BOARD });
    // The video itself was a push as well.
    app.pushed = [];
    expect(text()).toContain('Kilter Fullride · Blochaus');
    press('Open Blochaus');
    await settled();
    expect(app.pushed).toEqual([]);
    app.dismissed = 'dismissed';
    press('Open Blochaus');
    await settled();
    expect(app.pushed).toEqual([GYM]);
  });

  it('leaves the push to the climb it was opened from, whose own player has to close first', async () => {
    const leaveClimb = vi.fn<(push: () => void) => void>();
    app.dismissed = 'aborted';
    await watch({ board: NAMED_BOARD }, { climb, board, leaveClimb });
    app.pushed = [];
    press('Open Blochaus');
    await settled();
    expect(leaveClimb).not.toHaveBeenCalled();
    app.dismissed = 'dismissed';
    press('Open Blochaus');
    await settled();
    expect([leaveClimb.mock.calls.length, app.pushed]).toEqual([1, []]);
    leaveClimb.mock.calls[0]?.[0]();
    expect(app.pushed).toEqual([GYM]);
  });

  it.each([
    ['no board', null],
    ['a board without a gym', HOME_WALL],
    ['a gym without a name', { ...NAMED_BOARD, gymName: ' ' }],
  ])('has nothing to open for %s', async (_what, filmedOn) => {
    await watch({ board: filmedOn });
    expect(buttons().filter((name) => name.startsWith('Open'))).toEqual([]);
  });

  it('keeps an admin on the report', async () => {
    const askForLinks = async (id: string) => (await app.links(id)) as never;
    await watch({ board: NAMED_BOARD }, { climb, board, review: { askForLinks } });
    expect(text()).toContain('Kilter Fullride · Blochaus');
    expect(screen.queryByRole('button', { name: 'Open Blochaus' })).toBeNull();
  });
});

describe('the menu', () => {
  const REEL = 'https://www.instagram.com/reel/Mine/';
  const TIKTOK = 'https://www.tiktok.com/@kim/video/7312345678901234567';
  const linkOn = (link: string, tick_uuid: string | null) => ({ climb_uuid: 'climb-1', link, tick_uuid }) as BetaLink;

  it('opens the links that have no card because of this video, wherever it was opened from', async () => {
    await watch({ linksElsewhere: [REEL, TIKTOK] }, {});
    press('Open on Instagram');
    press('Open on TikTok');
    await settled();
    expect(app.done).toEqual([`open ${REEL}`, `open ${TIKTOK}`]);
    expect(native.said).toEqual([]);
  });

  it('has nothing to open elsewhere for a video that no link is folded into', async () => {
    app.knownLinks = [linkOn(REEL, null), linkOn(TIKTOK, 'log-2')];
    await watch({ logUuid: 'log-1', linksElsewhere: [] });
    expect(buttons()).toContain('Share link');
    expect(buttons().filter((label) => /^Open on|Instagram|TikTok/.test(label))).toEqual([]);
  });

  it('says so when Instagram does not open', async () => {
    app.linkOpens = false;
    await watch({ linksElsewhere: [REEL] });
    press('Open on Instagram');
    await settled();
    expect(app.told).toHaveLength(1);
  });

  it('does not have one they reported, on whichever screen that was', async () => {
    goneVideos.hide([linkId({ climb_uuid: 'climb-1', link: REEL })]);
    await watch({ linksElsewhere: [REEL, TIKTOK] });
    expect(buttons().filter((label) => label.startsWith('Open on'))).toEqual(['Open on TikTok']);
  });

  it('does not have one that was deleted after this video came in', async () => {
    app.knownLinks = [linkOn(TIKTOK, null)];
    await watch({ linksElsewhere: [REEL, TIKTOK] });
    expect(buttons().filter((label) => label.startsWith('Open on'))).toEqual(['Open on TikTok']);
  });

  it('can report each of them, and stops the video under the sheet', async () => {
    const { again } = await watch({ linksElsewhere: [REEL, TIKTOK] });
    press('Report TikTok link');
    expect(app.reportedLinks).toMatchObject([
      { link: { link: TIKTOK, climb_uuid: 'climb-1' }, boardName: 'kilter', climbName: 'Floats Your Boat' },
    ]);
    expect(newest(STREAM)).toBeDefined();
    const before = players.length;
    app.isReportingLink = true;
    again();
    await settled();
    expect([players.length, screen.queryByTestId('frames')]).toEqual([before, null]);
  });

  it('has no report of a link for somebody who is signed out', async () => {
    app.isSignedIn = false;
    await watch({ linksElsewhere: [REEL] });
    expect(buttons()).toContain('Open on Instagram');
    expect(buttons()).not.toContain('Report Instagram link');
  });

  it('has a link on the same log once, and none that has its own card', async () => {
    app.knownLinks = [linkOn(REEL, 'log-1'), linkOn(TIKTOK, 'log-2')];
    await watch({ logUuid: 'log-1', linksElsewhere: [REEL] });
    expect(buttons().filter((label) => label.startsWith('Open on'))).toEqual(['Open on Instagram']);
  });

  it('has none for a video that is taken down: the link has its card back', async () => {
    app.knownLinks = [linkOn(REEL, 'log-1')];
    await watch({ isMine: true, removedReason: 'CHECKING', logUuid: 'log-1' });
    expect(buttons()).not.toContain('Open on Instagram');
  });

  it("goes to the climber's profile once the player is out of the way", async () => {
    const leaveClimb = vi.fn((push: () => void) => push());
    app.dismissed = 'aborted';
    await watch({}, { climb, board, leaveClimb });
    app.pushed = [];
    press('Kim’s profile');
    await settled();
    expect(leaveClimb).not.toHaveBeenCalled();
    app.dismissed = 'dismissed';
    press('Kim’s profile');
    await settled();
    expect(app.pushed).toEqual([{ pathname: '/users/[userId]', params: { userId: 'kim' } }]);
  });

  it('shares the video itself, unshortened, and only where the climb has a page that others can open', async () => {
    await watch({ angle: 25 });
    press('Share link');
    expect(app.shared).toEqual([
      { url: 'https://www.boardsesh.com/video?id=video-1', message: 'Floats Your Boat', isShortened: false },
    ]);
    cleanup();
    await watch({}, { climb: { ...climb, is_draft: true }, board });
    expect(buttons()).not.toContain('Share link');
    cleanup();
    // A profile does not know the board, so it has no address to give.
    await watch({}, {});
    expect(buttons()).not.toContain('Share link');
    expect(native.said).toEqual([]);
  });
});
