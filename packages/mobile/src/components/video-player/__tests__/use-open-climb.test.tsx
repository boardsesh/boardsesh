// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { Climb } from '@boardsesh/shared-schema';

const phone = vi.hoisted(() => ({
  /** Everything that happened, in order. */
  done: [] as unknown[][],
  /** The pages, from the first one up to the video. */
  stack: ['(tabs)', 'video'],
  isReady: true,
  dismissed: 'dismissed',
  usesDetailPane: false,
  isPhoneSplit: false,
  visible: true,
  withdrawn: async (_uuid: string) => false,
  account: 1,
}));

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new' }));
vi.mock('expo-router', () => {
  const router = {
    push: (to: unknown) => phone.done.push(['push', to]),
    dismiss: (count: number) => phone.done.push(['close more', count]),
  };
  const navigation = {
    isReady: () => phone.isReady,
    getRootState: () => ({
      key: 'app',
      index: phone.stack.length - 1,
      routes: phone.stack.map((name) => ({ name })),
    }),
  };
  return { useRouter: () => router, useNavigationContainerRef: () => navigation, router };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../db/queries/withdrawn-climb', () => ({
  isClimbWithdrawn: (uuid: string) => {
    phone.done.push(['look up', uuid]);
    return phone.withdrawn(uuid);
  },
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.account,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../../hooks/use-board-visibility', () => ({ useIsBoardConfigVisible: () => () => phone.visible }));
vi.mock('../../../hooks/use-phone-split', () => ({ usePhoneSplit: () => phone.isPhoneSplit }));
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => (words: string) => phone.done.push(['tell', words]) }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => phone.done.push(['an error']) }));
// They are driving a wall, where a climb that is not opened to look at goes on it.
vi.mock('../../play-drawer/use-climb-change-lights', () => ({ isDrivingWall: () => true }));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({
    usesDetailPane: phone.usesDetailPane,
    openPlayDrawer: ({ uuid }: Climb, how: object) => phone.done.push(['drawer', uuid, how]),
  }),
}));

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { forgetWayBack, isWayBackKept, takeWayBack, videoUnder } from '../../../lib/climb-videos/way-back';
import { PLAYER_DISMISS_CEILING_MS } from '../../../lib/player-dismiss-timing';
import { registerRoutePlayer } from '../../play-drawer/route-player-handoff';
import { openVideo, videoToWatch } from '../open-video';
import { fixedVideos } from '../own-videos';
import { PlayerVisitContext, type PagerNow, type PlayerVisit } from '../player-visit';
import { useOpenClimb } from '../use-open-climb';
import type { VideoClimb } from '../use-video-climb';

const ofBoard = (boardName: string): VideoClimb => ({
  climb: { uuid: 'climb-1', name: 'Floats Your Boat', boardType: boardName, layoutId: 1 } as Climb,
  board: { boardName, layoutId: 1, sizeId: 10, setIds: '1,20', angle: 25 },
});
const KILTER = ofBoard('kilter');
/** The board that hides climbs its supplier took back. */
const QUANTUM = ofBoard('quantum');
const CLOSE = ['close the video'];
const WENT = ['did', 'openedClimb'];
const OPEN = [
  'drawer',
  'climb-1',
  { previewQueueItem: expect.objectContaining({ uuid: 'new', climb: expect.objectContaining({ uuid: 'climb-1' }) }) },
];
const opened = ({ board }: VideoClimb) => [OPEN[0], OPEN[1], { ...(OPEN[2] as object), boardConfig: board }];
/** Over the video, which stays: with the token that says so. */
const openedOver = (known: VideoClimb) => {
  const [what, uuid, how] = opened(known);
  return [what, uuid, { ...(how as object), videoToReturnTo: expect.any(String) }];
};
const NOT_OPENED = ['tell', 'This climb can’t be opened.'];

const NO_VISIT: PlayerVisit = { toWatch: null, pager: { current: null } };
const useIt = (known: VideoClimb | null, isFromClimb = false) =>
  useOpenClimb({
    known,
    isFromClimb,
    look: { did: (what) => void phone.done.push(['did', what]) },
    dismiss: async () => {
      phone.done.push(CLOSE);
      return { status: phone.dismissed } as { status: 'dismissed' } | { status: 'aborted' };
    },
  });
type Tap = { isFromClimb?: boolean; times?: number; visit?: PlayerVisit };
async function tap(known = KILTER, { isFromClimb = false, times = 1, visit = NO_VISIT }: Tap = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <PlayerVisitContext value={visit}>{children}</PlayerVisitContext>
  );
  const { result } = renderHook(() => useIt(known, isFromClimb), { wrapper });
  await act(async () => {
    for (let each = 0; each < times; each += 1) {
      result.current?.();
    }
  });
}

let closeDrawer = () => {};
/** The drawer of `/play`, on this climb. */
const drawerShows = (climbUuid: string | null) => {
  closeDrawer = registerRoutePlayer(() => ({ climbUuid, offsetY: 0, preview: null }));
};

beforeEach(() => {
  Object.assign(phone, {
    done: [],
    stack: ['(tabs)', 'video'],
    isReady: true,
    dismissed: 'dismissed',
    usesDetailPane: false,
    isPhoneSplit: false,
    visible: true,
    withdrawn: async () => false,
    account: 1,
  });
});
afterEach(() => {
  forgetWayBack();
  closeDrawer();
  closeDrawer = () => {};
  vi.useRealTimers();
});

describe('a tap on the climb of a video', () => {
  it('opens the drawer over the video, to look at the climb: nothing is lit or queued, and the video stays', async () => {
    await tap();
    // `putOnBoard` would light it, and without `previewQueueItem` it would go on the wall they are driving.
    expect(phone.done).toEqual([WENT, openedOver(KILTER)]);
  });

  it('opens it once for a double tap', async () => {
    await tap(KILTER, { times: 2 });
    expect(phone.done).toEqual([WENT, openedOver(KILTER)]);
  });

  it('opens it over the top one of two videos, as after a notice, and leaves both', async () => {
    phone.stack = ['(tabs)', 'video', 'video'];
    await tap();
    expect(phone.done).toEqual([WENT, openedOver(KILTER)]);
  });

  it('opens it over the video when the drawer it came from went away meanwhile, as after folding the phone', async () => {
    await tap(KILTER, { isFromClimb: true });
    expect(phone.done).toEqual([WENT, openedOver(KILTER)]);
  });

  it('is not there while this phone does not know the climb', () => {
    expect(renderHook(() => useIt(null)).result.current).toBeNull();
  });

  it('closes the video first before there is any navigation to ask, where a drawer could be under it', async () => {
    phone.isReady = false;
    await tap();
    expect(phone.done).toEqual([WENT, CLOSE, opened(KILTER)]);
  });
});

describe('with a drawer under the video', () => {
  it('only closes the video when the drawer shows that climb, at whatever angle, and however the video was opened', async () => {
    phone.stack = ['(tabs)', 'play', 'video'];
    drawerShows('climb-1');
    for (const isFromClimb of [true, false]) {
      phone.done = [];
      await tap(KILTER, { isFromClimb });
      expect(phone.done).toEqual([WENT, CLOSE]);
    }
  });

  it.each([
    ['another climb, as after a swipe in the crew', 'climb-2'],
    ['nothing yet', null],
  ])('closes the video and opens the climb in it when it shows %s: never a second drawer', async (_what, uuid) => {
    phone.stack = ['(tabs)', 'play', 'video'];
    drawerShows(uuid);
    await tap(KILTER, { isFromClimb: true });
    expect(phone.done).toEqual([WENT, CLOSE, opened(KILTER)]);
  });

  it('opens nothing when the video did not close', async () => {
    phone.stack = ['(tabs)', 'play', 'video'];
    drawerShows('climb-2');
    phone.dismissed = 'aborted';
    await tap();
    expect(phone.done).toEqual([WENT, CLOSE]);
  });

  it('opens the climb over a page that lies on its drawer', async () => {
    phone.stack = ['(tabs)', 'play', 'users/[userId]/index', 'video'];
    drawerShows('climb-1');
    await tap();
    expect(phone.done).toEqual([WENT, CLOSE, opened(KILTER)]);
  });

  it.each([
    ['beside the list of a tablet', { usesDetailPane: true }],
    ['of an open iPhone Duo, where a tap would go to the page while the video is up', { isPhoneSplit: true }],
  ])('only closes a video that was opened from the drawer %s', async (_where, how) => {
    Object.assign(phone, how);
    await tap(KILTER, { isFromClimb: true });
    expect(phone.done).toEqual([WENT, CLOSE]);
    phone.done = [];
    // From the feed nobody knows what that drawer shows.
    await tap();
    expect(phone.done).toEqual([WENT, CLOSE, opened(KILTER)]);
  });

  it.each([
    ['beside the list of a tablet', { usesDetailPane: true }],
    ['of an open iPhone Duo', { isPhoneSplit: true }],
  ])('only closes their own videos that the drawer %s opened, posted or not', async (_where, how) => {
    Object.assign(phone, how);
    const own = fixedVideos('alex', []);
    const fromDrawer: PlayerVisit = { toWatch: { own, isFromClimb: true }, pager: { current: null } };
    await tap(KILTER, { visit: fromDrawer });
    expect(phone.done).toEqual([WENT, CLOSE]);
    phone.done = [];
    // From the logbook it is anybody's guess.
    await tap(KILTER, { visit: { toWatch: { own }, pager: { current: null } } });
    expect(phone.done).toEqual([WENT, CLOSE, opened(KILTER)]);
  });
});

describe('with another video under this one and a drawer under both', () => {
  it.each([
    ['opens the climb once both are gone', 'climb-2', [opened(KILTER)]],
    ['stops at the drawer of that climb', 'climb-1', []],
  ])('%s', async (_what, shows, then) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    phone.stack = ['(tabs)', 'play', 'video', 'video'];
    drawerShows(shows);
    await tap();
    expect(phone.done).toEqual([WENT, CLOSE, ['close more', 1]]);
    vi.advanceTimersByTime(PLAYER_DISMISS_CEILING_MS);
    expect(phone.done).toEqual([WENT, CLOSE, ['close more', 1], ...then]);
  });
});

describe('a climb that the drawer would not open', () => {
  it('leaves the video where it is and says so, once, when the climb was withdrawn', async () => {
    phone.withdrawn = async () => true;
    await tap(QUANTUM, { times: 2 });
    expect(phone.done).toEqual([['look up', 'climb-1'], NOT_OPENED]);
  });

  it('does the same when this phone can not tell', async () => {
    phone.withdrawn = async () => {
      throw new Error('locked');
    };
    await tap(QUANTUM);
    expect(phone.done).toEqual([['look up', 'climb-1'], NOT_OPENED]);
  });

  it('does the same on a board this climber does not have', async () => {
    phone.visible = false;
    await tap();
    expect(phone.done).toEqual([NOT_OPENED]);
  });

  it('opens one that is still there, and looks up no climb of any other board', async () => {
    await tap(QUANTUM);
    expect(phone.done).toEqual([['look up', 'climb-1'], WENT, openedOver(QUANTUM)]);
  });
});

describe('the way back to the video', () => {
  const video = shownRow(row());
  const place: PagerNow['place'] = {
    page: video.id,
    isSoundOn: true,
    slowSpeed: 0.5,
    seen: new Map(),
    places: new Map(),
  };
  const from = { kind: 'climb', boardName: 'kilter', uuid: 'climb-9', name: null } as const;
  const visit: PlayerVisit = {
    toWatch: { video, list: { videos: [video], from } },
    pager: { current: () => ({ place, videos: [video], video, feed: undefined }) },
  };
  /** The token that went along with the climb. */
  const tokenOf = () => {
    const [, , how] = phone.done.find(([what]) => what === 'drawer') ?? [];
    return (how as { videoToReturnTo?: string } | undefined)?.videoToReturnTo;
  };
  const drawerOpened = () => phone.done.some(([what]) => what === 'drawer');
  /** A drawer on another climb under the video. */
  const onAnother = (stack = ['(tabs)', 'play', 'video']) => {
    phone.stack = stack;
    drawerShows('climb-2');
  };

  it('stays under the drawer that opens over the video: the video in front, and the climb whose list it is', async () => {
    await tap(KILTER, { visit });
    const token = tokenOf() ?? '';
    expect([isWayBackKept(token), videoUnder()]).toEqual([true, { videoId: video.id, climbUuid: 'climb-9' }]);
    // Nothing opens again: the video never went.
    expect(takeWayBack(token)).toBeNull();
    expect(phone.done.filter(([what]) => what === 'push')).toEqual([]);
  });

  it('goes along with the climb in the drawer under the video, and opens the same video once', async () => {
    onAnother();
    await tap(KILTER, { visit });
    const again = takeWayBack(tokenOf() ?? '');
    again?.();
    expect(phone.done.at(-1)).toEqual(['push', { pathname: '/video', params: { id: video.id } }]);
    expect(videoToWatch(video.id)).toMatchObject({ video, startsAt: place });
    expect(takeWayBack(tokenOf() ?? '')).toBeNull();
  });

  it('ends when any other video opens', async () => {
    for (const stack of [
      ['(tabs)', 'video'],
      ['(tabs)', 'play', 'video'],
    ]) {
      onAnother(stack);
      await tap(KILTER, { visit });
      openVideo({ video });
      expect(takeWayBack(tokenOf() ?? '')).toBeNull();
      phone.done = [];
    }
  });

  it('is only for the top one of two videos', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onAnother(['(tabs)', 'play', 'video', 'video']);
    await tap(KILTER, { visit });
    expect(drawerOpened()).toBe(false);
    vi.advanceTimersByTime(PLAYER_DISMISS_CEILING_MS);
    takeWayBack(tokenOf() ?? '')?.();
    expect(phone.done.filter(([what]) => what === 'push')).toHaveLength(1);
  });

  it.each([
    ['beside the list of a tablet', { usesDetailPane: true }],
    ['of an open iPhone Duo', { isPhoneSplit: true }],
  ])('is not there for the drawer %s, which never closes', async (_where, how) => {
    Object.assign(phone, how);
    await tap(KILTER, { visit });
    expect([phone.done.includes(CLOSE), drawerOpened(), tokenOf()]).toEqual([true, true, undefined]);
  });

  it('is not there when the climb was under the video all along', async () => {
    phone.stack = ['(tabs)', 'play', 'video'];
    drawerShows('climb-1');
    await tap(KILTER, { visit });
    expect(drawerOpened()).toBe(false);
  });

  it('is not there for another account', async () => {
    onAnother(['(tabs)', 'play', 'video', 'video']);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await tap(KILTER, { visit });
    phone.account = 2;
    vi.advanceTimersByTime(PLAYER_DISMISS_CEILING_MS);
    expect([drawerOpened(), tokenOf()]).toEqual([true, undefined]);
  });
});
