// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { COMING, keys, phone, serverSays, soon, startOver } from './own-library';

const { app } = vi.hoisted(() => ({
  app: {
    opened: vi.fn(),
    attempts: vi.fn(),
    archive: null as { owner: string; list: () => Promise<unknown[]> } | null,
  },
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/attempts/use-archive', () => ({ currentArchive: () => app.archive }));
vi.mock('../../attempts/open-attempts', () => ({ openAttempts: app.attempts }));
vi.mock('../../video-player/open-video', () => ({ openOwnVideos: app.opened }));

import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import type { LogVideos } from '../../../lib/climb-videos/log-videos';
import type { OwnVideoList } from '../../video-player/own-videos';
import type { LogbookGroupUnit } from '../../you/logbook-list-rows';
import { ownRowVideosNow, ownVideosNow } from '../log-videos-now';
import type { VideosByLog } from '../use-log-videos';
import { usePlayClimbLogs } from '../use-play-climb-logs';
import { usePlayLogbook } from '../use-play-logbook';

const there = (videos: LogVideos | null) => {
  if (!videos) {
    throw new Error('No picture to tap');
  }
  return videos;
};
const opened = () => app.opened.mock.lastCall?.[0].own as OwnVideoList;

beforeEach(() => {
  startOver();
  vi.clearAllMocks();
  app.archive = { owner: 'alex', list: async () => [] };
});
afterEach(cleanup);

it('plays from the logbook as it is at the tap, with one function for all renders', () => {
  const entry = (uuid: string) =>
    ({ uuid, boardType: 'kilter', climbUuid: `climb of ${uuid}`, layoutId: 1 }) as unknown as LogbookGroupUnit;
  ['mon', 'tue', 'wed'].forEach((uuid) => {
    serverSays(uuid);
    phone.clips.set(uuid, [saved(`${uuid}-try`)]);
  });
  const loadMore = async () => ({ rows: [], hasMore: false });
  const rest = { hasMore: false, loadMore, pictures: 'all' } as const;
  const { result, rerender } = renderHook(({ rows }) => usePlayLogbook({ rows, ...rest }), {
    initialProps: { rows: [entry('mon'), entry('tue')] },
  });
  const first = result.current;
  rerender({ rows: [entry('mon'), entry('tue'), entry('wed')] });
  expect(result.current).toBe(first);
  first(entry('tue'), there(ownRowVideosNow(['tue'], true)));
  expect([keys(opened()), opened().start]).toEqual([['attempt-mon-try', 'attempt-tue-try', 'attempt-wed-try'], 1]);
  // Each page leads to the attempts of its own log.
  opened().now().pages[2].seeAttempts?.();
  expect(app.attempts).toHaveBeenCalledWith(
    expect.objectContaining({ climbUuid: 'climb of wed', tickUuid: 'wed' }),
    'alex',
  );
});

it('plays one climb from its drawer, and leads from there without the drawer in between', async () => {
  phone.clips.set('new', [saved('new-try')]);
  phone.clips.set('old', [saved('old-try')]);
  const list = vi.fn(async () => [saved('loose', { tickUuid: null })]);
  app.archive = { owner: 'alex', list };
  const leaveClimb = vi.fn();
  const climb = { boardName: 'kilter', layoutId: 1, uuid: 'climb-1', name: 'Slow Burn' };
  const logs = [
    { uuid: 'new', angle: 40, is_mirror: false },
    { uuid: 'old', angle: 25, is_mirror: true },
  ];
  const source = { byLog: new Map(), own: [], isAnswered: true };
  const { result } = renderHook(() => usePlayClimbLogs({ climb, logs, source, leaveClimb }));
  result.current('old', there(ownVideosNow(['old'], { rows: [], isAnswered: true, audience: null })));
  await soon();
  // So a tap on the climb there only closes the player, as from the drawer's Beta.
  expect(app.opened).toHaveBeenCalledWith({
    own: expect.anything(),
    leaveClimb,
    isFromClimb: true,
    source: 'climb',
  });
  expect([keys(opened()), opened().start]).toEqual([['attempt-new-try', 'attempt-old-try', 'attempt-loose'], 1]);
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ boardName: 'kilter', climbUuid: 'climb-1' }));
  const { pages } = opened().now();
  pages[1].seeAttempts?.();
  expect(app.attempts).toHaveBeenLastCalledWith(
    expect.objectContaining({ tickUuid: 'old', angle: 25, isMirror: true }),
    'alex',
  );
  pages[2].seeAttempts?.();
  expect(app.attempts).toHaveBeenLastCalledWith(expect.objectContaining({ tickUuid: null }), 'alex');
});

it('passes on the answer about posted videos to the player that is open, and never that of another climb', async () => {
  phone.clips.set('log', [saved('try')]);
  const none = { byLog: new Map(), own: [], isAnswered: false, isComing: true };
  const post = myRow({ id: 'post', logUuid: 'log' });
  const answer = { byLog: new Map([['log', [post]]]), own: [post], isAnswered: true, isComing: false };
  const climb = { boardName: 'kilter', layoutId: 1, uuid: 'climb-1', name: 'Slow Burn' };
  const logs = [{ uuid: 'log', angle: 40, is_mirror: false }];
  const { result, rerender } = renderHook(
    ({ source, uuid }: { source: VideosByLog; uuid: string }) =>
      usePlayClimbLogs({ climb: { ...climb, uuid }, logs, source }),
    { initialProps: { source: none as VideosByLog, uuid: 'climb-1' } },
  );
  result.current('log', there(ownVideosNow(['log'], { rows: [], isAnswered: false, audience: null })));
  await soon();
  // The drawer asks for the climb it shows, so nothing more is asked for here.
  expect(phone.asked).toEqual([]);
  // The thread of a log in the logbook: no drawer is under it.
  expect(app.opened.mock.lastCall?.[0]).not.toHaveProperty('isFromClimb');
  rerender({ source: answer, uuid: 'climb-2' });
  expect(keys(opened())).toEqual(['attempt-try']);
  rerender({ source: answer, uuid: 'climb-1' });
  expect(keys(opened())).toEqual(['attempt-try', 'post']);
});

it('still passes it on when the thread it was opened from let go of the climb before the player opened', async () => {
  phone.clips.set('log', [saved('try')]);
  const post = myRow({ id: 'post', logUuid: 'log' });
  const answer = { byLog: new Map([['log', [post]]]), own: [post], isAnswered: true, isComing: false };
  const slowBurn = { boardName: 'kilter', layoutId: 1, uuid: 'climb-1', name: 'Slow Burn' };
  // The thread once it is down: it asks for no climb.
  const closed = { boardName: '', layoutId: null, uuid: '', name: '' };
  const logs = [{ uuid: 'log', angle: 40, is_mirror: false }];
  const { result, rerender } = renderHook(
    ({ climb }: { climb: typeof slowBurn | typeof closed }) => usePlayClimbLogs({ climb, logs, source: COMING }),
    { initialProps: { climb: slowBurn as typeof slowBurn | typeof closed } },
  );
  // The tap opens the player once the thread is down.
  const tap = result.current;
  rerender({ climb: closed });
  tap('log', there(ownVideosNow(['log'], { rows: [], isAnswered: false, audience: null })));
  await soon();
  expect(keys(opened())).toEqual(['attempt-try']);
  phone.climbs.set('climb-1', answer);
  rerender({ climb: closed });
  expect([keys(opened()), phone.asked.at(-1)]).toEqual([['attempt-try', 'post'], 'climb-1']);
  // It has its answer, so nothing more is asked for.
  phone.asked = [];
  rerender({ climb: closed });
  expect(phone.asked).toEqual([]);
});
