// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionRestCadenceInput, SetSessionRestCadencePayload } from '@boardsesh/shared-schema/generated';
import { getOwnRestPacing } from '../../../hooks/use-effective-rest-pacing';
import { handleCrewCadenceChange, resetCrewCadenceForTests } from '../../../lib/crew-rest-cadence';
import { createCrewRestPublisher } from '../../../lib/crew-rest-publisher';
import { syncRestTimerStagePacing } from '../../../lib/rest-timer-effective';
import { setRestTimerForeground } from '../../../lib/rest-timer-foreground-state';
import {
  getRestTimerState,
  invalidateRestTimerAcceptedTick,
  resetRestTimerStoreForTests,
  subscribeLocalRestTimerActions,
} from '../../../lib/rest-timer-store';
import { resetServerClock } from '../../../lib/server-clock';
import { RestTimerAutoAdvanceScheduler } from '../RestTimerAutoAdvanceScheduler';

const sessionId = 'crew';
let wall = 'first';
const nextClimb = vi.fn();
const claim = vi.fn<() => Promise<SetSessionRestCadencePayload | null>>();
const current = () => ({ currentClimbQueueItem: { uuid: wall }, queue: [], sessionId });
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove: vi.fn() }) } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../settings', () => ({ getSetting: () => false, useSetting: () => [false] }));
vi.mock('../../../lib/clock', () => ({ nowMs: () => Date.now() }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../../../lib/rest-timer-cues', () => ({ playRestTimerCue: vi.fn() }));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({}) }));
vi.mock('../../../lib/playlists/track-pager', () => ({ canLoadMoreOfTrack: () => false }));
vi.mock('../../play-drawer/use-track-paging', () => ({ useTrackPaging: vi.fn() }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: vi.fn() }));
vi.mock('../../../hooks/use-session-timer-driver', () => ({
  useSessionTimerDriver: () => ({ role: 'holder', canAdvanceQueue: true }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../providers/queue/use-reachable-board-keys', () => ({ useReachableBoardKeys: () => new Set() }));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueData: () => current(),
  usePlaylistSuggestionSource: () => null,
  useQueueActions: () => ({ getQueueSnapshot: current, nextClimb, setSessionRestCadence: claim }),
}));
vi.mock('@boardsesh/play-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/play-view')>()),
  resolveTrackListClimbUuid: () => null,
  resolveTrackPosition: () => null,
  computeNavigationStateWithSuggestions: () => ({ canNext: true }),
}));

const start = 1_800_000_000_000;
const pacing = {
  mode: 'afterTick',
  source: 'stage',
  targetSeconds: 60,
  advanceOn: 'send',
  autoAdvance: true,
} as const;

function change(tickAcceptanceId: string, revision: number, item = wall) {
  return {
    isSnapshot: false,
    action: 'TICK' as const,
    revision,
    serverNow: String(Date.now()),
    restCadence: {
      ...pacing,
      isRunning: true,
      pausedElapsedSeconds: 0,
      anchorAt: String(start),
      tickAcceptedAt: String(start),
      tickAcceptanceId,
      lastTickQueueItemUuid: item,
      lastTickStatus: 'send',
      setByParticipantId: 'peer',
    },
  };
}

function receive(event: ReturnType<typeof change>) {
  act(() => {
    handleCrewCadenceChange(event, { sessionId, ownParticipantId: 'self', receivedAtMs: Date.now() });
  });
}

function stage(item: string, seconds = 60) {
  act(() => {
    syncRestTimerStagePacing(
      {
        ...pacing,
        sessionId,
        queueItemUuid: item,
        stageId: 'block',
        kind: 'limitBouldering',
        closesSet: false,
        targetSeconds: seconds,
        stagePacing: { mode: 'afterTick', restSeconds: seconds, advanceOn: 'send' },
      },
      Date.now(),
    );
  });
}

function renderHolder() {
  const { rerender } = render(<RestTimerAutoAdvanceScheduler />);
  return (item: string) => {
    wall = item;
    rerender(<RestTimerAutoAdvanceScheduler />);
  };
}

const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const requests: SessionRestCadenceInput[] = [];
let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  wall = 'first';
  setRestTimerForeground(true);
  resetRestTimerStoreForTests();
  resetCrewCadenceForTests();
  resetServerClock();
  nextClimb.mockReset();
  claim.mockReset().mockResolvedValue(null);
  requests.length = 0;
  const publisher = createCrewRestPublisher({
    sessionId,
    getState: getRestTimerState,
    getOwnPacing: getOwnRestPacing,
    getOwnParticipantId: () => 'self',
    report: vi.fn(),
    nowMs: Date.now,
    send: async (input) => {
      requests.push(input);
      return null;
    },
  });
  const unsubscribe = subscribeLocalRestTimerActions(publisher.handleLocalAction);
  stop = () => {
    unsubscribe();
    publisher.dispose();
  };
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe('a shared tick and the local stage arrive out of order', () => {
  it.each(['before', 'during'])(
    'retains a new tick that arrived %s the debounce even with an equal revision reply',
    async (order) => {
      receive(change('old', 1));
      const move = renderHolder();
      move('second');
      const incoming = change('incoming', 2);
      if (order === 'before') {
        receive(incoming);
      }
      stage('second');
      if (order === 'during') {
        receive(incoming);
      }
      await advance(400);
      receive(incoming);
      expect(getRestTimerState().anchorMs).toBe(start);
      expect(getRestTimerState().qualifyingTickAcceptedAtMs).toBe(start);
      expect(requests).toEqual([expect.objectContaining({ anchor: 'CLEAR', tickQueueItemUuid: 'second' })]);
      expect(requests[0].tickAcceptanceId).not.toBe('incoming');
    },
  );

  it('names the departed visit on a rapid return and accepts a new same-item tick', async () => {
    receive(change('departed', 1));
    const move = renderHolder();
    move('second');
    stage('second');
    move('first');
    stage('first');
    receive(change('new', 2));
    await advance(400);
    expect(requests[0]).toMatchObject({ anchor: 'CLEAR', tickQueueItemUuid: 'first', tickAcceptanceId: 'departed' });
    expect(getRestTimerState().lastTick?.queueItemUuid).toBe('first');
    expect(getRestTimerState().anchorMs).toBe(start);
  });

  it('ties a late KEEP to the exact live tick on this stage', async () => {
    stage('first');
    receive(change('active', 1));
    await advance(10_000);
    stage('first', 0);
    await advance(400);
    expect(requests.at(-1)).toMatchObject({ anchor: 'KEEP', tickQueueItemUuid: 'first', tickAcceptanceId: 'active' });
  });

  it('rejects a re-dated acceptance after backgrounding even for a remote tick', async () => {
    receive(change('expired', 1));
    invalidateRestTimerAcceptedTick();
    await advance(10_000);
    const updated = change('expired', 2);
    updated.restCadence.tickAcceptedAt = String(Date.now());
    receive(updated);
    expect(getRestTimerState().qualifyingTickAcceptedAtMs).toBeNull();
  });
});

describe('the holder without the builder’s workout', () => {
  it('waits for a new tick after Next, Previous and a delayed clock update', async () => {
    receive(change('departed', 1));
    const move = renderHolder();
    move('second');
    move('first');
    receive(change('departed', 2));
    await advance(60_000);
    expect(claim).not.toHaveBeenCalled();
    const fresh = change('fresh', 3);
    fresh.restCadence.anchorAt = String(Date.now());
    fresh.restCadence.tickAcceptedAt = String(Date.now());
    receive(fresh);
    claim.mockResolvedValue(null);
    await advance(60_000);
    expect(claim).toHaveBeenCalledOnce();
  });

  it('lets a peer earn a new advance on returning after a successful FIRE', async () => {
    receive(change('spent', 1));
    const move = renderHolder();
    const fired = change('spent', 2);
    claim.mockResolvedValueOnce({
      applied: true,
      change: {
        ...fired,
        action: 'FIRE',
        serverNow: String(start + 60_000),
        restCadence: {
          ...fired.restCadence,
          anchorAt: null,
          tickAcceptedAt: null,
          lastTickQueueItemUuid: null,
          lastTickStatus: null,
          lastFiredBeatAt: String(start + 60_000),
        },
      },
    });
    await advance(60_000);
    expect(nextClimb).toHaveBeenCalledOnce();
    move('second');
    move('first');
    await advance(100);
    const peerTick = change('fresh', 3);
    peerTick.restCadence.anchorAt = String(Date.now());
    peerTick.restCadence.tickAcceptedAt = String(Date.now());
    receive({ ...change('snapshot', 3), isSnapshot: true });
    expect(getRestTimerState().advancedFromQueueItemUuid).toBe('first');
    receive({ ...change('spent', 4), restCadence: { ...peerTick.restCadence, tickAcceptanceId: 'spent' } });
    expect(getRestTimerState().advancedFromQueueItemUuid).toBe('first');
    receive({ ...peerTick, revision: 5 });
    expect(getRestTimerState().advancedFromQueueItemUuid).toBeNull();
    await advance(60_000);
    expect(claim).toHaveBeenCalledTimes(2);
  });

  it.each(['applied', 'retry'])('discards a late %s response after leaving and returning', async (outcome) => {
    receive(change('departed', 1));
    const move = renderHolder();
    let resolve!: (reply: SetSessionRestCadencePayload) => void;
    claim.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    await advance(60_000);
    expect(claim).toHaveBeenCalledOnce();
    move('second');
    move('first');
    resolve({ applied: outcome === 'applied', change: change('departed', 1) });
    await advance(500);
    expect(claim).toHaveBeenCalledOnce();
    expect(nextClimb).not.toHaveBeenCalled();
  });
});
