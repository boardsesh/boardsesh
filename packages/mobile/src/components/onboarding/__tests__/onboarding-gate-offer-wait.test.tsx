// @vitest-environment jsdom
// What the launch gate does while the first-run offer read is pending: a new
// account with no board, the picker due, and the opener's read held open. The
// rest of the gate is onboarding-gate.test.tsx; the read itself is
// use-open-first-board.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { OnboardingGateEvaluation } from '../../../lib/onboarding/onboarding-gate-analytics';
import type { FirstRunOpening } from '../../../lib/onboarding/use-open-first-board';

const NOW_MS = Date.parse('2026-09-21T12:00:00.000Z');
const NEW_ACCOUNT_CREATED_AT = '2026-09-20T12:00:00.000Z';

const openMock = vi.hoisted(() => vi.fn());
const trackGateMock = vi.hoisted(() => vi.fn());
const readShowCountMock = vi.hoisted(() => vi.fn());
const recordShownMock = vi.hoisted(() => vi.fn());
const segmentsCtrl = vi.hoisted(() => ({ segments: ['(tabs)', 'climbs'] as string[] }));
const activeBoardCtrl = vi.hoisted(() => ({ board: null as { uuid: string } | null }));
const notificationCtrl = vi.hoisted(() => ({ tapped: false }));
// The held read: each test answers it (or not) after moving the climber on.
const readCtrl = vi.hoisted(() => ({ answer: (_opening: FirstRunOpening) => undefined as void }));
const resolveFirstBoard = vi.hoisted(
  () => () =>
    new Promise<FirstRunOpening>((resolve) => {
      readCtrl.answer = resolve;
    }),
);

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock('expo-router', () => ({ router: { push: vi.fn() }, useSegments: () => segmentsCtrl.segments }));
vi.mock('expo-linking', () => ({ getInitialURL: async () => null }));
vi.mock('../../../lib/onboarding/use-open-first-board', () => ({
  useResolveFirstBoard: () => resolveFirstBoard,
  openFirstRun: openMock,
}));
vi.mock('../ChineseTranslationOnboarding', () => ({ ChineseTranslationOnboarding: () => null }));
vi.mock('../../board-look/BoardLookStepGate', () => ({ BoardLookStepGate: () => null }));
vi.mock('../../../lib/consent-hooks', () => ({ useConsentSettled: () => true }));
vi.mock('../../../lib/consent-state', () => ({ getConsentSnapshot: () => ({ settled: true }) }));
vi.mock('../../../lib/onboarding/launch-notification', () => ({
  wasOpenedFromNotification: () => notificationCtrl.tapped,
}));
vi.mock('../../../lib/onboarding/onboarding-storage', () => ({
  hasSeenOnboarding: async () => false,
  markOnboardingSeen: async () => undefined,
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: activeBoardCtrl.board, isSuccess: true }),
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({
    data: { id: 'user-new', createdAt: NEW_ACCOUNT_CREATED_AT },
    isFetching: false,
    isSuccess: true,
    isError: false,
  }),
}));
vi.mock('../../../lib/error-reporting', () => ({ reportError: vi.fn() }));
vi.mock('../../../lib/clock', () => ({ nowMs: () => NOW_MS }));
vi.mock('../../../lib/connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: false }),
}));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlagsResolved: () => true,
  useFirstBoardPickerEnabled: () => true,
  useFirstConnectCtaEnabled: () => true,
}));
vi.mock('../../../providers/theme-provider', () => ({ useOptionalTheme: () => ({ variant: 'liquidGlass' }) }));
vi.mock('../../../providers/launch-ready-context', () => ({ useLaunchReady: () => true }));
vi.mock('../../../lib/onboarding/connect-step-enrolment', () => ({ enrolInConnectStep: async () => 'enrolled' }));
vi.mock('../../../lib/onboarding/first-board-picker-store', () => ({
  readFirstBoardPickerShowCount: readShowCountMock,
  recordFirstBoardPickerShown: recordShownMock,
}));
vi.mock('../../../lib/board-render/board-look-step-seen', () => ({ markBoardLookStepSeen: async () => undefined }));
vi.mock('../../../lib/onboarding/onboarding-gate-analytics', () => ({
  trackOnboardingGateEvaluated: trackGateMock,
}));

import { OnboardingGate, resetOnboardingGateProcessForTests } from '../OnboardingGate';

const LOGBOOK_OPENING: FirstRunOpening = { entry: 'logbook', offered: true };
const PICKER_OPENING: FirstRunOpening = { entry: 'picker', offered: false };

function decisions(): OnboardingGateEvaluation[] {
  return trackGateMock.mock.calls
    .map(([evaluation]) => evaluation as OnboardingGateEvaluation)
    .filter((evaluation) => evaluation.outcome !== 'stalled');
}

/** Renders the gate and waits until it is holding the offer read. */
async function renderHoldingTheRead() {
  const view = render(<OnboardingGate />);
  await waitFor(() => expect(readShowCountMock).toHaveBeenCalledWith('user-new'));
  await act(async () => undefined);
  expect(decisions()).toEqual([]);
  return view;
}

describe('OnboardingGate while the first-run offer read is pending', () => {
  beforeEach(() => {
    resetOnboardingGateProcessForTests();
    vi.clearAllMocks();
    segmentsCtrl.segments = ['(tabs)', 'climbs'];
    activeBoardCtrl.board = null;
    notificationCtrl.tapped = false;
    readShowCountMock.mockResolvedValue(0);
    recordShownMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it('counts, decides and opens only once the answer is in, and opens that answer', async () => {
    await renderHoldingTheRead();
    expect(recordShownMock).not.toHaveBeenCalled();

    await act(async () => readCtrl.answer(LOGBOOK_OPENING));

    await waitFor(() => expect(openMock).toHaveBeenCalledExactlyOnceWith(LOGBOOK_OPENING));
    expect(recordShownMock).toHaveBeenCalledExactlyOnceWith('user-new', 1);
    expect(decisions()).toEqual([expect.objectContaining({ outcome: 'presented', step: 'first_board' })]);
  });

  // "Find my board" during the wait binds a board and lands on Climbs, which is
  // the same launch screen: only the board says setup is already done.
  it('opens nothing when a board is bound during the read', async () => {
    const { rerender } = await renderHoldingTheRead();
    activeBoardCtrl.board = { uuid: 'board-1' };
    rerender(<OnboardingGate />);

    await act(async () => readCtrl.answer(PICKER_OPENING));

    await waitFor(() => expect(decisions()).toHaveLength(1));
    expect(decisions()[0]).toMatchObject({ outcome: 'skipped', reason: 'has_board', hadBoard: true });
    expect(openMock).not.toHaveBeenCalled();
    expect(recordShownMock).not.toHaveBeenCalled();
  });

  // A shared climb lands on a board route, which is not a deep-link segment.
  it('opens nothing over a shared climb opened during the read', async () => {
    const { rerender } = await renderHoldingTheRead();
    segmentsCtrl.segments = ['b', 'kilter-original'];
    rerender(<OnboardingGate />);

    await act(async () => readCtrl.answer(LOGBOOK_OPENING));

    await waitFor(() => expect(decisions()).toHaveLength(1));
    expect(decisions()[0]).toMatchObject({ outcome: 'skipped', reason: 'segment_after_reads' });
    expect(openMock).not.toHaveBeenCalled();
  });

  // A cancelled showing must not count: with one already spent, the next launch
  // still gets its second.
  it('leaves the count at one when a join link lands during the read', async () => {
    readShowCountMock.mockResolvedValue(1);
    const { rerender } = await renderHoldingTheRead();
    segmentsCtrl.segments = ['join', 'abc'];
    rerender(<OnboardingGate />);

    await act(async () => readCtrl.answer(PICKER_OPENING));

    await waitFor(() => expect(decisions()).toHaveLength(1));
    expect(decisions()[0]).toMatchObject({ outcome: 'skipped', reason: 'segment_after_reads', pickerTimesShown: 1 });
    expect(recordShownMock).not.toHaveBeenCalled();
    expect(openMock).not.toHaveBeenCalled();
  });

  // Settings and an in-app notification both stay under `(tabs)`: only the full
  // route tells them from the launch screen.
  it('opens nothing over a screen opened inside the tabs during the read', async () => {
    const { rerender } = await renderHoldingTheRead();
    segmentsCtrl.segments = ['(tabs)', 'climbs', 'settings', 'general'];
    rerender(<OnboardingGate />);

    await act(async () => readCtrl.answer(PICKER_OPENING));

    await waitFor(() => expect(decisions()).toHaveLength(1));
    expect(decisions()[0]).toMatchObject({ outcome: 'skipped', reason: 'segment_after_reads' });
    expect(recordShownMock).not.toHaveBeenCalled();
    expect(openMock).not.toHaveBeenCalled();
  });

  it('opens nothing when a notification is tapped during the read', async () => {
    await renderHoldingTheRead();
    notificationCtrl.tapped = true;

    await act(async () => readCtrl.answer(PICKER_OPENING));

    await waitFor(() => expect(decisions()).toHaveLength(1));
    expect(decisions()[0]).toMatchObject({ outcome: 'skipped', reason: 'launched_by_notification' });
    expect(recordShownMock).not.toHaveBeenCalled();
    expect(openMock).not.toHaveBeenCalled();
  });

  // The counter write is its own wait: a link that lands during it opens
  // nothing, and the showing it had counted goes back.
  it('gives the showing back when a join link lands during the counter write', async () => {
    readShowCountMock.mockResolvedValue(1);
    let finishWrite = () => undefined as void;
    recordShownMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishWrite = resolve;
        }),
    );
    const { rerender } = await renderHoldingTheRead();
    await act(async () => readCtrl.answer(PICKER_OPENING));
    await waitFor(() => expect(recordShownMock).toHaveBeenCalledWith('user-new', 2));
    segmentsCtrl.segments = ['join', 'abc'];
    rerender(<OnboardingGate />);

    await act(async () => finishWrite());

    await waitFor(() => expect(decisions()).toHaveLength(1));
    expect(decisions()[0]).toMatchObject({ outcome: 'skipped', reason: 'segment_after_reads', pickerTimesShown: 1 });
    expect(recordShownMock).toHaveBeenLastCalledWith('user-new', 1);
    expect(openMock).not.toHaveBeenCalled();
  });
});
