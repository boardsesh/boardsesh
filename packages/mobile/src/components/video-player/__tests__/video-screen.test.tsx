// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { app, resetApp } from './fake-app';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock(
  'react-native-reanimated',
  async () => (await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-video', async () => ({
  ...(await import('../../video-compare/__tests__/fake-video')).expoVideo,
  VideoView: ({ onFirstFrameRender }: { onFirstFrameRender?: () => void }) => (
    <i data-testid="frames" onScroll={onFirstFrameRender} />
  ),
}));
vi.mock('expo-image', () => ({ Image: () => <img alt="" data-testid="still" /> }));
vi.mock('expo-haptics', () => ({ selectionAsync: async () => {} }));
vi.mock('expo-router', () => ({ router: { push: () => {} }, useIsFocused: () => app.focused }));
vi.mock('expo-sharing', () => ({ shareAsync: async (uri: string) => void app.shared.push(uri) }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('@tanstack/react-query', () => {
  const client = { invalidateQueries: async () => {} };
  return { useQueryClient: () => client };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.account }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (difficulty: string | null) => difficulty && 'V3' }),
}));
vi.mock('../../../hooks/use-short-share-link', () => ({
  useShortShareLink: () => async (link: unknown) => void app.shared.push(link),
}));
vi.mock('../../../lib/auth-store', async () => (await import('./fake-app')).modules.authStore);
vi.mock('../../../lib/climb-share-link', () => ({
  climbShareLink: (climb: Climb, board: { angle: number }) => ({
    isPublic: !climb.is_draft,
    url: `https://www/${climb.uuid}/${board.angle}`,
  }),
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/video-post/climb-video-requests', async () => (await import('./fake-app')).modules.requests);
vi.mock('../../../lib/video-post/use-video-posts', async () => (await import('./fake-app')).modules.posts);
vi.mock('../../../providers/dialog-provider', async () => (await import('./fake-app')).modules.dialogs);
vi.mock('../../../providers/party-profile-provider', async () => (await import('./fake-app')).modules.me);
vi.mock('../../climb-videos/use-get-video', async () => (await import('./fake-app')).modules.getVideo);
vi.mock('../../climb-videos/use-hosted-on-climb', async () => (await import('./fake-app')).modules.hosted);
vi.mock('../../climb-videos/use-own-still', () => ({ useOwnStill: () => app.still }));
vi.mock('../../create-climb/use-player-dismiss-and-wait', () => ({
  usePlayerDismissAndWait: () => async () => ({ status: app.dismissed }),
}));
vi.mock('../../video-compare/CompareScrubber', async () => (await import('./fake-app')).modules.scrubber);
vi.mock('../../video-compare/CompareText', async () => (await import('./fake-app')).modules.compareText);
vi.mock('../../video-compare/CompareTopBar', async () => (await import('./fake-app')).modules.topBar);
vi.mock('../../video-post/video-post-target', () => ({
  videoPostTarget: ({ uuid, difficulty }: Climb) => `${uuid} at ${difficulty}, from the climb`,
  targetWithoutClimb: ({ uuid }: { uuid: string }) => `${uuid}, from a profile`,
}));
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', async () => (await import('./fake-app')).modules.button);
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children: ReactNode }) => children,
}));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../ShareReelStep', () => ({
  ShareReelStep: (source: Record<string, unknown> & { onBack: () => void; onOpened: () => void }) => {
    app.reel = source;
    return (
      <>
        <button onClick={source.onOpened}>Instagram opens</button>
        <button onClick={source.onBack}>Back</button>
      </>
    );
  },
}));
vi.mock('../use-video-trust', async () => (await import('./fake-app')).modules.trust);
vi.mock('../use-compare-video', () => ({
  useCompareVideo: () => ({ start: app.compare, isGetting: false, cancel: () => {} }),
}));

import { row } from '../../../lib/climb-videos/__tests__/fixture';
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
const text = () => document.body.textContent ?? '';

async function watch(changes: Partial<ClimbVideo> = {}, from: Partial<VideoToWatch> = { climb, board }) {
  openVideo({ video: shownRow(row(changes)), ...from });
  const view = render(<VideoScreen id="video-1" onClose={closed} />);
  await settled();
  return { ...view, again: () => view.rerender(<VideoScreen id="video-1" onClose={closed} />) };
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
    await watch({ angle: 25 }, { climb, board, onOpenClimberProfile: () => {} });
    await plays();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Floats Your Boat');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('V3 · 25°');
    expect(screen.getByLabelText('Video by Kim')).toBeTruthy();
    expect(buttons().slice(0, 3)).toEqual(['Close', 'Kim’s profile', 'Share link']);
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
    expect(buttons()).toContain('Pause');
    goes('readyToPlay', true);
    await pass(3_000);
    expect(buttons()).toContain('Pause');
    // One that stands still without loading was stopped, by a call or by headphones that came out.
    goes('readyToPlay', false);
    await pass(3_000);
    expect(buttons()).toContain('Play');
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
    press('Speed');
    press('Turn sound on');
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
    press('Pause');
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

  it('is gone when the server says so, with nothing left to do with it but close', async () => {
    app.compare = () => {};
    app.links = async () => {
      throw Object.assign(new Error('no'), {
        response: { status: 200, errors: [{ message: 'no', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } }] },
      });
    };
    await watch();
    expect(text()).toContain('This video isn’t available any more.');
    expect(native.said).toEqual(['This video isn’t available any more.']);
    expect(buttons()).toEqual(['Close']);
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
    press('Play');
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

  it('forgets what was open, so an old address closes again', async () => {
    const { unmount } = await watch();
    expect(videoToWatch('video-1')).not.toBeNull();
    unmount();
    expect(videoToWatch('video-1')).toBeNull();
    render(<VideoScreen id="video-1" onClose={closed} />);
    expect(closed).toHaveBeenCalledTimes(1);
    render(<VideoScreen id={undefined} onClose={closed} />);
    expect(closed).toHaveBeenCalledTimes(2);
  });
});

describe('the menu', () => {
  it("goes to the climber's profile once the player is out of the way", async () => {
    const open = vi.fn();
    app.dismissed = 'aborted';
    await watch({}, { climb, board, onOpenClimberProfile: open });
    press('Kim’s profile');
    await settled();
    expect(open).not.toHaveBeenCalled();
    app.dismissed = 'dismissed';
    press('Kim’s profile');
    await settled();
    expect(open).toHaveBeenCalledWith('kim');
  });

  it("shares the climb's page at the angle of the video, and only one that others can open", async () => {
    await watch({ angle: 25 });
    press('Share link');
    expect(app.shared).toEqual([{ url: 'https://www/climb-1/25', message: 'Floats Your Boat' }]);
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
