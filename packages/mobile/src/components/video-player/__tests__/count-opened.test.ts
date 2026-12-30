import { beforeEach, expect, it, vi } from 'vitest';
import type { OwnPage } from '../own-videos';

const phone = vi.hoisted(() => ({ isAllowed: true, track: vi.fn(), drawer: null as unknown, close: vi.fn() }));
vi.mock('expo-router', () => ({ router: { push: vi.fn(), dismissTo: vi.fn(), navigate: vi.fn() } }));
vi.mock('../../../lib/analytics', () => ({ track: phone.track }));
vi.mock('../../../lib/consent-state', () => ({ isAttributionAuthorityGranted: () => phone.isAllowed }));
vi.mock('../../../lib/auth-store', () => ({ captureAuthCredentialGeneration: () => 1 }));
vi.mock('../../../lib/climb-videos/drawer-over-video', () => ({
  drawerOverVideo: () => phone.drawer,
  videoRouteUnder: () => null,
}));
vi.mock('../../../lib/climb-videos/way-back', () => ({
  forgetWayBack: vi.fn(),
  videoUnder: () => ({ videoId: 'video-1', climbUuid: 'climb-1' }),
}));

import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { openOwnVideos, openVideo, type OwnToWatch, type VideoToWatch } from '../open-video';

const video = shownRow(row());
const from = { kind: 'climber', userId: 'kim' } as const;
const list = { videos: [video], from };
const own = (page: Partial<OwnPage>): OwnToWatch => ({
  own: {
    owner: 'alex',
    start: 0,
    now: () => ({ pages: [page as OwnPage], rest: 'end' as never, canLoad: false }),
    subscribe: () => () => {},
    loadMore: () => {},
  },
  source: 'logbook',
});

beforeEach(() => {
  phone.isAllowed = true;
  phone.drawer = null;
  phone.track.mockClear();
});

it('counts a video that they opened by where they tapped it, without saying which', () => {
  openVideo({ video, list, source: 'home_fresh_beta' });
  openVideo({ video, list });
  openOwnVideos(own({ kind: 'posted', video: shownRow(myRow()) }));
  expect(phone.track.mock.calls).toEqual([
    ['Beta Video Opened', { source: 'home_fresh_beta', board_name: 'kilter', is_own: false }],
    ['Beta Video Opened', { source: 'other', board_name: 'kilter', is_own: false }],
    ['Beta Video Opened', { source: 'logbook', board_name: 'kilter', is_own: true }],
  ]);
});

it.each<[string, Partial<VideoToWatch>]>([
  ['back from its climb', { startsAt: {} as never }],
  ['an admin at work', { isForWork: true }],
])('does not count %s', (_name, changes) => {
  openVideo({ video, list, ...changes });
  expect(phone.track).not.toHaveBeenCalled();
});

it('never counts a private attempt, or anything without their Allow', () => {
  openOwnVideos(own({ kind: 'attempt' }));
  phone.isAllowed = false;
  openVideo({ video, list });
  expect(phone.track).not.toHaveBeenCalled();
});

it('does not count the one that is still open under the drawer, which only closes the drawer', () => {
  const ofClimb = {
    video,
    list: { videos: [video], from: { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: null } },
    source: 'climb',
  } as const;
  phone.drawer = { close: phone.close };
  openVideo(ofClimb);
  expect([phone.close.mock.calls.length, phone.track.mock.calls.length]).toEqual([1, 0]);
  phone.drawer = null;
  openVideo(ofClimb);
  expect(phone.track).toHaveBeenCalledTimes(1);
});
