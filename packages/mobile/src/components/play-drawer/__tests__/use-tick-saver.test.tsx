// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { logbookClimbAngleKey, type LogbookEntry, type SaveTickOptions } from '@boardsesh/board-react';
import { MIN_ATTEMPT_COUNT } from '@boardsesh/play-view';

// The save contract shared by Quick Tick and one-tap workout logging.
const CLIMB_UUID = 'climb-1';
const ANGLE = 40;
const NOW_MS = 1_760_000_000_000;

// In the order that a save causes them.
const callLog = vi.hoisted(() => [] as string[]);

const saveMock = vi.hoisted(() => {
  const state = {
    failure: null as unknown,
    isPending: false,
    result: undefined as { savedTick: { uuid: string } } | undefined,
    boardNames: [] as Array<string | null>,
    /** Runs between the mutate call and its outcome: the wall moving while a save is in flight. */
    whileSaving: null as (() => void) | null,
  };
  return {
    state,
    // Settles before it returns, so the side effects are done when save() returns. The real promise settles later:
    // see use-workout-one-tap.test.tsx, also for a caller that is gone by then.
    mutateAsync: vi.fn((_input: unknown) => {
      state.whileSaving?.();
      return {
        // oxlint-disable-next-line unicorn/no-thenable -- a save double that settles before it returns
        then: (onSaved: (result: unknown) => void, onFailed: (error: unknown) => void) => {
          if (state.failure) {
            onFailed(state.failure);
          } else {
            onSaved(state.result);
          }
        },
      };
    }),
  };
});

const boardState = vi.hoisted(() => ({ current: null as unknown }));
const presenceState = vi.hoisted(() => ({ enabled: false, boardId: null as number | null }));
type TestBoard = {
  uuid?: string;
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  gymUuid?: string | null;
  ownerId?: string | null;
};
const activeBoardState = vi.hoisted(() => ({ current: null as TestBoard | null }));
const connectivityState = vi.hoisted(() => ({ isOffline: false }));
const localPendingState = vi.hoisted(() => ({ count: 0, boardNames: [] as string[] }));
const settingsState = vi.hoisted(() => ({ restTimerMode: 'afterTick' as 'afterTick' | 'onTheMinute' }));
const privacyState = vi.hoisted(() => ({
  publication: undefined as { audience: 'public' | 'followers' | 'only_me'; privacyRevision: number } | undefined,
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@boardsesh/analytics', async (importOriginal) => {
  const { boardTypeProperty } = await importOriginal<typeof import('@boardsesh/analytics')>();
  return {
    boardTypeProperty,
    SHARED_EVENTS: { QuickTickFailed: 'Quick Tick Failed', TickLogged: 'Tick Logged' },
  };
});
vi.mock('@boardsesh/board-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/board-react')>();
  return {
    ...actual,
    useOptionalBoardActions: () => boardState.current,
    useOptionalBoardLogbook: () => boardState.current,
    useSaveTick: (boardName: string | null) => {
      saveMock.state.boardNames.push(boardName);
      return { mutateAsync: saveMock.mutateAsync, isPending: saveMock.state.isPending };
    },
  };
});
vi.mock('../../../providers/board-presence-provider', () => ({
  useBoardPresenceControls: () => presenceState,
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: activeBoardState.current }),
}));
// What each gym's listing answers, by gym uuid. A gym missing here has not answered yet. The real
// `useGymWallKeys` reads it for the board the form opened on.
const gymListingState = vi.hoisted(() => ({
  byGym: new Map<string, { boards: TestBoard[]; isPlaceholderData?: boolean }>(),
}));
vi.mock('../../../lib/graphql/hooks/use-gym-boards', () => ({
  useGymBoards: (gymUuid: string | null) => {
    const answer = gymUuid == null ? undefined : gymListingState.byGym.get(gymUuid);
    return { data: answer?.boards, isPlaceholderData: answer?.isPlaceholderData ?? false };
  },
}));
// The signed-in climber and their own and followed boards.
const climberBoardsState = vi.hoisted(() => ({
  viewerUserId: 'climber-1' as string | null,
  boards: [] as Array<{ uuid: string; boardType: string; layoutId: number; gymUuid: string | null; ownerId: string }>,
}));
vi.mock('../../../hooks/use-climber-boards', () => ({
  useClimberBoards: () => ({ viewerUserId: climberBoardsState.viewerUserId, boards: climberBoardsState.boards }),
}));
vi.mock('../../../lib/session-timer/tick-events', () => ({
  noteSessionTimerTick: vi.fn(() => {
    callLog.push('sessionTimer');
  }),
}));
vi.mock('../../../hooks/use-local-ticks', () => ({
  useLocalPendingTicks: (_climbUuid: string, boardName: string) => {
    localPendingState.boardNames.push(boardName);
    return { data: localPendingState.count };
  },
}));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => connectivityState.isOffline }));
vi.mock('../../../lib/analytics', () => ({
  track: vi.fn((eventName: string) => {
    callLog.push(`track:${eventName}`);
  }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticSuccess: vi.fn(), hapticError: vi.fn() }));
// Moved on by a save that lands late (`saveMock.state.whileSaving`); back to NOW_MS before each test.
const clockState = vi.hoisted(() => ({ nowMs: 0 }));
vi.mock('../../../lib/clock', () => ({ nowMs: () => clockState.nowMs }));
vi.mock('../../../settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../settings')>();
  return {
    ...actual,
    getSetting: (key: string) => (key === 'restTimerMode' ? settingsState.restTimerMode : undefined),
  };
});
// The real store underneath, so a test can read what a tick did to the wall's
// advance rule; it ignores every tick until something arms it.
vi.mock('../../../lib/rest-timer-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/rest-timer-store')>();
  return {
    ...actual,
    noteRestTimerTick: vi.fn((...args: Parameters<typeof actual.noteRestTimerTick>) => {
      callLog.push('restTimer');
      actual.noteRestTimerTick(...args);
    }),
  };
});
vi.mock('../../../lib/workout-run-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/workout-run-store')>();
  return { ...actual, noteWorkoutRunTick: vi.fn(() => void callLog.push('workoutRun')) };
});
vi.mock('../../privacy/use-publication-audience', () => ({
  usePublicationAudience: () => ({
    enabled: false,
    isPrivate: false,
    audience: 'public',
    publication: privacyState.publication,
    chooseAudience: () => {},
  }),
}));

import { useTickSaver, useHasPriorTickHistory, type TickSaveFields, type UseTickSaverInput } from '../use-tick-saver';
import { track } from '../../../lib/analytics';
import { captureAuthCredentialGeneration } from '../../../lib/auth-store';
import { keepWayBack, takeWayBack } from '../../../lib/climb-videos/way-back';
import { hapticError } from '../../../lib/haptics';
import {
  applyRestTimerStagePacing,
  armRestTimer,
  getRestTimerState,
  noteRestTimerTick,
  pauseRestTimer,
  resetRestTimer,
  resetRestTimerStoreForTests,
} from '../../../lib/rest-timer-store';
import { noteWorkoutRunTick } from '../../../lib/workout-run-store';
import { QueueActionsContext } from '../../../providers/queue/queue-contexts';
import { restAdvanceAllowed, type RestTimerStagePacing } from '../../../lib/rest-timer-pacing';
import { getAutoAdvanceDeadlineMs } from '../../../lib/rest-timer-auto-advance';
import { noteSessionTimerTick } from '../../../lib/session-timer/tick-events';
import { clearSprayWallRegistry, registerSprayWall, setSprayWallLoader } from '../../../lib/spray/spray-wall-registry';

const SAVER_INPUT: UseTickSaverInput = {
  climbUuid: CLIMB_UUID,
  boardName: 'kilter',
  layoutId: 1,
  sessionId: 'session-1',
  surface: 'mobile_quick_tick',
};

function fields(overrides: Partial<TickSaveFields> = {}): TickSaveFields {
  return {
    status: 'send',
    attemptCount: 2,
    angle: ANGLE,
    isMirror: false,
    isBenchmark: false,
    quality: null,
    difficulty: null,
    comment: '',
    climbedAtIso: '2026-10-24T09:30:00.000Z',
    ...overrides,
  };
}

/** The committed current climb, as the queue provider's snapshot reports it, up at `angle`. */
const queueSnapshot = {
  current: null as { uuid: string; climb: { uuid: string; angle?: number } } | null,
};
const getQueueSnapshot = vi.fn(() => ({
  queue: [],
  currentClimbQueueItem: queueSnapshot.current,
  playlistSuggestionSource: null,
}));
const queueActions = { getQueueSnapshot } as unknown as NonNullable<React.ContextType<typeof QueueActionsContext>>;

function renderSaver(overrides: Partial<UseTickSaverInput> = {}, { withQueue = false } = {}) {
  const wrapper = withQueue
    ? ({ children }: { children: ReactNode }) =>
        createElement(QueueActionsContext.Provider, { value: queueActions }, children)
    : undefined;
  return renderHook((props: UseTickSaverInput) => useTickSaver(props), {
    initialProps: { ...SAVER_INPUT, ...overrides },
    wrapper,
  });
}

/** A spray climb on a wall in another building, the climber's active board being a Kilter. */
const SPRAY_SAVER_INPUT: Partial<UseTickSaverInput> = {
  climb: { boardType: 'spray', layoutId: 4300, compatibleSizeIds: [4300] },
  boardName: 'spray',
  layoutId: 4300,
  sizeId: 4300,
  setIds: '1',
};

/** Registers that spray wall, as its fetch landing would, saying where it is when given. */
function registerTestSprayWall(whereabouts?: { gymUuid: string | null; ownerId: string | null }) {
  registerSprayWall(4300, {
    wallUuid: 'unlisted-wall',
    ...(whereabouts ? { whereabouts } : {}),
    angle: 25,
    version: 1,
    versionId: 1,
    photoWidth: 1200,
    photoHeight: 1600,
    photoUrl: 'https://private.example/photo',
    photoThumbUrl: null,
    photoExpiresAt: '2026-09-15T12:15:00.000Z',
    holds: [{ id: 100, cx: 100, cy: 200, r: 18 }],
  });
}

function sentInput(callIndex = 0): SaveTickOptions {
  return saveMock.mutateAsync.mock.calls[callIndex][0] as SaveTickOptions;
}

beforeEach(() => {
  clockState.nowMs = NOW_MS;
  callLog.length = 0;
  saveMock.mutateAsync.mockClear();
  saveMock.state.failure = null;
  saveMock.state.isPending = false;
  saveMock.state.result = undefined;
  saveMock.state.boardNames = [];
  saveMock.state.whileSaving = null;
  queueSnapshot.current = null;
  getQueueSnapshot.mockClear();
  resetRestTimerStoreForTests();
  vi.mocked(noteWorkoutRunTick).mockClear();
  boardState.current = null;
  presenceState.enabled = false;
  presenceState.boardId = null;
  activeBoardState.current = null;
  gymListingState.byGym = new Map();
  climberBoardsState.viewerUserId = 'climber-1';
  climberBoardsState.boards = [];
  clearSprayWallRegistry();
  connectivityState.isOffline = false;
  localPendingState.count = 0;
  localPendingState.boardNames = [];
  settingsState.restTimerMode = 'afterTick';
  privacyState.publication = undefined;
  vi.mocked(track).mockClear();
  vi.mocked(hapticError).mockClear();
  vi.mocked(noteRestTimerTick).mockClear();
  vi.mocked(noteSessionTimerTick).mockClear();
});

describe('useTickSaver save input', () => {
  it('sends the climb, the fields, the session and the board in one tick', () => {
    const { result } = renderSaver();
    const token = keepWayBack(captureAuthCredentialGeneration(), () => {}) ?? '';
    const tick = fields({ quality: 3, difficulty: 18, comment: 'heel hook', isMirror: true, qualityEdited: true });
    expect(result.current.save(tick)).toBe(true);
    // Whoever logged the climb is done with the video they came from.
    expect(takeWayBack(token)).toBeNull();
    expect(saveMock.mutateAsync).toHaveBeenCalledTimes(1);
    expect(sentInput()).toEqual({
      climbUuid: CLIMB_UUID,
      angle: ANGLE,
      isMirror: true,
      status: 'send',
      attemptCount: 2,
      quality: 3,
      difficulty: 18,
      qualityEdited: true,
      difficultyEdited: false,
      opinionAt: expect.any(String),
      isBenchmark: false,
      baseAscensionistCount: undefined,
      comment: 'heel hook',
      climbedAt: '2026-10-24T09:30:00.000Z',
      sessionId: 'session-1',
      layoutId: 1,
    });
  });

  it('clamps the tries to the server rules: a flash is one try, nothing goes below the floor', () => {
    const { result } = renderSaver();

    result.current.save(fields({ status: 'flash', attemptCount: 4 }));
    result.current.save(fields({ status: 'attempt', attemptCount: 0 }));

    expect(sentInput(0)).toMatchObject({ status: 'flash', attemptCount: 1 });
    expect(sentInput(1)).toMatchObject({ status: 'attempt', attemptCount: MIN_ATTEMPT_COUNT });
  });

  it('treats zero stars as no rating', () => {
    const { result } = renderSaver();
    result.current.save(fields({ quality: 0 }));

    expect(sentInput()).toMatchObject({ quality: null });
    expect(track).toHaveBeenCalledWith('Tick Logged', expect.objectContaining({ hasQuality: false }));
  });

  it('leaves the session off a tick logged outside one', () => {
    const { result } = renderSaver({ sessionId: null });

    result.current.save(fields());

    expect(sentInput()).not.toHaveProperty('sessionId');
  });

  it('carries the climber’s privacy choice when there is one', () => {
    privacyState.publication = { audience: 'followers', privacyRevision: 7 };
    const { result } = renderSaver();

    result.current.save(fields());

    expect(sentInput()).toMatchObject({ privacy: { audience: 'followers', privacyRevision: 7 } });
  });

  it('never names a climb version', () => {
    const { result } = renderSaver();

    result.current.save(fields());

    expect(sentInput()).not.toHaveProperty('climbRevision');
  });

  it('sends nothing and says so while a save is still in flight', () => {
    saveMock.state.isPending = true;
    const { result } = renderSaver();
    const token = keepWayBack(captureAuthCredentialGeneration(), () => {}) ?? '';
    expect(result.current.save(fields())).toBe(false);
    expect(result.current.isPending).toBe(true);
    expect(saveMock.mutateAsync).not.toHaveBeenCalled();
    // Nor does a tap that logged nothing end the way back to a video.
    expect(takeWayBack(token)).not.toBeNull();
  });
});

describe('useTickSaver board', () => {
  it('logs on the climb’s own board, which may not be the one the caller named', () => {
    const { result } = renderSaver({ climb: { boardType: 'tension', layoutId: 9 } });

    expect(result.current.tickBoardName).toBe('tension');
    expect(saveMock.state.boardNames.at(-1)).toBe('tension');
  });

  it('stamps the bound wall on a climb that lives on it', () => {
    presenceState.enabled = true;
    presenceState.boardId = 4242;
    activeBoardState.current = { uuid: 'wall-1', boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
    const { result } = renderSaver({ sizeId: 10, setIds: '1,20' });

    result.current.save(fields());

    expect(sentInput()).toMatchObject({ layoutId: 1, sizeId: 10, setIds: '1,20', boardId: 4242, boardUuid: 'wall-1' });
  });

  it('keeps the board it opened on while active, and takes a fresh one for the next climb', () => {
    presenceState.enabled = true;
    presenceState.boardId = 4242;
    activeBoardState.current = { uuid: 'wall-1', boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
    const input = { ...SAVER_INPUT, sizeId: 10, setIds: '1,20', active: true };
    const { result, rerender } = renderSaver(input);

    presenceState.boardId = 777;
    activeBoardState.current = { uuid: 'wall-2', boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
    rerender(input);
    result.current.save(fields());
    expect(sentInput(0)).toMatchObject({ boardId: 4242, boardUuid: 'wall-1' });

    rerender({ ...input, climbUuid: 'climb-2' });
    result.current.save(fields());
    expect(sentInput(1)).toMatchObject({ climbUuid: 'climb-2', boardId: 777, boardUuid: 'wall-2' });
  });

  it('takes a fresh board when it turns active again', () => {
    presenceState.enabled = true;
    presenceState.boardId = 4242;
    activeBoardState.current = { uuid: 'wall-1', boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
    const input = { ...SAVER_INPUT, sizeId: 10, setIds: '1,20' };
    const { result, rerender } = renderSaver({ ...input, active: true });

    rerender({ ...input, active: false });
    presenceState.boardId = 777;
    rerender({ ...input, active: true });
    result.current.save(fields());

    expect(sentInput()).toMatchObject({ boardId: 777 });
  });

  it('names an unlisted spray wall elsewhere, so the server lets the link holder tick it', () => {
    activeBoardState.current = { uuid: 'wall-1', boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
    registerTestSprayWall();
    const { result } = renderSaver(SPRAY_SAVER_INPUT);

    result.current.save(fields({ angle: 25 }));

    // The wall, but no size or sets: the server still files the tick under no
    // board, exactly as before, and only reads the uuid as the capability.
    expect(sentInput()).toMatchObject({ layoutId: 4300, boardUuid: 'unlisted-wall' });
    expect(sentInput()).not.toHaveProperty('sizeId');
    expect(sentInput()).not.toHaveProperty('boardId');
  });

  it('asks for the climb’s spray wall and names it once it lands while the form is open', () => {
    activeBoardState.current = { uuid: 'wall-1', boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
    const loader = vi.fn(async () => {});
    setSprayWallLoader(loader);
    try {
      const { result } = renderSaver({ ...SPRAY_SAVER_INPUT, active: true });
      expect(loader).toHaveBeenCalledWith(4300);

      act(() => registerTestSprayWall());
      result.current.save(fields({ angle: 25 }));

      expect(sentInput()).toMatchObject({ layoutId: 4300, boardUuid: 'unlisted-wall' });
    } finally {
      setSprayWallLoader(null);
    }
  });
});

// #8510: a tick leaves the session only when its board is KNOWN to be in another
// building. The climber stands at gym A's Original, whose listing holds one other
// wall (the Homewall). Gym A's unlisted and private walls are missing from that
// listing, so a board missing from it proves nothing.
describe('useTickSaver session', () => {
  const VIEWER = 'climber-1';
  const GYM_A_ORIGINAL: TestBoard = {
    uuid: 'wall-1',
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    gymUuid: 'gym-a',
    ownerId: 'system',
  };
  const GYM_A_HOMEWALL: TestBoard = { ...GYM_A_ORIGINAL, uuid: 'wall-hw', layoutId: 8, sizeId: 17, setIds: '1' };
  const GYM_B_ORIGINAL: TestBoard = { ...GYM_A_ORIGINAL, uuid: 'wall-b', gymUuid: 'gym-b' };
  const OWN_HOME_TENSION = { uuid: 'home-tension', boardType: 'tension', layoutId: 9, gymUuid: null, ownerId: VIEWER };
  const OWN_HOME_HOMEWALL = { ...OWN_HOME_TENSION, uuid: 'home-homewall', boardType: 'kilter', layoutId: 8 };
  const HOME_TENSION_CLIMB = { boardType: 'tension', layoutId: 9 };
  const HOMEWALL_CLIMB = { boardType: 'kilter', layoutId: 8 };
  const GYM_A_LISTING = { boards: [GYM_A_ORIGINAL, GYM_A_HOMEWALL] };

  beforeEach(() => {
    activeBoardState.current = GYM_A_ORIGINAL;
    gymListingState.byGym = new Map([['gym-a', GYM_A_LISTING]]);
    climberBoardsState.boards = [OWN_HOME_TENSION];
  });

  it.each([
    { board: 'the active board', climb: { boardType: 'kilter', layoutId: 1 }, wall: null, sessionId: 'session-1' },
    { board: 'another wall the gym lists', climb: HOMEWALL_CLIMB, wall: null, sessionId: 'session-1' },
    {
      board: 'an unlisted spray wall at this gym',
      climb: SPRAY_SAVER_INPUT.climb,
      wall: { gymUuid: 'gym-a', ownerId: 'gym-a-setter' },
      sessionId: 'session-1',
    },
    { board: 'the climber’s own home board', climb: HOME_TENSION_CLIMB, wall: null, sessionId: undefined },
    {
      board: 'a spray wall at another gym',
      climb: SPRAY_SAVER_INPUT.climb,
      wall: { gymUuid: 'gym-b', ownerId: 'gym-b-owner' },
      sessionId: undefined,
    },
    {
      board: 'the climber’s own spray wall at no gym',
      climb: SPRAY_SAVER_INPUT.climb,
      wall: { gymUuid: null, ownerId: VIEWER },
      sessionId: undefined,
    },
    // Not known to be elsewhere: an unlisted Kilter, Tension or MoonBoard at this
    // gym looks just like one in another building.
    {
      board: 'a model the climber has no board of',
      climb: { boardType: 'moonboard', layoutId: 2 },
      wall: null,
      sessionId: 'session-1',
    },
    { board: 'a spray wall not loaded yet', climb: SPRAY_SAVER_INPUT.climb, wall: null, sessionId: 'session-1' },
  ])('a tick on $board carries session $sessionId', ({ climb, wall, sessionId }) => {
    if (wall) {
      registerTestSprayWall(wall);
    }
    const { result } = renderSaver({ climb });

    result.current.save(fields());

    expect(sentInput().sessionId).toBe(sessionId);
  });

  // A listing that is not the gym's answer cannot say a Kilter, Tension or
  // MoonBoard is missing from this room, so the climber's own board of that
  // model at home is not taken to be the one they climbed.
  it.each([
    { listing: 'has not answered', answer: null },
    { listing: 'is a private gym’s, with no boards', answer: { boards: [] } },
    {
      listing: 'is the stand-in built from the climber’s boards',
      answer: { ...GYM_A_LISTING, isPlaceholderData: true },
    },
  ])('keeps the session for the climber’s own home model while the listing $listing', ({ answer }) => {
    gymListingState.byGym = answer ? new Map([['gym-a', answer]]) : new Map();
    const { result } = renderSaver({ climb: HOME_TENSION_CLIMB });

    result.current.save(fields());

    expect(sentInput().sessionId).toBe('session-1');
  });

  it('hands the rest timer no queue item for a tick from another building', () => {
    queueSnapshot.current = { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: ANGLE } };
    const { result } = renderSaver({ climb: HOME_TENSION_CLIMB }, { withQueue: true });

    result.current.save(fields());

    expect(noteRestTimerTick).toHaveBeenCalledWith(
      '2026-10-24T09:30:00.000Z',
      'afterTick',
      NOW_MS,
      { status: 'send', queueItemUuid: null },
      NOW_MS,
    );
  });

  it('keeps a tick from another building out of the session’s workout log too', () => {
    queueSnapshot.current = { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: ANGLE } };
    const { result } = renderSaver({ climb: HOME_TENSION_CLIMB }, { withQueue: true });

    result.current.save(fields());

    expect(sentInput()).not.toHaveProperty('sessionId');
    expect(noteWorkoutRunTick).not.toHaveBeenCalled();
  });

  // The sheet can open before the listing, the climber's boards or the spray
  // wall have loaded. Each save judges with what has landed by then, against
  // the board the sheet opened on, and keeps the session until it says where
  // the board is.
  describe('when what places the board lands after the sheet opened', () => {
    beforeEach(() => {
      gymListingState.byGym = new Map();
      climberBoardsState.boards = [];
      setSprayWallLoader(vi.fn(async () => {}));
    });
    afterEach(() => {
      setSprayWallLoader(null);
    });

    function openSheet(overrides: Partial<UseTickSaverInput>) {
      const input = { ...SAVER_INPUT, ...overrides, active: true };
      return { input, ...renderSaver(input) };
    }

    it('drops the session at save once the spray wall lands at another gym', () => {
      const { result } = openSheet(SPRAY_SAVER_INPUT);

      act(() => registerTestSprayWall({ gymUuid: 'gym-b', ownerId: 'gym-b-owner' }));
      result.current.save(fields({ angle: 25 }));

      expect(sentInput()).not.toHaveProperty('sessionId');
      expect(sentInput()).toMatchObject({ boardUuid: 'unlisted-wall' });
    });

    // The reviewed bug: the climber's boards land first, with a Homewall at
    // home, and the listing that holds gym A's Homewall lands after.
    it('keeps it for a listed wall whose model the climber also has at home', () => {
      const { input, result, rerender } = openSheet({ climb: HOMEWALL_CLIMB });

      climberBoardsState.boards = [OWN_HOME_HOMEWALL];
      rerender(input);
      result.current.save(fields());
      gymListingState.byGym = new Map([['gym-a', GYM_A_LISTING]]);
      rerender(input);
      result.current.save(fields());

      expect(sentInput(0).sessionId).toBe('session-1');
      expect(sentInput(1).sessionId).toBe('session-1');
    });

    it('drops it once the listing has loaded without the model the climber has at home', () => {
      const { input, result, rerender } = openSheet({ climb: HOME_TENSION_CLIMB });

      climberBoardsState.boards = [OWN_HOME_TENSION];
      rerender(input);
      result.current.save(fields());
      gymListingState.byGym = new Map([['gym-a', GYM_A_LISTING]]);
      rerender(input);
      result.current.save(fields());

      expect(sentInput(0).sessionId).toBe('session-1');
      expect(sentInput(1)).not.toHaveProperty('sessionId');
    });

    it('keeps it once the listing held the board, whatever lands after', () => {
      const { input, result, rerender } = openSheet({ climb: HOMEWALL_CLIMB });

      gymListingState.byGym = new Map([['gym-a', GYM_A_LISTING]]);
      rerender(input);
      // A later refetch answers without the Homewall, and the climber's boards
      // land with a Homewall at home: the sheet already saw it in this room.
      gymListingState.byGym = new Map([['gym-a', { boards: [GYM_A_ORIGINAL] }]]);
      climberBoardsState.boards = [OWN_HOME_HOMEWALL];
      rerender(input);
      result.current.save(fields());

      expect(sentInput().sessionId).toBe('session-1');
    });

    it('judges against the board the sheet opened on, not one picked while it is open', () => {
      const { input, result, rerender } = openSheet(SPRAY_SAVER_INPUT);

      activeBoardState.current = GYM_B_ORIGINAL;
      rerender(input);
      act(() => registerTestSprayWall({ gymUuid: 'gym-b', ownerId: 'gym-b-owner' }));
      result.current.save(fields({ angle: 25 }));

      expect(sentInput()).not.toHaveProperty('sessionId');
    });

    it.each([
      { verdict: 'another gym', wall: { gymUuid: 'gym-b', ownerId: 'gym-b-owner' }, sessionId: undefined },
      { verdict: 'this gym', wall: { gymUuid: 'gym-a', ownerId: 'gym-a-setter' }, sessionId: 'session-1' },
    ])('keeps its verdict ($verdict) when the active board changes after the wall landed', ({ wall, sessionId }) => {
      const { input, result, rerender } = openSheet(SPRAY_SAVER_INPUT);

      act(() => registerTestSprayWall(wall));
      activeBoardState.current = GYM_B_ORIGINAL;
      gymListingState.byGym = new Map([['gym-b', { boards: [GYM_B_ORIGINAL] }]]);
      rerender(input);
      result.current.save(fields({ angle: 25 }));

      expect(sentInput().sessionId).toBe(sessionId);
    });
  });
});

describe('useTickSaver after a save', () => {
  it.each(['pause', 'reset'] as const)('does not restart a timer %sd while the tick save was pending', (control) => {
    armRestTimer('afterTick', NOW_MS, 'session-1');
    const onSaved = vi.fn();
    saveMock.state.whileSaving = () => {
      if (control === 'pause') {
        pauseRestTimer(NOW_MS);
      } else {
        resetRestTimer(NOW_MS);
      }
    };
    const { result } = renderSaver();
    result.current.save(fields(), { onSaved });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(noteSessionTimerTick).toHaveBeenCalledTimes(1);
    expect(noteRestTimerTick).not.toHaveBeenCalled();
  });

  it('runs analytics, then the session timer, then the rest timer, then hands back to the caller', () => {
    saveMock.state.result = { savedTick: { uuid: 'tick-9' } };
    const onSaved = vi.fn(() => {
      callLog.push('saved');
    });
    const { result } = renderSaver();

    result.current.save(fields(), { onSaved });

    expect(callLog).toEqual(['track:Tick Logged', 'sessionTimer', 'restTimer', 'saved']);
    expect(onSaved).toHaveBeenCalledWith('tick-9');
  });

  it('hands the session timer the exact climbedAt it sent', () => {
    const { result } = renderSaver();

    result.current.save(fields({ climbedAtIso: '2026-10-24T09:31:15.000Z' }));

    expect(noteSessionTimerTick).toHaveBeenCalledWith('2026-10-24T09:31:15.000Z', NOW_MS);
  });

  it('anchors the rest timer on the exact climbedAt it sent, in the climber’s cadence', () => {
    settingsState.restTimerMode = 'onTheMinute';
    const { result } = renderSaver();

    result.current.save(fields({ climbedAtIso: '2026-10-24T09:31:15.000Z' }));

    expect(sentInput().climbedAt).toBe('2026-10-24T09:31:15.000Z');
    expect(noteRestTimerTick).toHaveBeenCalledWith(
      '2026-10-24T09:31:15.000Z',
      'onTheMinute',
      NOW_MS,
      { status: 'send', queueItemUuid: null },
      NOW_MS,
    );
  });

  it('anchors in the workout stage’s cadence while one paces the timer', () => {
    settingsState.restTimerMode = 'afterTick';
    const onTheMinuteStage: RestTimerStagePacing = {
      sessionId: 'session-1',
      stageId: 'stage-emom',
      kind: 'onTheMinute',
      queueItemUuid: 'queue-7',
      mode: 'onTheMinute',
      targetSeconds: 60,
      advanceOn: 'deadline',
      closesSet: false,
      stagePacing: { mode: 'onTheMinute', restSeconds: 60 },
    };
    applyRestTimerStagePacing(onTheMinuteStage, NOW_MS, 'none');
    const { result } = renderSaver();

    result.current.save(fields({ climbedAtIso: '2026-10-24T09:31:15.000Z' }));

    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[1]).toBe('onTheMinute');
  });

  it('reports one Tick Logged with the surface and the clamped tries', () => {
    const { result } = renderSaver({ surface: 'mobile_workout_runner', boardName: 'spray', layoutId: 90_412 });

    result.current.save(fields({ status: 'flash', attemptCount: 3, difficulty: 18, gradeName: 'V5', comment: 'x' }));

    expect(vi.mocked(track).mock.calls).toEqual([
      [
        'Tick Logged',
        {
          climbUuid: CLIMB_UUID,
          layoutId: 90_412,
          boardType: 'spray',
          status: 'flash',
          platform: 'mobile',
          surface: 'mobile_workout_runner',
          attemptCount: 1,
          hasQuality: false,
          hasDifficulty: true,
          difficulty: 18,
          grade: 'V5',
          hasComment: true,
        },
      ],
    ]);
  });

  it('adds angleChanged and dateChanged to Tick Logged when the caller passes them', () => {
    const { result } = renderSaver();

    result.current.save(fields({ angleChanged: true, dateChanged: false }));

    expect(vi.mocked(track).mock.calls[0]?.[1]).toMatchObject({ angleChanged: true, dateChanged: false });
  });

  it('counts the tick for the climb on the wall, in the rest timer and the workout log', () => {
    queueSnapshot.current = { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: ANGLE } };
    saveMock.state.result = { savedTick: { uuid: 'tick-9' } };
    const onSaved = vi.fn(() => {
      callLog.push('saved');
    });
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(fields({ status: 'attempt', climbedAtIso: '2026-10-24T09:32:00.000Z' }), { onSaved });

    expect(noteRestTimerTick).toHaveBeenCalledWith(
      '2026-10-24T09:32:00.000Z',
      'afterTick',
      NOW_MS,
      { status: 'attempt', queueItemUuid: 'queue-7' },
      NOW_MS,
    );
    // The tick names the item's climb, so a run that lost it gets it back (#6903).
    expect(noteWorkoutRunTick).toHaveBeenCalledExactlyOnceWith(
      'session-1',
      {
        queueItemUuid: 'queue-7',
        status: 'attempt',
        climbedAt: '2026-10-24T09:32:00.000Z',
        tickUuid: 'tick-9',
      },
      { climbUuid: CLIMB_UUID, angle: ANGLE, isMirror: false },
    );
    expect(callLog).toEqual(['track:Tick Logged', 'sessionTimer', 'restTimer', 'workoutRun', 'saved']);
  });

  it('keeps the climb that was up when the save started, even if the wall moves before it lands', () => {
    queueSnapshot.current = { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: ANGLE } };
    saveMock.state.whileSaving = () => {
      queueSnapshot.current = { uuid: 'queue-8', climb: { uuid: 'climb-2', angle: ANGLE } };
    };
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(fields());

    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[3]).toEqual({ status: 'send', queueItemUuid: 'queue-7' });
    expect(vi.mocked(noteWorkoutRunTick).mock.calls[0]?.[1]).toMatchObject({ queueItemUuid: 'queue-7' });
    expect(getQueueSnapshot).toHaveBeenCalledTimes(1);
  });

  it('counts a tick on any other climb for no queue item, and leaves the workout log alone', () => {
    queueSnapshot.current = { uuid: 'queue-7', climb: { uuid: 'climb-on-the-wall', angle: ANGLE } };
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(fields());

    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[3]).toEqual({ status: 'send', queueItemUuid: null });
    expect(noteWorkoutRunTick).not.toHaveBeenCalled();
  });

  it('keeps a tick dated more than a minute back out of the workout log, and still tells the rest timer', () => {
    queueSnapshot.current = { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: ANGLE } };
    const { result } = renderSaver({}, { withQueue: true });

    // Yesterday's send of the climb on the wall, logged with the date picker:
    // no rep and no try of this workout. The rest timer judges it itself.
    result.current.save(fields({ climbedAtIso: new Date(NOW_MS - 24 * 60 * 60 * 1000).toISOString() }));

    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[3]).toEqual({ status: 'send', queueItemUuid: 'queue-7' });
    expect(noteWorkoutRunTick).not.toHaveBeenCalled();
  });

  it('logs a go whose save lands more than a minute after it was logged: it is judged when logged', () => {
    queueSnapshot.current = { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: ANGLE } };
    const { result } = renderSaver({}, { withQueue: true });
    // The one-tap Fell, climbed now; the save retries for 90 s before it lands.
    saveMock.state.whileSaving = () => {
      clockState.nowMs += 90_000;
    };

    result.current.save(fields({ status: 'attempt', climbedAtIso: new Date(NOW_MS).toISOString() }));

    expect(vi.mocked(noteWorkoutRunTick).mock.calls[0]?.[1]).toMatchObject({
      queueItemUuid: 'queue-7',
      status: 'attempt',
    });
  });

  it('keeps yesterday’s send out of the workout log however fast its save lands', () => {
    queueSnapshot.current = { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: ANGLE } };
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(fields({ climbedAtIso: new Date(NOW_MS - 61_000).toISOString() }));

    expect(noteWorkoutRunTick).not.toHaveBeenCalled();
  });

  it('still logs a tick that lands a whole minute after it was dated', () => {
    queueSnapshot.current = { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: ANGLE } };
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(fields({ climbedAtIso: new Date(NOW_MS - 60_000).toISOString() }));

    expect(vi.mocked(noteWorkoutRunTick).mock.calls[0]?.[1]).toMatchObject({ queueItemUuid: 'queue-7' });
  });

  it('writes no workout log for a tick outside a session', () => {
    queueSnapshot.current = { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: ANGLE } };
    const { result } = renderSaver({ sessionId: null }, { withQueue: true });

    result.current.save(fields());

    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[3]).toEqual({ status: 'send', queueItemUuid: 'queue-7' });
    expect(noteWorkoutRunTick).not.toHaveBeenCalled();
  });

  it('hands back no uuid when the save returned none', () => {
    const onSaved = vi.fn();
    const { result } = renderSaver();

    result.current.save(fields(), { onSaved });

    expect(onSaved).toHaveBeenCalledWith(null);
  });
});

describe('useTickSaver at another angle than the climb is up at', () => {
  /** Limit bouldering on queue-7: a 3:00 rest that moves the wall only after a send. */
  const LIMIT_STAGE: RestTimerStagePacing = {
    sessionId: 'session-1',
    stageId: 'stage-limit',
    kind: 'limitBouldering',
    queueItemUuid: 'queue-7',
    mode: 'afterTick',
    targetSeconds: 180,
    advanceOn: 'send',
    closesSet: false,
    stagePacing: { mode: 'afterTick', restSeconds: 180, advanceOn: 'send' },
  };
  const SENT_NOW = new Date(NOW_MS).toISOString();

  /** The limit climb up at 40°, the rest timer armed and paced by its stage. */
  function limitClimbOnTheWall(climb: { uuid: string; angle?: number } = { uuid: CLIMB_UUID, angle: ANGLE }) {
    queueSnapshot.current = { uuid: 'queue-7', climb };
    armRestTimer('afterTick', NOW_MS, 'session-1');
    applyRestTimerStagePacing(LIMIT_STAGE, NOW_MS, 'none');
  }

  /** Whether the timer would move the wall on from queue-7, and when. */
  function advance(): { allowed: boolean; deadlineMs: number | null } {
    const { lastTick, anchorMs, lastFiredDeadlineMs } = getRestTimerState();
    return {
      allowed: restAdvanceAllowed({ advanceOn: 'send', currentQueueItemUuid: 'queue-7', lastTick }),
      deadlineMs: getAutoAdvanceDeadlineMs({
        mode: 'afterTick',
        anchorMs,
        targetSeconds: 180,
        nowMs: NOW_MS,
        lastFiredDeadlineMs,
      }),
    };
  }

  it('saves a send picked at another angle, but it counts for no queue item and never moves the wall', () => {
    limitClimbOnTheWall();
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(fields({ angle: 30, climbedAtIso: SENT_NOW }));

    expect(sentInput()).toMatchObject({ climbUuid: CLIMB_UUID, angle: 30, status: 'send' });
    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[3]).toEqual({ status: 'send', queueItemUuid: null });
    expect(noteWorkoutRunTick).not.toHaveBeenCalled();
    expect(getRestTimerState().lastTick).toBeNull();
    expect(advance().allowed).toBe(false);
  });

  it('counts the same send at the angle the climb is up at, and the wall moves on after the rest', () => {
    limitClimbOnTheWall();
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(fields({ angle: ANGLE, climbedAtIso: SENT_NOW }));

    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[3]).toEqual({ status: 'send', queueItemUuid: 'queue-7' });
    expect(vi.mocked(noteWorkoutRunTick).mock.calls[0]?.[1]).toMatchObject({ queueItemUuid: 'queue-7' });
    expect(advance()).toEqual({ allowed: true, deadlineMs: NOW_MS + 180_000 });
  });

  it('counts no queue item when the climb on the wall carries no angle', () => {
    limitClimbOnTheWall({ uuid: CLIMB_UUID });
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(fields({ angle: ANGLE, climbedAtIso: SENT_NOW }));

    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[3]).toEqual({ status: 'send', queueItemUuid: null });
    expect(noteWorkoutRunTick).not.toHaveBeenCalled();
    expect(advance().allowed).toBe(false);
  });
});

describe('useTickSaver when the save lands more than a minute after the go', () => {
  /** Limit bouldering on queue-7: a 3:00 rest that moves the wall only after a send. */
  const LIMIT_STAGE: RestTimerStagePacing = {
    sessionId: 'session-1',
    stageId: 'stage-limit',
    kind: 'limitBouldering',
    queueItemUuid: 'queue-7',
    mode: 'afterTick',
    targetSeconds: 180,
    advanceOn: 'send',
    closesSet: false,
    stagePacing: { mode: 'afterTick', restSeconds: 180, advanceOn: 'send' },
  };
  const SAVE_LATENCY_MS = 90_000;

  function limitClimbOnTheWall() {
    queueSnapshot.current = { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: ANGLE } };
    armRestTimer('afterTick', NOW_MS, 'session-1');
    applyRestTimerStagePacing(LIMIT_STAGE, NOW_MS, 'none');
    // The save retries for 90 s (an offline queue, the gym's wifi) before it lands.
    saveMock.state.whileSaving = () => {
      clockState.nowMs += SAVE_LATENCY_MS;
    };
  }

  function wallMoveAllowed(): boolean {
    const { lastTick } = getRestTimerState();
    return restAdvanceAllowed({ advanceOn: 'send', currentQueueItemUuid: 'queue-7', lastTick });
  }

  it('judges the go when it was logged: it earns the advance, its rest running from the go itself', () => {
    limitClimbOnTheWall();
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(fields({ climbedAtIso: new Date(NOW_MS).toISOString() }));

    expect(noteRestTimerTick).toHaveBeenCalledWith(
      new Date(NOW_MS).toISOString(),
      'afterTick',
      NOW_MS + SAVE_LATENCY_MS,
      { status: 'send', queueItemUuid: 'queue-7' },
      NOW_MS,
    );
    expect(getRestTimerState()).toMatchObject({
      lastTick: { status: 'send', queueItemUuid: 'queue-7' },
      anchorMs: NOW_MS,
    });
    expect(wallMoveAllowed()).toBe(true);
    expect(vi.mocked(noteWorkoutRunTick).mock.calls[0]?.[1]).toMatchObject({ queueItemUuid: 'queue-7' });
  });

  it('never lets a send dated 2 min before it was logged move the wall, however late its save lands', () => {
    limitClimbOnTheWall();
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(fields({ climbedAtIso: new Date(NOW_MS - 120_000).toISOString() }));

    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[4]).toBe(NOW_MS);
    expect(getRestTimerState().lastTick).toBeNull();
    expect(wallMoveAllowed()).toBe(false);
    expect(noteWorkoutRunTick).not.toHaveBeenCalled();
  });
});

describe('useTickSaver when a save fails', () => {
  function failWith(error: unknown) {
    saveMock.state.failure = error;
    const handlers = { onSaved: vi.fn(), onFailed: vi.fn() };
    const { result } = renderSaver();
    result.current.save(fields(), handlers);
    return handlers;
  }

  it('touches no timer, logs no tick and reports the failure', () => {
    const { onSaved, onFailed } = failWith(new Error('Board is offline'));

    expect(onSaved).not.toHaveBeenCalled();
    expect(onFailed).toHaveBeenCalledWith('Board is offline');
    expect(noteSessionTimerTick).not.toHaveBeenCalled();
    expect(noteRestTimerTick).not.toHaveBeenCalled();
    expect(noteWorkoutRunTick).not.toHaveBeenCalled();
    expect(hapticError).toHaveBeenCalledTimes(1);
    expect(vi.mocked(track).mock.calls).toEqual([
      ['Quick Tick Failed', { climbUuid: CLIMB_UUID, layoutId: 1, surface: 'mobile_quick_tick' }],
    ]);
  });

  it('says the privacy choice went stale on a revision conflict', () => {
    const { onFailed } = failWith(
      Object.assign(new Error('conflict'), { extensions: { code: 'PRIVACY_REVISION_CONFLICT' } }),
    );

    expect(onFailed).toHaveBeenCalledWith('privacy.revisionChanged');
  });

  it('says it in the climber’s language while offline', () => {
    connectivityState.isOffline = true;

    const { onFailed } = failWith(new Error('Network request failed'));

    expect(onFailed).toHaveBeenCalledWith('mobile.logAscent.offlineErrorMessage');
  });

  it('says the climb was deleted on CLIMB_NOT_FOUND', () => {
    const { onFailed } = failWith(
      Object.assign(new Error('Climb not found'), { extensions: { code: 'CLIMB_NOT_FOUND' } }),
    );

    expect(onFailed).toHaveBeenCalledWith('mobile.logAscent.climbDeletedMessage');
  });

  it('uses the first send hint when the grade shown before saving was stale', () => {
    const { onFailed } = failWith({
      extensions: { code: 'BAD_USER_INPUT', reason: 'SPRAY_CLIMB_GRADE_REQUIRED' },
    });
    expect(onFailed).toHaveBeenCalledWith('mobile.tick.firstAscent');
  });

  it('falls back to the catalog message when the failure carries none', () => {
    const { onFailed } = failWith(new Error(''));

    expect(onFailed).toHaveBeenCalledWith('mobile.logAscent.errorMessage');
  });
});

describe('useHasPriorTickHistory', () => {
  function logbook(entries: Array<[number, number]>, fetched = true) {
    return {
      logbook: [],
      logbookByClimbAngle: new Map<string, LogbookEntry[]>(
        entries.map(([angle, count]) => [
          logbookClimbAngleKey(CLIMB_UUID, angle),
          Array.from({ length: count }, () => ({ climb_uuid: CLIMB_UUID, angle }) as unknown as LogbookEntry),
        ]),
      ),
      fetchedLogbookClimbUuids: new Set(fetched ? [CLIMB_UUID] : []),
      getLogbook: vi.fn(),
    };
  }

  function history(angle = ANGLE): boolean {
    return renderHook(() => useHasPriorTickHistory(CLIMB_UUID, 'kilter', angle)).result.current;
  }

  it('is known only once the climb’s logbook has been fetched', () => {
    boardState.current = logbook([[ANGLE, 1]]);
    expect(history()).toBe(true);

    boardState.current = logbook([]);
    expect(history()).toBe(false);
  });

  it('asks about the angle being logged', () => {
    boardState.current = logbook([[ANGLE, 1]]);
    expect(history(45)).toBe(false);
  });

  it('assumes history while it can’t know, so nobody logs a phantom flash', () => {
    boardState.current = null;
    expect(history()).toBe(true);

    boardState.current = logbook([], false);
    expect(history()).toBe(true);
  });

  it('counts a tick still waiting in the outbox', () => {
    boardState.current = logbook([]);
    localPendingState.count = 1;
    expect(history()).toBe(true);
    expect(localPendingState.boardNames.at(-1)).toBe('kilter');
  });

  it('asks the logbook for the climb once per climb', () => {
    const board = logbook([]);
    boardState.current = board;
    const { rerender } = renderHook(
      (props: { climbUuid: string }) => useHasPriorTickHistory(props.climbUuid, 'kilter', ANGLE),
      { initialProps: { climbUuid: CLIMB_UUID } },
    );

    rerender({ climbUuid: CLIMB_UUID });
    rerender({ climbUuid: 'climb-2' });

    expect(board.getLogbook.mock.calls).toEqual([[[CLIMB_UUID]], [['climb-2']]]);
  });
});

describe('useTickSaver with no open/close moment', () => {
  it('takes the wall as it is at each save when `active` is left out', () => {
    presenceState.enabled = true;
    presenceState.boardId = null;
    activeBoardState.current = { uuid: 'wall-1', boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
    const input = { ...SAVER_INPUT, sizeId: 10, setIds: '1,20' };
    const { result, rerender } = renderSaver(input);

    result.current.save(fields());
    // The climber binds the wall after the row appeared, on the same climb.
    presenceState.boardId = 4242;
    rerender(input);
    result.current.save(fields());

    expect(sentInput(0)).not.toHaveProperty('boardId');
    expect(sentInput(1)).toMatchObject({ climbUuid: CLIMB_UUID, boardId: 4242, boardUuid: 'wall-1' });
  });
});

describe('useTickSaver queue item', () => {
  it('counts the tick for the queue item the caller names, even after the wall moved on', () => {
    // The wall moved to another climb; the caller knows the tick is for the one it left.
    queueSnapshot.current = { uuid: 'queue-8', climb: { uuid: 'climb-2' } };
    saveMock.state.result = { savedTick: { uuid: 'tick-9' } };
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(
      fields({ status: 'flash', queueItem: { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: ANGLE } } }),
    );

    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[3]).toEqual({ status: 'flash', queueItemUuid: 'queue-7' });
    expect(noteWorkoutRunTick).toHaveBeenCalledExactlyOnceWith(
      'session-1',
      {
        queueItemUuid: 'queue-7',
        status: 'flash',
        climbedAt: '2026-10-24T09:30:00.000Z',
        tickUuid: 'tick-9',
      },
      { climbUuid: CLIMB_UUID, angle: ANGLE, isMirror: false },
    );
    expect(sentInput()).not.toHaveProperty('queueItemUuid');
    expect(sentInput()).not.toHaveProperty('queueItem');
  });

  it('still holds the named queue item to the angle it is up at', () => {
    queueSnapshot.current = { uuid: 'queue-8', climb: { uuid: 'climb-2' } };
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(
      fields({ status: 'flash', queueItem: { uuid: 'queue-7', climb: { uuid: CLIMB_UUID, angle: 25 } } }),
    );

    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[3]).toEqual({ status: 'flash', queueItemUuid: null });
    expect(noteWorkoutRunTick).not.toHaveBeenCalled();
  });

  it('never counts the tick for a named queue item on another climb', () => {
    const { result } = renderSaver({}, { withQueue: true });

    result.current.save(
      fields({ status: 'flash', queueItem: { uuid: 'queue-7', climb: { uuid: 'climb-2', angle: ANGLE } } }),
    );

    expect(vi.mocked(noteRestTimerTick).mock.calls[0]?.[3]).toEqual({ status: 'flash', queueItemUuid: null });
  });
});
