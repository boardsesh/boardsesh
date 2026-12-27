import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ done: [] as unknown[][] }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('expo-router', () => ({
  router: {
    push: (to: { params: { id: string } }) => phone.done.push(['push', to.params.id]),
    replace: (to: { params: { id: string } }) => phone.done.push(['replace', to.params.id]),
  },
}));

import {
  openOwnVideos,
  openVideo,
  openedFor,
  videoToWatch,
  type OwnToWatch,
  type VideoToWatch,
} from '../../../components/video-player/open-video';
import {
  drawerOverVideo,
  registerPlayerRoute,
  registerVideoRoute,
  routesFrom,
  videoKeyUnderPlayer,
  videosUnderPlayer,
  type PlayerRoute,
} from '../drawer-over-video';
import { forgetWayBack, isWayBackKept, keepVideoUnder, keepWayBack } from '../way-back';

const stackOf = (...names: string[]) => ({
  key: 'app',
  index: names.length - 1,
  routes: names.map((name, at) => ({ name, key: `${name}-${at}` })),
});

describe('the videos under the drawer in front', () => {
  it.each([
    [['(tabs)', 'play'], 0],
    [['(tabs)', 'video', 'play'], 1],
    [['(tabs)', 'video', 'video', 'play'], 2],
    [['(tabs)', 'users/[userId]/index', 'video', 'play'], 1],
    [['(tabs)', 'video', 'play', 'video'], 0],
    [['(tabs)', 'video', 'video'], 0],
    [['video', 'play'], 1],
  ])('in %j are %d', (names, videos) => {
    expect(videosUnderPlayer(stackOf(...names))).toBe(videos);
  });

  it('are none before there is a stack', () => {
    expect(videosUnderPlayer(null)).toBe(0);
  });

  it.each([
    [['(tabs)', 'video', 'play'], 'video-1'],
    [['(tabs)', 'users/[userId]/index', 'video', 'play'], 'video-2'],
    [['(tabs)', 'video', 'video', 'play'], null],
    [['(tabs)', 'play'], null],
    [['(tabs)', 'video', 'play', 'video'], null],
  ])('in %j have one to show another video in: %s', (names, key) => {
    expect(videoKeyUnderPlayer(stackOf(...names))).toBe(key);
  });
});

describe('a route that closes itself', () => {
  it('takes what lies over it, and is one route on its own', () => {
    const stack = stackOf('(tabs)', 'video', 'play');
    expect([routesFrom(stack, 'video-1'), routesFrom(stack, 'play-2'), routesFrom(stack, 'gone')]).toEqual([2, 1, 1]);
    expect(routesFrom(undefined, 'video-1')).toBe(1);
  });
});

describe('a video opened from the drawer', () => {
  const video = (id: string) => ({ id }) as VideoToWatch['video'];
  const climbList = (uuid: string) => ({ videos: [], from: { kind: 'climb', boardName: 'kilter', uuid, name: null } });
  const leaveClimb = (push: () => void) => {
    phone.done.push(['leave the drawer and the videos under it']);
    push();
  };
  const LEFT = ['leave the drawer and the videos under it'];
  const drawerLeaves = (push: () => void) => {
    phone.done.push(['the drawer leaves with the videos under it']);
    push();
  };
  let videosUnder = 1;
  let stopRoute = () => {};
  let stopVideoRoute = () => {};
  const route = (more: Partial<PlayerRoute> = {}): PlayerRoute => ({
    videosUnder: () => videosUnder,
    videoUnder: () => null,
    close: () => phone.done.push(['close']),
    closeOverVideo: () => phone.done.push(['close only the drawer']),
    leave: drawerLeaves,
    ...more,
  });

  beforeEach(() => {
    phone.done = [];
    videosUnder = 1;
    stopRoute = registerPlayerRoute(route());
  });
  afterEach(() => {
    stopRoute();
    stopVideoRoute();
    forgetWayBack();
  });

  it('closes the drawer when it is the video under it, of the same climb, as long as the way back holds', () => {
    const token = keepVideoUnder(1, { videoId: 'video-1', climbUuid: 'climb-1' }) ?? '';
    openVideo({ video: video('video-1'), list: climbList('climb-1') as VideoToWatch['list'], leaveClimb });
    expect([phone.done, isWayBackKept(token)]).toEqual([[['close']], true]);
  });

  it.each([
    ['another video', 'video-2', 'climb-1'],
    ['the same video in the list of another climb', 'video-1', 'climb-2'],
  ])('opens %s once the drawer and the videos under it are gone, with nothing in its way', (_what, id, uuid) => {
    const token = keepVideoUnder(1, { videoId: 'video-1', climbUuid: 'climb-1' }) ?? '';
    openVideo({ video: video(id), list: climbList(uuid) as VideoToWatch['list'], leaveClimb });
    expect([phone.done, isWayBackKept(token)]).toEqual([[LEFT, ['push', id]], false]);
    expect(videoToWatch(id)?.leaveClimb).toBeUndefined();
  });

  it('opens even the same video that way once they put the climb on the board', () => {
    keepVideoUnder(1, { videoId: 'video-1', climbUuid: 'climb-1' });
    forgetWayBack();
    openVideo({ video: video('video-1'), list: climbList('climb-1') as VideoToWatch['list'], leaveClimb });
    expect(phone.done).toEqual([LEFT, ['push', 'video-1']]);
  });

  it('does the same for their own videos', () => {
    keepVideoUnder(1, { videoId: 'video-1', climbUuid: 'climb-1' });
    openOwnVideos({ own: {}, leaveClimb } as OwnToWatch);
    expect(phone.done).toEqual([LEFT, ['push', 'own-1']]);
  });

  it('lets the drawer leave the same way for a video that comes without a way out, as from a notice', () => {
    const token = keepVideoUnder(1, { videoId: 'video-1', climbUuid: 'climb-1' }) ?? '';
    openVideo({ video: video('video-2') });
    openOwnVideos({ own: {} } as OwnToWatch);
    expect([phone.done, isWayBackKept(token)]).toEqual([
      [
        ['the drawer leaves with the videos under it'],
        ['push', 'video-2'],
        ['the drawer leaves with the videos under it'],
        ['push', 'own-2'],
      ],
      false,
    ]);
  });

  it('goes on top as before from a drawer that lies on a page, and replaces in place', () => {
    videosUnder = 0;
    keepWayBack(1, () => {});
    openVideo({ video: video('video-1'), leaveClimb });
    openVideo({ video: video('video-2') });
    videosUnder = 1;
    openVideo({ video: video('video-3'), leaveClimb }, { replaces: true });
    expect(phone.done).toEqual([
      ['push', 'video-1'],
      ['push', 'video-2'],
      ['replace', 'video-3'],
    ]);
    expect(drawerOverVideo()).not.toBeNull();
  });

  it('asks only the drawer that is still there', () => {
    const stopOther = registerPlayerRoute(route({ videosUnder: () => 1 }));
    stopRoute();
    expect(drawerOverVideo()).not.toBeNull();
    stopOther();
    expect(drawerOverVideo()).toBeNull();
  });

  describe('with one video route under it', () => {
    const shows = (id: string) => void phone.done.push(['show', id]);
    beforeEach(() => {
      stopRoute();
      stopRoute = registerPlayerRoute(route({ videoUnder: () => 'video-route' }));
      stopVideoRoute = registerVideoRoute('video-route', shows);
    });

    it('shows another video in it under a new id, then closes only the drawer, and the way back is over', () => {
      const token = keepVideoUnder(1, { videoId: 'video-1', climbUuid: 'climb-1' }) ?? '';
      openVideo({ video: video('video-2'), list: climbList('climb-1') as VideoToWatch['list'], leaveClimb });
      const [[, id]] = phone.done as [string, string][];
      expect([phone.done, isWayBackKept(token)]).toEqual([[['show', id], ['close only the drawer']], false]);
      expect(id).not.toBe('video-1');
      expect(videoToWatch(id)).toMatchObject({ video: { id: 'video-2' }, leaveClimb: undefined });
      expect(openedFor(id)).toBe(1);
    });

    it('does the same for their own videos', () => {
      openOwnVideos({ own: {}, isFromClimb: true, leaveClimb } as OwnToWatch);
      const [[, id]] = phone.done as [string, string][];
      expect(phone.done).toEqual([['show', id], ['close only the drawer']]);
      expect([id.startsWith('own-'), videoToWatch(id)]).toEqual([true, { own: {}, isFromClimb: true }]);
    });

    it('still only closes the drawer for the same video of the same list', () => {
      keepVideoUnder(1, { videoId: 'video-1', climbUuid: 'climb-1' });
      openVideo({ video: video('video-1'), list: climbList('climb-1') as VideoToWatch['list'], leaveClimb });
      expect(phone.done).toEqual([['close']]);
    });

    it('leaves as before once that route is gone', () => {
      stopVideoRoute();
      openVideo({ video: video('video-2'), leaveClimb });
      expect(phone.done).toEqual([LEFT, ['push', 'video-2']]);
    });

    it('is the one that is still there', () => {
      const stopOther = registerVideoRoute('video-route', () => phone.done.push(['the other one']));
      stopVideoRoute();
      openVideo({ video: video('video-2') });
      expect(phone.done[0]).toEqual(['the other one']);
      stopOther();
    });
  });
});
