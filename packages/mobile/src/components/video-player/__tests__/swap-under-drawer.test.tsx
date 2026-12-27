// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { fileOf, has as hasAttempt, releases, starts as attemptStarts, startLibrary } from './attempt-harness';
import { app } from './fake-app';
import { finger } from './fake-gestures';
import { list } from './fake-list';
import { alive, pickSpeed, press, settled } from './watching';

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { registerPlayerRoute, registerVideoRoute } from '../../../lib/climb-videos/drawer-over-video';
import { forgetWayBack, isWayBackKept, keepVideoUnder } from '../../../lib/climb-videos/way-back';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import type { InstagramSource } from '../../video-editor/instagram-source';
import { openOwnVideos, openVideo, videoToWatch, type VideoToWatch } from '../open-video';
import { attemptPages, fixedVideos } from '../own-videos';
import { VideoScreen } from '../VideoScreen';

// The climb's drawer lies on a video, and they tap another video in it. That one comes in place of the video under
// the drawer, and only the drawer closes (`app/video.tsx` and `/play` do their halves in the app).

const videos = ['Kim', 'Morgan', 'Robin'].map((name, index) =>
  shownRow(row({ id: `video-${index + 1}`, climber: { id: name, displayName: name, avatarUrl: null } })),
);
const climb = { uuid: 'climb-1', name: 'Floats Your Boat', difficulty: '6a/V3' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const from = { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat' } as const;
const ofClimb = (video: number, more: Partial<VideoToWatch> = {}): VideoToWatch => ({
  video: videos[video],
  list: { videos, from },
  climb,
  board,
  ...more,
});
const stream = (id: string) => `/${id}.m3u8`;
const ROUTE = 'video-route';

/** `/video` as far as this goes: it shows what it is told, under the id it is told, and closes as it is told. */
function Route({ first, onShow }: { first: string; onShow?: () => void }) {
  const [id, setId] = useState(first);
  useEffect(
    () =>
      registerVideoRoute(ROUTE, (next) => {
        onShow?.();
        setId(next);
      }),
    [onShow],
  );
  return <VideoScreen key={id} id={id} onClose={() => void app.done.push(`close ${id}`)} />;
}

/** How many videos the drawer lies on. None while it is down. */
const drawer = { videos: 0 };
let stopDrawer = () => {};
let view: ReturnType<typeof render>;
let onShown: (() => void) | undefined;

async function shows(first: string, onShow?: () => void) {
  onShown = onShow;
  view = render(<Route first={first} onShow={onShow} />);
  await settled();
}
const again = async () => {
  view.rerender(<Route first="" onShow={onShown} />);
  await settled();
};
/** It has slid off, and the video is in front again. */
async function drawerIsOff() {
  app.focused = true;
  await again();
}
async function plays(id: string) {
  becomes(stream(id), 'readyToPlay', 20);
  await settled();
  reports(stream(id), newest(stream(id)).currentTime);
}
/** They tap the climb of the video, and its drawer comes up over it. */
async function drawerComesUp() {
  drawer.videos = 1;
  app.focused = false;
  await again();
  app.pushed = [];
  app.done = [];
  return keepVideoUnder(app.account, { videoId: 'video-1', climbUuid: 'climb-1' }) ?? '';
}
/** In the drawer's Beta, or its logbook. */
async function taps(open: () => void) {
  act(open);
  await settled();
}
const isOf =
  (id: string) =>
  ({ source }: (typeof players)[number]) =>
    (typeof source === 'string' ? source : source.uri).endsWith(stream(id));
const madeFor = (id: string) => players.filter(isOf(id)).length;
const inFront = () =>
  screen
    .getAllByTestId(/^page \d+$/)
    .filter((page) => page.querySelector(':scope > [aria-hidden]') === null)
    .map((page) => page.dataset.testid);

beforeEach(() => {
  startLibrary();
  drawer.videos = 0;
  app.links = async (id) => ({ hlsUrl: `https://videos/${id}.m3u8`, mp4Url: '', posterUrl: '', expiresAt: '' });
  stopDrawer = registerPlayerRoute({
    videosUnder: () => drawer.videos,
    videoUnder: () => (drawer.videos === 1 ? ROUTE : null),
    close: () => void app.done.push('close the drawer'),
    closeOverVideo: () => {
      app.done.push('close only the drawer');
      drawer.videos = 0;
    },
    leave: (push) => {
      app.done.push('leave with the videos under it');
      push();
    },
  });
});
afterEach(() => {
  cleanup();
  stopDrawer();
  forgetWayBack();
});

describe('another video from the drawer', () => {
  it('comes in place of the one under it, and then only the drawer closes', async () => {
    openVideo(ofClimb(0));
    await shows('video-1');
    await plays('video-1');
    const token = await drawerComesUp();
    await taps(() => openVideo(ofClimb(2, { leaveClimb: () => app.done.push('leave the climb') })));
    expect([app.pushed, app.done, isWayBackKept(token)]).toEqual([[], ['close only the drawer'], false]);
    // The one before went as on a close.
    expect(videoToWatch('video-1')).toBeNull();
    expect(alive().filter(isOf('video-1'))).toEqual([]);
  });

  it('plays from the start once the drawer is off, with nothing of the video before', async () => {
    openVideo(ofClimb(0));
    await shows('video-1');
    await plays('video-1');
    press('Turn sound on');
    pickSpeed('Quarter speed');
    reports(stream('video-1'), 7);
    await drawerComesUp();
    await taps(() => openVideo(ofClimb(2)));
    await drawerIsOff();
    expect(inFront()).toEqual(['page 2']);
    await plays('video-3');
    expect(newest(stream('video-3'))).toMatchObject({ playing: true, currentTime: 0, muted: true });
    act(() => finger.holds());
    expect(newest(stream('video-3')).playbackRate).toBe(0.5);
  });

  it('has no player while the drawer still covers it', async () => {
    openVideo(ofClimb(0));
    await shows('video-1');
    await drawerComesUp();
    await taps(() => openVideo(ofClimb(2)));
    await settled();
    expect(madeFor('video-3')).toBe(0);
    await drawerIsOff();
    expect(madeFor('video-3')).toBe(1);
  });

  it('ends the look at the video before and keeps it, as a close does', async () => {
    openVideo(ofClimb(0));
    await shows('video-1');
    await plays('video-1');
    reports(stream('video-1'), ...Array.from({ length: 41 }, (_, step) => step * 0.05));
    await drawerComesUp();
    expect(app.watched).toEqual([]);
    await taps(() => openVideo(ofClimb(2)));
    expect(app.watched.map(({ look }) => [look.id, look.watchedMs])).toEqual([['video-1', 2000]]);
  });

  it('times no swipe, as a close does not', async () => {
    openVideo(ofClimb(0));
    await shows('video-1');
    await plays('video-1');
    await list.dragsTo(1);
    // The drawer comes up before the next one plays.
    await drawerComesUp();
    await taps(() => openVideo(ofClimb(2)));
    await drawerIsOff();
    await plays('video-3');
    expect(app.tracked.filter(({ name }) => name === 'Video Swipe Timed')).toEqual([]);
  });

  it('gives the file they posted from back once', async () => {
    const original = { release: vi.fn() } as unknown as InstagramSource;
    openVideo(ofClimb(0, { justPosted: { original } }));
    await shows('video-1');
    await drawerComesUp();
    await taps(() => openVideo(ofClimb(2)));
    cleanup();
    expect(original.release).toHaveBeenCalledTimes(1);
  });

  it('comes under a new id, also for the same video from another list', async () => {
    openVideo(ofClimb(0));
    await shows('video-1');
    await drawerComesUp();
    await taps(() => openVideo({ video: videos[0], list: { videos, from: { kind: 'climber', userId: 'Kim' } } }));
    expect(app.done).toEqual(['close only the drawer']);
    expect(videoToWatch('video-1')).toBeNull();
  });

  it('closes once, and only itself', async () => {
    openVideo(ofClimb(0));
    await shows('video-1');
    await drawerComesUp();
    await taps(() => openVideo(ofClimb(2)));
    await drawerIsOff();
    const [close] = screen.getAllByRole('button', { name: 'Close' });
    act(() => close.click());
    act(() => close.click());
    expect(app.done.filter((what) => what.startsWith('close video'))).toEqual([
      expect.stringMatching(/^close video-3/),
    ]);
  });

  it('closes at once when the account that tapped it signs out before it is there', async () => {
    openVideo(ofClimb(0));
    await shows('video-1', () => {
      app.account = 2;
    });
    await drawerComesUp();
    await taps(() => openVideo(ofClimb(2)));
    expect(app.done.filter((what) => what.startsWith('close video'))).toEqual([
      expect.stringMatching(/^close video-3/),
    ]);
  });
});

describe('their own videos from the drawer', () => {
  const ownOf = (...ids: string[]) =>
    fixedVideos(
      'alex',
      attemptPages(
        ids.map((id) => hasAttempt(id)),
        null,
      ),
    );

  it('come in place of a posted video the same way', async () => {
    openVideo(ofClimb(0));
    await shows('video-1');
    await drawerComesUp();
    await taps(() => openOwnVideos({ own: ownOf('one'), isFromClimb: true, leaveClimb: () => {} }));
    await act(async () => void (await import('../OwnVideosPager')));
    await drawerIsOff();
    expect([app.pushed, app.done]).toEqual([[], ['close only the drawer']]);
    await attemptStarts('one');
    expect(newest(fileOf('one')).playing).toBe(true);
  });

  it('give the file of a private attempt back when another video comes in their place', async () => {
    openOwnVideos({ own: ownOf('one') });
    const { params } = app.pushed.at(-1) as { params: { id: string } };
    await shows(params.id);
    await act(async () => void (await import('../OwnVideosPager')));
    await settled();
    await attemptStarts('one');
    await drawerComesUp();
    await taps(() => openVideo(ofClimb(1)));
    expect(releases('one').every((count) => count === 1)).toBe(true);
  });
});

describe('the way it was before', () => {
  it('is kept with more than one video under the drawer', async () => {
    openVideo(ofClimb(0));
    await shows('video-1');
    await drawerComesUp();
    drawer.videos = 2;
    await taps(() => openVideo(ofClimb(2)));
    expect(app.done).toEqual(['leave with the videos under it']);
    expect(app.pushed).toEqual([{ pathname: '/video', params: { id: 'video-3' } }]);
  });

  it('is kept once the video under the drawer is on its way out', async () => {
    openVideo(ofClimb(0));
    await shows('video-1');
    await drawerComesUp();
    cleanup();
    await taps(() => openVideo(ofClimb(2)));
    expect(app.done).toEqual(['leave with the videos under it']);
  });

  it('closes the drawer for the same video of the same list', async () => {
    openVideo(ofClimb(0));
    await shows('video-1');
    const token = await drawerComesUp();
    await taps(() => openVideo(ofClimb(0)));
    expect([app.done, isWayBackKept(token), videoToWatch('video-1')]).toEqual([
      ['close the drawer'],
      true,
      expect.anything(),
    ]);
  });
});
