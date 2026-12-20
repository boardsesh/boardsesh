// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { logbookClimbAngleKey, type LogbookEntry } from '@boardsesh/board-react';
import { MIN_ATTEMPT_COUNT } from '@boardsesh/play-view';

// The behavioural half of the create-tick sheet: flash-vs-send derivation, the
// tries clamp, the climbedAt rule, the analytics events and the save-error
// channel. These used to live in quick-tick-bar.test.tsx; they moved with the
// logic when the form state was lifted into this hook, so QuickTickBar could
// become the presentational field stack and LogAscentSheet could put the same
// form's actions in ModalSheet's pinned footer.

const CLIMB_UUID = 'climb-1';
const ANGLE = 40;

const boardState = vi.hoisted(() => ({
  current: null as unknown,
}));

// Grades list returned by useGrades — empty by default (matches most tests,
// which don't exercise grade selection), overridable per-test.
const gradesState = vi.hoisted(() => ({
  current: [] as Array<{ difficultyId: number; name: string }>,
}));

// Stable save mock so a test can assert on the input passed to
// saveTick.mutateAsync. Succeeds by default (so the TickLogged track call and the
// savedRef/onDismiss wiring fire the way the real mutation would); flip
// `failure` to drive the failure path instead. It settles before it returns:
// `then` runs its handler at once, so the save's side effects are done by then.
const saveMock = vi.hoisted(() => {
  const state = { failure: null as Error | null };
  return {
    state,
    mutateAsync: vi.fn((_input: unknown) => ({
      // oxlint-disable-next-line unicorn/no-thenable -- a save double that settles before it returns
      then: (onSaved: (result: unknown) => void, onFailed: (error: unknown) => void) => {
        if (state.failure) {
          onFailed(state.failure);
        } else {
          onSaved(undefined);
        }
      },
    })),
  };
});

const toastMock = vi.hoisted(() => ({ showToast: vi.fn() }));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/graphql/hooks', () => ({ useGrades: () => ({ data: gradesState.current }) }));
// Partial mock: keep the real exports (BOULDER_GRADES et al., pulled in
// transitively via climbed-at.ts → @boardsesh/profile-stats) and override only
// the board-name normaliser.
vi.mock('@boardsesh/board-config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/board-config')>();
  return { ...actual, toBoardName: (name: string) => name };
});
vi.mock('@boardsesh/analytics', async (importOriginal) => {
  // The real `boardTypeProperty`: its closed set is part of what Tick Logged sends.
  const { boardTypeProperty } = await importOriginal<typeof import('@boardsesh/analytics')>();
  return {
    boardTypeProperty,
    SHARED_EVENTS: {
      QuickTickFailed: 'Quick Tick Failed',
      TickLogged: 'Tick Logged',
    },
  };
});
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => toastMock }));
// The hook reads board-presence flags; mock the provider so the test doesn't
// pull in its ws-client → expo-secure-store chain (un-mockable native module).
// Unbound by default, which is what most tests here want — the board-attribution
// suite below binds a wall and asserts which ticks are allowed to carry its id.
const presenceState = vi.hoisted(() => ({ enabled: false, boardId: null as number | null }));
vi.mock('../../../providers/board-presence-provider', () => ({
  useBoardPresenceControls: () => presenceState,
}));
// The stored active board, the same source `board-presence-provider` binds its
// boardId from. The hook compares the tick's board against it to decide whether
// the bound wall's id belongs on this tick.
const activeBoardState = vi.hoisted(() => ({
  current: null as {
    uuid?: string;
    boardType: string;
    layoutId: number;
    sizeId: number;
    setIds: string;
    angle?: number;
  } | null,
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: activeBoardState.current }),
}));
// The gym roster and the climber's boards are queries; these tests run with the
// active board alone.
vi.mock('../../../providers/queue/use-reachable-board-keys', () => ({
  useReachableBoardKeys: () => new Set<string>(),
  useGymWallKeys: () => ({ keys: new Set<string>(), listingKnown: false }),
}));
vi.mock('../../../hooks/use-climber-boards', () => ({
  useClimberBoards: () => ({ viewerUserId: null, boards: [] }),
}));
vi.mock('../../../hooks/use-local-ticks', () => ({ useLocalPendingTicks: () => ({ data: 0 }) }));
// Connectivity drives which save-failure message the form shows (issue #4315).
const connectivityState = vi.hoisted(() => ({ isOffline: false }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => connectivityState.isOffline }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../lib/haptics', () => ({ hapticSuccess: vi.fn(), hapticError: vi.fn() }));

// The board provider: an EMPTY logbook array (so an array scan finds nothing)
// plus a populated `logbookByClimbAngle` Map (the correct O(1) index).
vi.mock('@boardsesh/board-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/board-react')>();
  // The hook reads `getLogbook` from the stable actions context and the
  // `logbookByClimbAngle` index from the volatile logbook context. The fixture
  // object carries both fields, so both hooks resolve to it.
  return {
    ...actual,
    useOptionalBoardActions: () => boardState.current,
    useOptionalBoardLogbook: () => boardState.current,
    useSaveTick: () => ({ mutateAsync: saveMock.mutateAsync, isPending: false }),
  };
});

import { useQuickTickForm, type QuickTickFormInput, type QuickTickDismissSnapshot } from '../use-quick-tick-form';
import { track } from '../../../lib/analytics';
import { armRestTimer, getRestTimerState, resetRestTimerStoreForTests } from '../../../lib/rest-timer-store';
import { SHARED_EVENTS } from '@boardsesh/analytics';

// A DOM stand-in for the sheet: every control the real form exposes, driven
// through the hook's returned callbacks, so the assertions below read the same
// values a climber would see.
function Harness(props: QuickTickFormInput) {
  const form = useQuickTickForm(props);
  return createElement(
    'div',
    null,
    createElement('button', { 'data-testid': 'save', onClick: form.onSave }, form.saveLabel),
    createElement('button', { 'data-testid': 'attempt', onClick: form.onAttempt }),
    createElement('button', {
      'data-testid': 'tries-increment',
      onClick: () => form.onTriesSelect(form.tickState.attemptCount + 1),
    }),
    createElement('button', {
      'data-testid': 'tries-decrement',
      disabled: form.tickState.attemptCount <= MIN_ATTEMPT_COUNT,
      onClick: () => form.onTriesSelect(Math.max(MIN_ATTEMPT_COUNT, form.tickState.attemptCount - 1)),
    }),
    createElement('span', { 'data-testid': 'tries-value' }, String(form.tickState.attemptCount)),
    createElement('button', {
      'data-testid': 'grade-select',
      onClick: () => form.onGradeSelect(gradesState.current[0]?.difficultyId),
    }),
    createElement('button', {
      'data-testid': 'climbedat-date',
      onClick: () => form.onClimbedAtChange(new Date('2025-03-15T12:00:00.000Z')),
    }),
    createElement('span', { 'data-testid': 'climbed-at-edited' }, String(form.climbedAtEdited)),
    createElement('button', { 'data-testid': 'future-adjusted', onClick: form.onFutureAdjusted }),
    createElement('span', { 'data-testid': 'ascent-type' }, form.ascentType),
    createElement('span', { 'data-testid': 'last-error' }, form.lastError ?? ''),
    createElement('span', { 'data-testid': 'first-ascent' }, String(form.firstAscent)),
    createElement('span', { 'data-testid': 'save-blocked' }, String(form.saveBlockedByGrade)),
    createElement('span', { 'data-testid': 'consensus-id' }, String(form.consensusDifficultyId ?? '')),
    createElement('span', { 'data-testid': 'angle' }, String(form.angle)),
    createElement('span', { 'data-testid': 'opening-angle' }, String(form.openingAngle)),
    createElement('button', { 'data-testid': 'angle-45', onClick: () => form.onAngleSelect(45) }),
    createElement('button', { 'data-testid': 'angle-40', onClick: () => form.onAngleSelect(ANGLE) }),
  );
}

function renderForm(overrides: Partial<QuickTickFormInput> = {}) {
  return render(
    createElement(Harness, {
      climbUuid: CLIMB_UUID,
      boardName: 'kilter',
      angle: ANGLE,
      isMirror: false,
      isBenchmark: false,
      baseAscensionistCount: 37,
      onDismiss: vi.fn(),
      ...overrides,
    }),
  );
}

/** The number the tries control is currently showing the climber. */
function displayedTries(container: HTMLElement): number {
  return Number(container.querySelector('[data-testid="tries-value"]')?.textContent);
}

function saveLabel(container: HTMLElement): string {
  return container.querySelector('[data-testid="save"]')?.textContent ?? '';
}

/** Board fixture with a mounted provider and NO history for this climb+angle. */
function boardWithoutHistory() {
  return {
    logbook: [],
    logbookByClimbAngle: new Map<string, LogbookEntry[]>(),
    // Fetched and genuinely empty — the only state in which an empty index may
    // be read as "no history".
    fetchedLogbookClimbUuids: new Set([CLIMB_UUID]),
    getLogbook: vi.fn(),
  };
}

/** Board fixture with a mounted provider and one prior tick for this climb+angle. */
function boardWithHistory() {
  const tick = { climb_uuid: CLIMB_UUID, angle: ANGLE } as unknown as LogbookEntry;
  return {
    logbook: [tick],
    logbookByClimbAngle: new Map<string, LogbookEntry[]>([[logbookClimbAngleKey(CLIMB_UUID, ANGLE), [tick]]]),
    fetchedLogbookClimbUuids: new Set([CLIMB_UUID]),
    getLogbook: vi.fn(),
  };
}

/** Provider mounted, but this climb's logbook fetch hasn't resolved yet. */
function boardWithUnfetchedLogbook() {
  return {
    logbook: [],
    logbookByClimbAngle: new Map<string, LogbookEntry[]>(),
    fetchedLogbookClimbUuids: new Set<string>(),
    getLogbook: vi.fn(),
  };
}

beforeEach(() => {
  saveMock.mutateAsync.mockClear();
  saveMock.state.failure = null;
  toastMock.showToast.mockClear();
  gradesState.current = [];
  presenceState.enabled = false;
  presenceState.boardId = null;
  activeBoardState.current = null;
  connectivityState.isOffline = false;
  vi.mocked(track).mockClear();
  resetRestTimerStoreForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useQuickTickForm hasPriorHistory', () => {
  it('threads the immutable climb count into SaveTickOptions', () => {
    boardState.current = boardWithoutHistory();
    const { getByTestId } = renderForm({ baseAscensionistCount: 37 });

    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ baseAscensionistCount: 37 });
  });

  it('reads the logbookByClimbAngle index, not the raw logbook array', () => {
    const tick = { climb_uuid: CLIMB_UUID, angle: ANGLE } as unknown as LogbookEntry;
    boardState.current = {
      // Empty array: a `.some()` scan would return false → "flash".
      logbook: [],
      // Map index HAS history at this climb+angle → should resolve to "send".
      logbookByClimbAngle: new Map<string, LogbookEntry[]>([[logbookClimbAngleKey(CLIMB_UUID, ANGLE), [tick]]]),
      fetchedLogbookClimbUuids: new Set([CLIMB_UUID]),
      getLogbook: vi.fn(),
    };

    const { container } = renderForm();

    // deriveAscentType(true, 1) === 'send'. The array scan would have said flash.
    expect(container.querySelector('[data-testid="ascent-type"]')?.textContent).toBe('send');
    expect(saveLabel(container)).toBe('playView.tickBar.sendSaveLabel');
  });

  it('falls back to "send" (history assumed) when there is no board provider', () => {
    boardState.current = null;
    const { container } = renderForm();

    expect(saveLabel(container)).toBe('playView.tickBar.sendSaveLabel');
  });

  // #3940: an empty index means "no ticks" only once the fetch has landed.
  // Before that the answer is unknown, and guessing "no history" offers Flash
  // on a climb the climber may have sent many times — a phantom flash is
  // unrecoverable from the row itself, so the unknown state must read as Send.
  it("does not offer Flash while this climb's logbook fetch is still in flight", () => {
    boardState.current = boardWithUnfetchedLogbook();
    const { container } = renderForm();

    expect(saveLabel(container)).toBe('playView.tickBar.sendSaveLabel');
  });

  it('saves a send, not a flash, when tapped before the fetch resolves', () => {
    boardState.current = boardWithUnfetchedLogbook();
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ status: 'send' });
  });

  it('offers Flash once the fetch lands and confirms no history', () => {
    boardState.current = boardWithoutHistory();
    const { container } = renderForm();

    expect(saveLabel(container)).toBe('playView.tickBar.flashSaveLabel');
  });
});

describe('useQuickTickForm climbedAt', () => {
  it('reports an edited date in render, and forgets it on a new climb', () => {
    boardState.current = null;
    const { getByTestId, rerender } = renderForm();
    expect(getByTestId('climbed-at-edited').textContent).toBe('false');

    fireEvent.click(getByTestId('climbedat-date'));
    expect(getByTestId('climbed-at-edited').textContent).toBe('true');

    rerender(
      createElement(Harness, {
        climbUuid: 'another-climb',
        boardName: 'kilter',
        angle: ANGLE,
        isMirror: false,
        isBenchmark: false,
        baseAscensionistCount: 37,
        onDismiss: vi.fn(),
      }),
    );
    expect(getByTestId('climbed-at-edited').textContent).toBe('false');
  });

  it('threads the picked climb date into saveTick instead of always sending now', () => {
    boardState.current = null;
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('climbedat-date'));
    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync).toHaveBeenCalledTimes(1);
    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({
      climbedAt: '2025-03-15T12:00:00.000Z',
    });
  });

  it('logs a fresh save-time now when the date is left untouched', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-03-15T12:00:00.000Z'));
    boardState.current = null;
    const { getByTestId } = renderForm();

    // The sheet stays mounted (PlayDrawer) and time passes without the user
    // touching the date field — the saved timestamp must be save-time now,
    // not the value captured at mount.
    vi.setSystemTime(new Date('2025-03-15T12:10:00.000Z'));

    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync).toHaveBeenCalledTimes(1);
    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({
      climbedAt: '2025-03-15T12:10:00.000Z',
    });
  });

  it('warns through the shared tick catalog when a future pick was pulled back to now', () => {
    boardState.current = null;
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('future-adjusted'));

    expect(toastMock.showToast).toHaveBeenCalledWith('mobile.tick.futureTimeAdjusted', 'warning');
  });
});

describe('useQuickTickForm grade value on Tick Logged', () => {
  it('resolves the picked numeric difficulty id to a human grade label', () => {
    boardState.current = null;
    gradesState.current = [{ difficultyId: 5, name: 'V5' }];
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('grade-select'));
    fireEvent.click(getByTestId('save'));

    expect(track).toHaveBeenCalledWith(
      'Tick Logged',
      expect.objectContaining({ difficulty: 5, grade: 'V5', hasDifficulty: true }),
    );
  });

  it('sends grade: null when no grade was picked', () => {
    boardState.current = null;
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(track).toHaveBeenCalledWith('Tick Logged', expect.objectContaining({ grade: null, difficulty: null }));
  });
});

describe('useQuickTickForm first ascent of a spray climb (#5971)', () => {
  const FIRST_ASCENT = { boardName: 'spray', baseAscensionistCount: 0, consensusGradeName: 'V5' } as const;

  it('needs a grade for a send, and saves once one is picked', () => {
    boardState.current = null;
    gradesState.current = [{ difficultyId: 5, name: 'V5' }];
    const { getByTestId } = renderForm(FIRST_ASCENT);

    expect(getByTestId('first-ascent').textContent).toBe('true');
    expect(getByTestId('save-blocked').textContent).toBe('true');
    fireEvent.click(getByTestId('save'));
    expect(saveMock.mutateAsync).not.toHaveBeenCalled();

    fireEvent.click(getByTestId('grade-select'));
    expect(getByTestId('save-blocked').textContent).toBe('false');
    fireEvent.click(getByTestId('save'));
    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ difficulty: 5 });
  });

  it('offers no default grade: the climb\u2019s grade is not outlined as a consensus', () => {
    gradesState.current = [{ difficultyId: 5, name: 'V5' }];
    const { getByTestId } = renderForm(FIRST_ASCENT);
    expect(getByTestId('consensus-id').textContent).toBe('');
  });

  it('lets an attempt through without a grade', () => {
    boardState.current = null;
    const { getByTestId } = renderForm(FIRST_ASCENT);
    fireEvent.click(getByTestId('attempt'));
    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ status: 'attempt', difficulty: null });
  });

  it('is not a first ascent once somebody has sent it, nor on another board', () => {
    boardState.current = null;
    gradesState.current = [{ difficultyId: 5, name: 'V5' }];
    for (const overrides of [
      { boardName: 'spray', baseAscensionistCount: 1, consensusGradeName: 'V5' },
      { boardName: 'kilter', baseAscensionistCount: 0, consensusGradeName: 'V5' },
    ]) {
      const { getByTestId, unmount } = renderForm(overrides);
      expect(getByTestId('first-ascent').textContent).toBe('false');
      expect(getByTestId('save-blocked').textContent).toBe('false');
      expect(getByTestId('consensus-id').textContent).toBe('5');
      unmount();
    }
  });
});

// #6615: the angle row. The climber's angle is what gets saved; the climb's
// opening stats (consensus grade, send count) belong to the opening angle only.
describe('useQuickTickForm angle', () => {
  function formProps(overrides: Partial<QuickTickFormInput> = {}): QuickTickFormInput {
    return {
      climbUuid: CLIMB_UUID,
      boardName: 'kilter',
      angle: ANGLE,
      isMirror: false,
      isBenchmark: false,
      baseAscensionistCount: 37,
      onDismiss: vi.fn(),
      ...overrides,
    };
  }

  it('opens at the board angle and saves the angle the climber picks', () => {
    boardState.current = null;
    const { getByTestId } = renderForm();
    expect(getByTestId('angle').textContent).toBe(String(ANGLE));

    fireEvent.click(getByTestId('angle-45'));
    expect(getByTestId('angle').textContent).toBe('45');
    expect(getByTestId('opening-angle').textContent).toBe(String(ANGLE));
    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ angle: 45 });
  });

  it('drops the consensus outline at another angle and brings it back at the opening one', () => {
    gradesState.current = [{ difficultyId: 5, name: 'V5' }];
    const { getByTestId } = renderForm({ consensusGradeName: 'V5' });
    expect(getByTestId('consensus-id').textContent).toBe('5');

    fireEvent.click(getByTestId('angle-45'));
    expect(getByTestId('consensus-id').textContent).toBe('');

    fireEvent.click(getByTestId('angle-40'));
    expect(getByTestId('consensus-id').textContent).toBe('5');
  });

  it('asks Flash vs Send about the picked angle, not the opening one', () => {
    // History at 40° only: Send there, Flash at 45°.
    boardState.current = boardWithHistory();
    const { container, getByTestId } = renderForm();
    expect(saveLabel(container)).toBe('playView.tickBar.sendSaveLabel');

    fireEvent.click(getByTestId('angle-45'));
    expect(saveLabel(container)).toBe('playView.tickBar.flashSaveLabel');
  });

  it('is not a first ascent at another angle: the zero send count is the opening angle\u2019s', () => {
    boardState.current = null;
    const { getByTestId } = renderForm({ boardName: 'spray', baseAscensionistCount: 0 });
    expect(getByTestId('first-ascent').textContent).toBe('true');

    fireEvent.click(getByTestId('angle-45'));
    expect(getByTestId('first-ascent').textContent).toBe('false');
  });

  it('goes back to the opening angle when the next climb loads', () => {
    boardState.current = null;
    const { getByTestId, rerender } = render(createElement(Harness, formProps()));
    fireEvent.click(getByTestId('angle-45'));

    rerender(createElement(Harness, formProps({ climbUuid: 'climb-2' })));
    expect(getByTestId('angle').textContent).toBe(String(ANGLE));
  });

  it('keeps the picked angle when the same climb is presented again, like the other fields', () => {
    boardState.current = null;
    const { getByTestId, rerender } = render(createElement(Harness, formProps({ visible: true })));
    fireEvent.click(getByTestId('angle-45'));
    fireEvent.click(getByTestId('tries-increment'));

    // An accidental pan-down, then the climber reopens the same climb.
    rerender(createElement(Harness, formProps({ visible: false })));
    rerender(createElement(Harness, formProps({ visible: true })));
    expect(getByTestId('tries-value').textContent).toBe(String(MIN_ATTEMPT_COUNT + 1));
    expect(getByTestId('angle').textContent).toBe('45');
  });

  it('sends the opening angle\u2019s sender count only with a tick at that angle', () => {
    // At 40° the 37 senders are this angle's, so the optimistic count may
    // floor on them. At 45° they are not, and the count must wait for the server.
    boardState.current = null;
    const { getByTestId } = renderForm({ baseAscensionistCount: 37 });
    fireEvent.click(getByTestId('save'));
    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ angle: ANGLE, baseAscensionistCount: 37 });

    fireEvent.click(getByTestId('angle-45'));
    fireEvent.click(getByTestId('save'));
    const pickedAnglePayload = saveMock.mutateAsync.mock.calls[1][0] as {
      angle: number;
      baseAscensionistCount?: number;
    };
    expect(pickedAnglePayload.angle).toBe(45);
    expect(pickedAnglePayload.baseAscensionistCount).toBeUndefined();
  });

  it('follows a new opening angle', () => {
    boardState.current = null;
    const { getByTestId, rerender } = render(createElement(Harness, formProps()));
    fireEvent.click(getByTestId('angle-45'));

    rerender(createElement(Harness, formProps({ angle: 30 })));
    expect(getByTestId('angle').textContent).toBe('30');
  });

  it('goes back to the opening angle after a save', () => {
    boardState.current = null;
    const { getByTestId } = renderForm();
    fireEvent.click(getByTestId('angle-45'));
    fireEvent.click(getByTestId('save'));

    expect(getByTestId('angle').textContent).toBe(String(ANGLE));
  });
});

describe('useQuickTickForm dismiss-analytics plumbing (savedRef / fieldSnapshotRef)', () => {
  it('keeps fieldSnapshotRef in sync with the field-completeness state', () => {
    boardState.current = null;
    gradesState.current = [{ difficultyId: 5, name: 'V5' }];
    const fieldSnapshotRef: { current: QuickTickDismissSnapshot } = {
      current: { hasQuality: false, hasDifficulty: false, hasComment: false, attemptCountChanged: false },
    };
    const { getByTestId } = renderForm({ fieldSnapshotRef });

    fireEvent.click(getByTestId('grade-select'));

    expect(fieldSnapshotRef.current).toMatchObject({ hasDifficulty: true });
  });

  it('tracks a changed tries count in the dismiss snapshot', () => {
    boardState.current = null;
    const fieldSnapshotRef: { current: QuickTickDismissSnapshot } = {
      current: { hasQuality: false, hasDifficulty: false, hasComment: false, attemptCountChanged: false },
    };
    const { getByTestId } = renderForm({ fieldSnapshotRef });

    expect(fieldSnapshotRef.current.attemptCountChanged).toBe(false);
    fireEvent.click(getByTestId('tries-increment'));

    expect(fieldSnapshotRef.current.attemptCountChanged).toBe(true);
  });

  it('sets savedRef to true right before calling onDismiss on a successful save', () => {
    boardState.current = null;
    const savedRef: { current: boolean } = { current: false };
    const onDismiss = vi.fn(() => {
      // Assert inside the callback so we prove the flag was already flipped
      // by the time the sheet is told to close (ordering matters — the
      // wrapping close handler in LogAscentSheet reads this synchronously).
      expect(savedRef.current).toBe(true);
    });
    const { getByTestId } = renderForm({ savedRef, onDismiss });

    fireEvent.click(getByTestId('save'));

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('useQuickTickForm analytics', () => {
  // A spray wall's layout id is minted per wall, so `layoutId` cannot say
  // "spray" in PostHog. Without `boardType` a spray-first climber's ticks are
  // indistinguishable from Kilter ticks and no spray activation can be measured.
  it('says which board the tick was logged on, so a spray wall is not a Kilter', () => {
    boardState.current = null;
    const { getByTestId } = renderForm({ boardName: 'spray', layoutId: 90_412 });

    fireEvent.click(getByTestId('save'));

    expect(track).toHaveBeenCalledWith(
      SHARED_EVENTS.TickLogged,
      expect.objectContaining({ boardType: 'spray', layoutId: 90_412 }),
    );
  });

  it('fires exactly one event per committed tick — the canonical TickLogged', () => {
    boardState.current = null;
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(track).toHaveBeenCalledWith(
      SHARED_EVENTS.TickLogged,
      expect.objectContaining({
        climbUuid: CLIMB_UUID,
        boardType: 'kilter',
        platform: 'mobile',
        surface: 'mobile_quick_tick',
      }),
    );
    // The old Tick Button Clicked (save-intent) and Quick Tick Saved
    // (same onSuccess as TickLogged) companions are gone.
    expect(vi.mocked(track).mock.calls.map(([eventName]) => eventName)).toEqual(['Tick Logged']);
  });

  // #7343: a baseline for how often climbers touch the Angle and Date rows.
  it('sends angleChanged and dateChanged as false when the form is untouched', () => {
    boardState.current = null;
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(track).toHaveBeenCalledWith(
      SHARED_EVENTS.TickLogged,
      expect.objectContaining({ angleChanged: false, dateChanged: false }),
    );
  });

  it('sends angleChanged true when the picked angle differs from the opening one', () => {
    boardState.current = null;
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('angle-45'));
    fireEvent.click(getByTestId('save'));

    expect(track).toHaveBeenCalledWith(
      SHARED_EVENTS.TickLogged,
      expect.objectContaining({ angleChanged: true, dateChanged: false }),
    );
  });

  it('sends dateChanged true when the climber edits the timestamp', () => {
    boardState.current = null;
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('climbedat-date'));
    fireEvent.click(getByTestId('save'));

    expect(track).toHaveBeenCalledWith(
      SHARED_EVENTS.TickLogged,
      expect.objectContaining({ angleChanged: false, dateChanged: true }),
    );
  });

  it('carries angleChanged and dateChanged on an Attempt too', () => {
    boardState.current = null;
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('angle-45'));
    fireEvent.click(getByTestId('climbedat-date'));
    fireEvent.click(getByTestId('attempt'));

    expect(track).toHaveBeenCalledWith(
      SHARED_EVENTS.TickLogged,
      expect.objectContaining({ status: 'attempt', angleChanged: true, dateChanged: true }),
    );
  });
});

// #6023: the server picks which version of the climb a tick is on, so the
// form never names one.
describe('useQuickTickForm climb version', () => {
  it('never sends climbRevision', () => {
    boardState.current = null;
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).not.toHaveProperty('climbRevision');
  });
});

// Which wall a tick lands on. The presence binding names the board the climber
// is standing at; the form's board fields name the board the CLIMB belongs to,
// because the play drawer hands down the resolved render board. Those two part
// company the moment the queue holds climbs from more than one wall, and the
// tick has to follow the climb — a tick stamped with the wrong wall shows up in
// that wall's "Now on the wall" feed as a problem nobody climbed there.
describe('useQuickTickForm board attribution', () => {
  /** The wall the climber is standing at, as `useActiveBoard` reports it. */
  const ACTIVE_BOARD = { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: ANGLE };
  /** The same wall as the form receives it for a climb that lives on it. */
  const ACTIVE_BOARD_FIELDS = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
  /** A Kilter Homewall climb left in the queue after a board switch — its own
   *  layout, size and sets, and no board id of its own anywhere on the client. */
  const HOMEWALL_FIELDS = { boardName: 'kilter', layoutId: 8, sizeId: 17, setIds: '20' };

  function bindWall(boardId: number) {
    presenceState.enabled = true;
    presenceState.boardId = boardId;
    activeBoardState.current = ACTIVE_BOARD;
  }

  it('stamps the bound wall on a tick for a climb that lives on it', () => {
    boardState.current = null;
    bindWall(4242);
    const { getByTestId } = renderForm(ACTIVE_BOARD_FIELDS);

    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ boardId: 4242 });
  });

  it('keeps the bound wall off a tick for a climb that belongs to another wall', () => {
    boardState.current = null;
    bindWall(4242);
    const { getByTestId } = renderForm(HOMEWALL_FIELDS);

    fireEvent.click(getByTestId('save'));

    // No boardId at all rather than the wrong one: the Homewall's own id is not
    // knowable from a render board, and guessing costs other climbers' data.
    // No full config: the server must not guess another physical wall.
    expect(saveMock.mutateAsync.mock.calls[0][0]).not.toHaveProperty('boardId');
    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ layoutId: 8 });
    expect(saveMock.mutateAsync.mock.calls[0][0]).not.toHaveProperty('sizeId');
    expect(saveMock.mutateAsync.mock.calls[0][0]).not.toHaveProperty('setIds');
  });

  it('ignores a queue button configuration when the climb belongs to Homewall', () => {
    bindWall(942);
    const { getByTestId } = renderForm({
      ...ACTIVE_BOARD_FIELDS,
      climb: { boardType: 'kilter', layoutId: 8, compatibleSizeIds: [17] },
    });
    fireEvent.click(getByTestId('save'));
    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ layoutId: 8 });
    expect(saveMock.mutateAsync.mock.calls[0][0]).not.toHaveProperty('boardId');
    expect(saveMock.mutateAsync.mock.calls[0][0]).not.toHaveProperty('sizeId');
  });

  it('sends no board id while no wall is bound', () => {
    boardState.current = null;
    activeBoardState.current = ACTIVE_BOARD;
    const { getByTestId } = renderForm(ACTIVE_BOARD_FIELDS);

    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).not.toHaveProperty('boardId');
  });
  it('keeps the opening board after presence and active board change', () => {
    bindWall(4242);
    activeBoardState.current = { ...ACTIVE_BOARD, uuid: 'opening-wall' };
    const props: QuickTickFormInput = {
      ...ACTIVE_BOARD_FIELDS,
      climbUuid: CLIMB_UUID,
      angle: ANGLE,
      isMirror: false,
      isBenchmark: false,
      baseAscensionistCount: 37,
      onDismiss: vi.fn(),
    };
    const { rerender, getByTestId } = render(createElement(Harness, props));
    presenceState.boardId = 777;
    activeBoardState.current = { ...ACTIVE_BOARD, uuid: 'next-wall', layoutId: 8, sizeId: 17, setIds: '26,27' };
    rerender(createElement(Harness, props));
    fireEvent.click(getByTestId('save'));
    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({
      boardId: 4242,
      boardUuid: 'opening-wall',
      layoutId: 1,
      sizeId: 10,
    });
  });
});

// The failed save prints its reason in the action bar's reserved error slot
// instead of a toast the sheet covers — so the message has to survive on the
// form until the next attempt clears it.
describe('useQuickTickForm save errors', () => {
  it('surfaces the mutation error message and clears it on the next attempt', () => {
    boardState.current = null;
    saveMock.state.failure = new Error('Board is offline');
    const { container, getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));
    expect(container.querySelector('[data-testid="last-error"]')?.textContent).toBe('Board is offline');
    expect(track).toHaveBeenCalledWith('Quick Tick Failed', expect.objectContaining({ climbUuid: CLIMB_UUID }));

    saveMock.state.failure = null;
    fireEvent.click(getByTestId('save'));
    expect(container.querySelector('[data-testid="last-error"]')?.textContent).toBe('');
  });

  it('falls back to the catalog message when the failure carries none', () => {
    boardState.current = null;
    saveMock.state.failure = new Error('');
    const { container, getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(container.querySelector('[data-testid="last-error"]')?.textContent).toBe('mobile.logAscent.errorMessage');
  });

  // Issue #4315. A save that fails offline has already exhausted the local write,
  // the retry ladder and the outbox degrade. The network error's own message is a
  // technical, English-only string, so say what happened in the climber's language.
  it('shows the localized offline message when the save fails while offline', () => {
    boardState.current = null;
    connectivityState.isOffline = true;
    saveMock.state.failure = new Error('Network request failed');
    const { container, getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(container.querySelector('[data-testid="last-error"]')?.textContent).toBe(
      'mobile.logAscent.offlineErrorMessage',
    );
  });

  it('still surfaces the error own message when online, where it is worth reading', () => {
    boardState.current = null;
    connectivityState.isOffline = false;
    saveMock.state.failure = new Error('Climb not found');
    const { container, getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(container.querySelector('[data-testid="last-error"]')?.textContent).toBe('Climb not found');
  });

  // #5960: a setter can delete their unticked spray climb, so a send logged on
  // a copy the phone still shows comes back CLIMB_NOT_FOUND. Say it plainly.
  it('says the climb was deleted when the server answers CLIMB_NOT_FOUND', () => {
    boardState.current = null;
    connectivityState.isOffline = false;
    saveMock.state.failure = Object.assign(new Error('Climb not found'), { extensions: { code: 'CLIMB_NOT_FOUND' } });
    const { container, getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(container.querySelector('[data-testid="last-error"]')?.textContent).toBe(
      'mobile.logAscent.climbDeletedMessage',
    );
  });
});

// Issue #2888. The tries control and the save path must always agree: the
// number the climber can see is the number that reaches their logbook. These
// assert the SAVED value against the value read back out of the form, never
// against a literal, so they stay honest if the form's defaults move.
describe('useQuickTickForm tries count', () => {
  it('saves the single try it is showing when a redpoint goes first go this session', () => {
    boardState.current = boardWithHistory();
    const { container, getByTestId } = renderForm();

    // Prior history, untouched control: one try, and the primary action offers a
    // Send (not a Flash) because the climber has been on this climb before.
    const shownTries = displayedTries(container);
    expect(shownTries).toBe(1);
    expect(saveLabel(container)).toBe('playView.tickBar.sendSaveLabel');

    fireEvent.click(getByTestId('save'));

    // Read the shown count BEFORE the click — a successful save resets the
    // form, so the control is back at its default by the time this runs.
    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({
      status: 'send',
      attemptCount: shownTries,
    });
    // The try the climber never made. Before the fix this stored 2.
    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ attemptCount: 1 });
  });

  it('reports the shown count to analytics, not a rewritten one', () => {
    boardState.current = boardWithHistory();
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(track).toHaveBeenCalledWith(
      SHARED_EVENTS.TickLogged,
      expect.objectContaining({ status: 'send', attemptCount: 1 }),
    );
  });

  it('makes the first tries bump change what gets stored', () => {
    // Before the fix, 1 and 2 both saved as 2, so the first bump moved the
    // display and nothing else.
    boardState.current = boardWithHistory();
    const { container, getByTestId } = renderForm();

    fireEvent.click(getByTestId('tries-increment'));
    const shownTries = displayedTries(container);
    expect(shownTries).toBe(2);

    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ attemptCount: shownTries });
  });

  it('saves the shown count when the climber logs an attempt instead of an ascent', () => {
    boardState.current = boardWithHistory();
    const { container, getByTestId } = renderForm();

    fireEvent.click(getByTestId('tries-increment'));
    fireEvent.click(getByTestId('tries-increment'));
    const shownTries = displayedTries(container);
    expect(shownTries).toBe(3);

    fireEvent.click(getByTestId('attempt'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({
      status: 'attempt',
      attemptCount: shownTries,
    });
  });

  it('lets a climber walk back down to Flash after over-counting their tries', () => {
    // The old floor made Send a one-way door: bump a first-ever go to 2 tries
    // and the control locked at 2, so an accidental tap cost you the flash. The
    // round trip is safe because the primary label follows the count in view —
    // the climber sees it go Flash → Send → Flash.
    boardState.current = boardWithoutHistory();
    const { container, getByTestId } = renderForm();

    expect(displayedTries(container)).toBe(1);
    expect(saveLabel(container)).toBe('playView.tickBar.flashSaveLabel');

    fireEvent.click(getByTestId('tries-increment'));
    expect(displayedTries(container)).toBe(2);
    expect(saveLabel(container)).toBe('playView.tickBar.sendSaveLabel');

    // The floor the old code raised to 2 the moment the label flipped to Send.
    expect((getByTestId('tries-decrement') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(getByTestId('tries-decrement'));

    expect(displayedTries(container)).toBe(1);
    expect(saveLabel(container)).toBe('playView.tickBar.flashSaveLabel');

    fireEvent.click(getByTestId('save'));
    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ status: 'flash', attemptCount: 1 });
  });
});

// The rest timer (#5378) anchors on the tick from this hook's per-call
// onSuccess, beside the session timer's tick. There is deliberately no
// branch on delivery in the production code: React Query runs onSuccess for the
// acknowledged AND the offline-queued save, and a rest timer is about when YOU
// logged the send. Two tests dressed up as "two deliveries" would assert the
// same line twice, so this asserts the contract that can actually break — that
// the anchor is the exact timestamp we sent, not a second one derived later.
describe('useQuickTickForm rest timer anchor', () => {
  it('anchors the timer on the exact climbedAt the save was given', () => {
    boardState.current = boardWithoutHistory();
    armRestTimer('afterTick', Date.parse('2026-09-11T09:00:00.000Z'), 'session-1');
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    const sentClimbedAt = (saveMock.mutateAsync.mock.calls[0][0] as { climbedAt: string }).climbedAt;
    expect(getRestTimerState().lastTickAt).toBe(sentClimbedAt);
    expect(getRestTimerState().anchorMs).toBe(Date.parse(sentClimbedAt));
  });

  it('anchors on an edited climbedAt rather than re-deriving a fresh now', () => {
    boardState.current = boardWithoutHistory();
    armRestTimer('afterTick', Date.parse('2026-09-11T09:00:00.000Z'), 'session-1');
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('climbedat-date'));
    fireEvent.click(getByTestId('save'));

    const sentClimbedAt = (saveMock.mutateAsync.mock.calls[0][0] as { climbedAt: string }).climbedAt;
    expect(getRestTimerState().lastTickAt).toBe(sentClimbedAt);
  });

  it('leaves the timer alone when the save fails', () => {
    boardState.current = boardWithoutHistory();
    armRestTimer('afterTick', Date.parse('2026-09-11T09:00:00.000Z'), 'session-1');
    saveMock.state.failure = new Error('nope');
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(getRestTimerState().lastTickAt).toBeNull();
    expect(getRestTimerState().anchorMs).toBeNull();
  });

  it('does nothing at all while the timer is disarmed', () => {
    boardState.current = boardWithoutHistory();
    const { getByTestId } = renderForm();

    fireEvent.click(getByTestId('save'));

    expect(getRestTimerState().armed).toBe(false);
    expect(getRestTimerState().lastTickAt).toBeNull();
  });
});

describe('useQuickTickForm selected-board attribution', () => {
  // The wall the climber picked, and the config the drawer sends for a climb
  // that lives on it. Set ids are stored in a different ORDER than the tick
  // sends them, which is the same wall — the comparison has to normalise, the
  // way the server's own config gate does.
  const SELECTED_BOARD = {
    uuid: 'board-uuid-tranquility',
    boardType: 'moonboard',
    layoutId: 6,
    sizeId: 1,
    setIds: '27,24,26,25',
  };
  const TICK_CONFIG = { layoutId: 6, sizeId: 1, setIds: '24,25,26,27' };

  it("sends the selected board's uuid when the tick is on that wall", () => {
    // Without this the tick carries only the config and the presence board id,
    // and a serial-less wall's presence id is the shared per-config feed — so
    // the tick lands on the global feed and the climber's own board reads as
    // empty on Home (#5121).
    boardState.current = boardWithoutHistory();
    activeBoardState.current = SELECTED_BOARD;
    const { getByTestId } = renderForm({ boardName: 'moonboard', ...TICK_CONFIG });

    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).toMatchObject({ boardUuid: SELECTED_BOARD.uuid });
  });

  it('omits the uuid when the drawer resolved a different board to render', () => {
    // A climb that needs holds this wall hasn't got renders against another
    // board, and the tick carries THAT config. The server drops a boardUuid
    // whose config disagrees without falling back (#4219), so sending it here
    // would leave the tick with no board at all.
    boardState.current = boardWithoutHistory();
    activeBoardState.current = SELECTED_BOARD;
    const { getByTestId } = renderForm({ boardName: 'moonboard', layoutId: 3, sizeId: 1, setIds: '5,6,7,8,9,10' });

    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).not.toHaveProperty('boardUuid');
  });

  it('omits the uuid when no board is selected', () => {
    boardState.current = boardWithoutHistory();
    activeBoardState.current = null;
    const { getByTestId } = renderForm({ boardName: 'moonboard', ...TICK_CONFIG });

    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).not.toHaveProperty('boardUuid');
  });

  it('omits the uuid when the drawer sent no config to check it against', () => {
    boardState.current = boardWithoutHistory();
    activeBoardState.current = SELECTED_BOARD;
    const { getByTestId } = renderForm({ boardName: 'moonboard' });

    fireEvent.click(getByTestId('save'));

    expect(saveMock.mutateAsync.mock.calls[0][0]).not.toHaveProperty('boardUuid');
  });
});

// This suite exercises the existing flow before the server privacy rollout.
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: undefined }) }));
vi.mock('../../privacy/PublicationAudiencePicker', () => ({
  PublicationAudiencePicker: () => null,
  SESSION_AUDIENCES: ['public', 'followers', 'invite_only'],
}));
vi.mock('../../privacy/ContentAudienceControl', () => ({
  ContentAudienceControl: () => null,
  SESSION_AUDIENCES: ['public', 'followers', 'invite_only'],
}));
vi.mock('../../privacy/ResourcePrivacyControl', () => ({
  ResourcePrivacyControl: () => null,
  SESSION_AUDIENCES: ['public', 'followers', 'invite_only'],
}));
vi.mock('../../privacy/AudiencePicker', () => ({
  AudiencePicker: () => null,
  SESSION_AUDIENCES: ['public', 'followers', 'invite_only'],
}));
vi.mock('../../privacy/use-publication-audience', () => ({
  usePublicationAudience: () => ({
    enabled: false,
    isPrivate: false,
    audience: 'public',
    publication: undefined,
    chooseAudience: () => {},
  }),
}));
