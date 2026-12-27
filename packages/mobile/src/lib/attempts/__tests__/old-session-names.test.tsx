// @vitest-environment jsdom
import type { PropsWithChildren } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { VideoTick } from '../../../db/queries/video-ticks-local';
import type { Archive } from '../archive';
import type { ReviewClip } from '../review';
import { climbChoices } from '../../which-climb/climb-choices';
import { useReviewMatches } from '../use-review-matches';

const sources = vi.hoisted(() => ({
  offline: false,
  readVideoTicksLocal: vi.fn(),
  request: vi.fn(),
}));

vi.mock('../../../db', () => ({ getDatabaseHandle: () => ({}) }));
vi.mock('../../../db/use-offline-schema-ready', () => ({ useOfflineSchemaReady: () => true }));
vi.mock('../../../db/queries/video-ticks-local', () => ({ readVideoTicksLocal: sources.readVideoTicksLocal }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => sources.offline }));
vi.mock('../../../providers/logbook-delete-provider', () => ({ usePendingLogbookDeletes: () => new Set() }));
// The newest page of the logbook, which an older session is not on.
vi.mock('../../graphql/hooks/use-you-data', () => ({ useUserAscentsFeed: () => ({ isLoading: false }) }));
vi.mock('../../graphql/use-active-board', () => ({ useActiveBoard: () => ({}) }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: sources.request }) }));
vi.mock('../use-archive', () => ({ useArchiveRevision: () => 0 }));

/** Seven logs of a real session, on a board that is not on the phone. */
const night = (clock: string) => `2026-10-25T${clock}Z`;
const log = (uuid: string, climbUuid: string, clock: string, status: VideoTick['status']): VideoTick => ({
  uuid,
  climbUuid,
  climbedAt: night(clock),
  status,
  boardType: 'kilter',
  climbName: null,
  layoutId: null,
  angle: 35,
  isMirror: false,
  sessionId: 'evening',
});
const logs = [
  log('a1', 'arete', '19:40:03.924', 'attempt'),
  log('a2', 'arete', '19:41:23.623', 'attempt'),
  log('a3', 'arete', '19:41:32.573', 'send'),
  log('b1', 'bulge', '19:43:41.757', 'attempt'),
  log('b2', 'bulge', '19:44:29.54', 'attempt'),
  log('b3', 'bulge', '19:45:20.675', 'send'),
  log('c1', 'crimps', '19:45:56.774', 'attempt'),
];
const names: Record<string, string> = { arete: 'Arete', bulge: 'Bulge', crimps: 'Crimps' };
const answerOf = (ticks: VideoTick[]) => ({
  sessionDetail: {
    ticks: ticks.map(({ uuid, boardType, climbUuid }) => ({
      uuid,
      boardType,
      climbUuid,
      climbName: names[climbUuid],
      layoutId: 8,
    })),
  },
});
const film = (id: string, clock: string, durationMs: number): ReviewClip => ({
  id,
  filmedMs: Date.parse(night(clock)),
  durationMs,
  addedAt: 1,
  bytes: 1,
  width: 720,
  height: 1280,
  project: null,
  outcome: null,
});
const clips = [
  film('first', '19:41:05.000', 16_000),
  film('second', '19:43:18.000', 18_000),
  film('third', '19:44:55.000', 20_000),
];
const archive = {
  key: 'key',
  owner: 'owner',
  current: () => true,
  filedOutcomes: () => Promise.resolve(new Map()),
} as unknown as Archive;

const freshQueries = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
function open(batch = clips, queries = freshQueries()) {
  return renderHook(() => useReviewMatches(archive, batch), {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={queries}>{children}</QueryClientProvider>
    ),
  });
}
const asked = () => sources.request.mock.calls.map(([, variables]) => variables as unknown);

beforeEach(() => {
  vi.resetAllMocks();
  sources.offline = false;
  sources.readVideoTicksLocal.mockResolvedValue(logs);
  sources.request.mockResolvedValue(answerOf(logs));
});
afterEach(cleanup);

describe('videos of a session that is not on the newest logbook page', () => {
  it('names the logs from their session, asking for nothing but that session', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.matches.get('third')?.candidates[0]?.project.climbName).toBe('Bulge'));
    const { candidates, session } = result.current.matches.get('third')!;
    expect(candidates.map(({ project }) => [project.climbName, project.layoutId])).not.toContainEqual(['', null]);
    expect(session).toHaveLength(logs.length);
    expect(asked()).toEqual([{ sessionId: 'evening' }]);
    expect(result.current.loading).toBe(false);
  });

  it('names the logs that the logbook calls "Unknown Climb", and never takes that for the answer', async () => {
    sources.readVideoTicksLocal.mockResolvedValue(
      logs.map((entry) => ({ ...entry, climbName: 'Unknown Climb', layoutId: 8 })),
    );
    const answer = answerOf(logs);
    answer.sessionDetail.ticks = answer.sessionDetail.ticks.map((entry) =>
      entry.climbUuid === 'crimps' ? { ...entry, climbName: 'Unknown Climb' } : entry,
    );
    sources.request.mockResolvedValue(answer);
    const { result } = open();
    await waitFor(() => expect(result.current.matches.get('second')?.suggested?.project.climbName).toBe('Bulge'));
    expect(asked()).toEqual([{ sessionId: 'evening' }]);
    const offered = result.current.matches.get('third')?.candidates.map(({ project }) => project.climbName);
    expect(offered).toContain('');
    expect(offered).not.toContain('Unknown Climb');
    expect(result.current.recent.map(({ project }) => project.climbName).sort()).toEqual(['Arete', 'Bulge']);
  });

  it('matches what is certain, and asks with the close logs first where it is not', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.matches.get('second')?.suggested?.project.climbName).toBe('Bulge'));
    const { matches, outcomes, recent } = result.current;
    expect(matches.get('second')?.suggested?.project.tickUuid).toBe('b1');
    expect(outcomes.get('second')).toEqual({ outcome: 'try', source: 'log' });
    // An attempt and a send of one climb, seconds apart.
    expect(matches.get('first')?.suggested).toBeNull();
    // Two climbs, seconds apart.
    expect(matches.get('third')?.suggested).toBeNull();
    const offered = climbChoices({ current: null, match: matches.get('third'), recent });
    expect(offered.slice(0, 3).map(({ project, kind }) => [project.climbName, project.tickUuid, kind])).toEqual([
      ['Bulge', 'b3', 'nearby'],
      ['Crimps', 'c1', 'nearby'],
      ['Bulge', 'b2', 'nearby'],
    ]);
  });

  it('asks for the day of a log that has no session', async () => {
    const alone = logs.map((entry) => ({ ...entry, sessionId: null }));
    sources.readVideoTicksLocal.mockResolvedValue(alone);
    const { result } = open();
    await waitFor(() => expect(result.current.matches.get('second')?.suggested?.project.climbName).toBe('Bulge'));
    expect(asked()).toEqual([{ sessionId: 'daily:owner:2026-10-25' }]);
  });

  it('does not suggest a climb without its name while that name is on its way', async () => {
    let answer: (response: unknown) => void = () => {};
    sources.request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { result } = open();
    await waitFor(() => expect(sources.request).toHaveBeenCalled());
    expect(result.current).toMatchObject({ loading: true, since: -Infinity });
    expect(result.current.matches.get('second')?.suggested).toBeNull();
    expect(result.current.outcomes.size).toBe(0);
    answer(answerOf(logs));
    await waitFor(() => expect(result.current.matches.get('second')?.suggested?.project.climbName).toBe('Bulge'));
    expect(result.current.loading).toBe(false);
  });

  it.each(['offline', 'refused', 'gone'])('keeps matching by the clock when the names are %s', async (why) => {
    sources.offline = why === 'offline';
    if (why === 'refused') {
      sources.request.mockRejectedValue(new Error('no'));
    } else {
      sources.request.mockResolvedValue({ sessionDetail: null });
    }
    const { result } = open();
    await waitFor(() => expect(result.current.matches.get('second')?.suggested?.project.tickUuid).toBe('b1'));
    expect(result.current.loading).toBe(false);
    expect(sources.request).toHaveBeenCalledTimes(why === 'offline' ? 0 : 1);
  });

  it('asks for nothing when the names are known, or no video was filmed near the log', async () => {
    const later = film('later', '23:59:00.000', 5_000);
    const { result, unmount } = open([{ ...later, filmedMs: later.filmedMs! + 24 * 60 * 60_000 }]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    unmount();
    sources.readVideoTicksLocal.mockResolvedValue(
      logs.map((entry) => ({ ...entry, climbName: names[entry.climbUuid], layoutId: 8 })),
    );
    const known = open();
    await waitFor(() => expect(known.result.current.matches.get('second')?.suggested).toBeTruthy());
    expect(sources.request).not.toHaveBeenCalled();
  });

  it('names the closest log of that half day, which is offered when none is near', async () => {
    const { result } = open([film('later', '23:59:00.000', 5_000)]);
    // The last log is a try on a climb that they never sent.
    await waitFor(() => expect(result.current.matches.get('later')?.nearest?.project.climbName).toBe('Crimps'));
    expect(asked()).toEqual([{ sessionId: 'evening' }]);
  });

  // Five evenings, one log and one video each. Every next log is a minute further from its video.
  const day = 24 * 60 * 60_000;
  const firstLog = Date.parse(logs[0].climbedAt);
  const days = [0, 1, 2, 3, 4].map((number) => ({
    ...logs[0],
    uuid: `log${number}`,
    sessionId: `night${number}`,
    climbedAt: new Date(firstLog + number * day + number * 60_000).toISOString(),
  }));
  const evenings = days.map((_, number) => ({ ...clips[0], id: `clip${number}`, filmedMs: firstLog + number * day }));

  it('asks for a few sessions at a time, the closest ones first', async () => {
    sources.readVideoTicksLocal.mockResolvedValue(days);
    const answers: (() => void)[] = [];
    sources.request.mockImplementation(() => new Promise((resolve) => answers.push(() => resolve(answerOf(days)))));
    const { result } = open(evenings);
    const sessions = () => asked().map((variables) => (variables as { sessionId: string }).sessionId);
    await waitFor(() => expect(sessions()).toEqual(['night0', 'night1', 'night2']));
    answers[0]();
    await waitFor(() => expect(sessions()).toEqual(['night0', 'night1', 'night2', 'night3']));
    answers.slice(1).forEach((settle) => settle());
    await waitFor(() => expect(sessions()).toHaveLength(5));
    answers[4]();
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it('never asks for more at once, also when every failed session is asked again', async () => {
    sources.readVideoTicksLocal.mockResolvedValue(days);
    let running = 0;
    let most = 0;
    sources.request.mockImplementation(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      throw new Error('no');
    });
    const queries = freshQueries();
    const { result } = open(evenings, queries);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(sources.request).toHaveBeenCalledTimes(days.length);
    await act(() => queries.refetchQueries({ queryKey: ['sessionLogNames'] }));
    expect(sources.request).toHaveBeenCalledTimes(2 * days.length);
    expect(most).toBe(3);
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it('does not send what was still waiting when the screen closed', async () => {
    sources.readVideoTicksLocal.mockResolvedValue(days);
    const answers: (() => void)[] = [];
    sources.request.mockImplementation(() => new Promise((resolve) => answers.push(() => resolve(answerOf(days)))));
    const { unmount } = open(evenings);
    await waitFor(() => expect(sources.request).toHaveBeenCalledTimes(3));
    unmount();
    answers.forEach((settle) => settle());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sources.request).toHaveBeenCalledTimes(3);
  });

  it('keeps the names it has when the signal drops, and does not wait for the rest', async () => {
    sources.readVideoTicksLocal.mockResolvedValue(days);
    let refuse: () => void = () => {};
    sources.request.mockImplementation((_, { sessionId }: { sessionId: string }) =>
      sessionId === 'night0'
        ? Promise.resolve(answerOf(days))
        : new Promise((_resolve, reject) => {
            const before = refuse;
            refuse = () => {
              before();
              reject(new Error('no'));
            };
          }),
    );
    const { result, rerender } = open(evenings);
    const nameOf = (id: string) => result.current.matches.get(id)?.suggested?.project.climbName;
    await waitFor(() => expect(nameOf('clip0')).toBe('Arete'));
    sources.offline = true;
    rerender();
    expect(nameOf('clip0')).toBe('Arete');
    expect(result.current.loading).toBe(false);
    refuse();
  });

  it.each(['refused', 'gone'])('goes on to the next sessions when the first ones are %s', async (why) => {
    sources.readVideoTicksLocal.mockResolvedValue(days);
    sources.request.mockImplementation((_, { sessionId }: { sessionId: string }) => {
      if (sessionId === 'night4') {
        return Promise.resolve(answerOf(days));
      }
      return why === 'refused' ? Promise.reject(new Error('no')) : Promise.resolve({ sessionDetail: null });
    });
    const { result } = open(evenings);
    await waitFor(() => expect(result.current.matches.get('clip4')?.suggested?.project.climbName).toBe('Arete'));
    expect(sources.request).toHaveBeenCalledTimes(days.length);
    expect(result.current.loading).toBe(false);
  });
});
