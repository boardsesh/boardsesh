// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { Climb } from '@boardsesh/shared-schema';
import { deriveClimbLedger, deriveClimbTimeline } from '@boardsesh/profile-stats';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({
  phone: {
    byLog: new Map<string, unknown[]>(),
    clips: new Map<string, unknown[]>(),
    postIds: null as ReadonlySet<string> | null,
    listeners: new Set<() => void>(),
  },
}));
vi.mock('react-native', async () => (await import('../../../video-post/__tests__/fake-native')).reactNative);
vi.mock('../../../../lib/graphql/hooks', () => ({ useProfile: () => ({ data: { id: 'alex' } }) }));
vi.mock('../../../../lib/attempts/log-clips', () => ({
  logClips: {
    subscribe: (listener: () => void) => {
      phone.listeners.add(listener);
      return () => void phone.listeners.delete(listener);
    },
    postIds: () => phone.postIds,
    of: (uuid: string) => phone.clips.get(uuid) ?? [],
  },
}));
vi.mock('../../../climb-videos/ClimbLogVideos', () => ({ ClimbLogVideos: () => null }));
const play = vi.hoisted(() => ({ logs: [] as { uuid: string }[], climb: () => {} }));
vi.mock('../../../climb-videos/use-play-climb-logs', () => ({
  usePlayClimbLogs: ({ logs: asked }: { logs: { uuid: string }[] }) => {
    play.logs = asked;
    return play.climb;
  },
}));
vi.mock('../../../climb-videos/use-log-videos', () => ({ useVideosByLog: () => ({ byLog: phone.byLog }) }));

import { logStatus } from '../logbook-note';
import { useOwnLogVideos } from '../use-own-log-videos';
import { onDay } from './helpers/entries';

const logs = [1, 2, 3].map((day) => onDay(day));
const timeline = deriveClimbTimeline(deriveClimbLedger(logs, { currentAngle: 40, statusOf: logStatus }), {
  statusOf: logStatus,
  hasNote: () => false,
});
const dayOf = (index: number) => timeline.days.find(({ entries }) => entries.includes(logs[index]))?.dayKey;
const OPENED: ReadonlySet<string> = new Set();
const climb = { uuid: 'climb-1', name: 'Slow Burn' } as Climb;
const show = () =>
  renderHook(() =>
    useOwnLogVideos({
      boardName: 'kilter',
      layoutId: 1,
      climb,
      timeline,
      openedDays: OPENED,
      enabled: true,
      leaveClimb: vi.fn(),
      leaveSheet: vi.fn(),
    }),
  ).result;

beforeEach(() => {
  phone.byLog = new Map();
  phone.clips.clear();
  phone.postIds = null;
});
afterEach(cleanup);

it('keeps the days with a video open: posted, or only on this phone', () => {
  phone.byLog = new Map([[logs[0].uuid, [{}]]]);
  phone.clips.set(logs[2].uuid, [{}]);
  const result = show();
  expect([...result.current.openDays]).toEqual([dayOf(0)]);
  // The library of this phone comes in a moment later.
  phone.postIds = new Set();
  act(() => phone.listeners.forEach((listener) => listener()));
  expect(result.current.openDays).toEqual(new Set([dayOf(0), dayOf(2)]));
});

it('leaves the days of a climb without a video as they were', () => {
  phone.postIds = new Set();
  expect(show().current.openDays).toBe(OPENED);
});

it('hands on which log it is, for a screen reader', () => {
  expect(show().current.renderVideos(logs[0], 'Sent in 3 at 40°, Today')).toMatchObject({
    props: { logUuid: logs[0].uuid, climberId: 'alex', about: 'Sent in 3 at 40°, Today', playOwn: play.climb },
  });
  // Newest first, the way the days are listed.
  expect(play.logs.map(({ uuid }) => uuid)).toEqual([2, 1, 0].map((index) => logs[index].uuid));
});
