// @vitest-environment jsdom
//
// Either shelf holds back the prompts that show only once, also while it may
// still turn up. The rules are tested with `climbs-list-cues` and
// `quick-actions-tip`; this is what the Climbs list feeds them.
import { useEffect } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';

const mocks = vi.hoisted(() => ({
  climbLater: { visible: false, pending: false },
  gymPicks: { visible: false, pending: false },
  revealTipPending: false,
  markTipSeen: vi.fn(async () => {}),
}));

vi.mock('expo-router', () => ({
  useIsFocused: () => true,
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(() => effect(), [effect]),
}));
vi.mock('../use-climbs-climb-later', () => ({ useClimbsClimbLater: () => mocks.climbLater }));
vi.mock('../use-climbs-gym-picks', () => ({ useClimbsGymPicks: () => mocks.gymPicks }));
vi.mock('../../../components/onboarding/FirstConnectCard', () => ({ useFirstConnectCardExpected: () => false }));
vi.mock('../../../lib/boards/board-lighting', () => ({ drivesWithoutBluetooth: () => false }));
vi.mock('../../../lib/onboarding/first-connect-confirmation-presence', () => ({
  useFirstConnectConfirmationShowing: () => false,
}));
vi.mock('../../../lib/onboarding/list-card-presence', () => ({ setListCardShowing: vi.fn() }));
vi.mock('../../../lib/onboarding/onboarding-storage', () => ({
  hasSeenTip: async () => false,
  markTipSeen: mocks.markTipSeen,
  hasBoardRevealTipPending: async () => mocks.revealTipPending,
  clearBoardRevealTipPending: async () => {},
}));

const { useClimbsOnboarding } = await import('../use-climbs-onboarding');

const board = { uuid: 'garage', boardType: 'kilter' } as UserBoard;
const position = { name: '', isAtTop: () => true };

async function openClimbs() {
  const view = renderHook(() => useClimbsOnboarding(board, 20, position));
  // The stored tips answer.
  await act(async () => {});
  return view;
}

describe('useClimbsOnboarding beside the shelves', () => {
  afterEach(() => {
    cleanup();
    mocks.markTipSeen.mockClear();
    Object.assign(mocks, {
      climbLater: { visible: false, pending: false },
      gymPicks: { visible: false, pending: false },
      revealTipPending: false,
    });
  });

  it.each([
    ['the Climb later shelf may still turn up', { climbLater: { visible: false, pending: true } }],
    ['the Climb later shelf shows', { climbLater: { visible: true, pending: false } }],
    ["the gym's shelf may still turn up", { gymPicks: { visible: false, pending: true } }],
  ])('neither shows nor uses up the quick-actions tip while %s', async (_when, shelves) => {
    Object.assign(mocks, shelves);
    const view = await openClimbs();
    expect(view.result.current.showQuickActionsTip).toBe(false);
    expect(mocks.markTipSeen).not.toHaveBeenCalled();
    Object.assign(mocks, {
      climbLater: { visible: false, pending: false },
      gymPicks: { visible: false, pending: false },
    });
    view.rerender();
    expect(view.result.current.showQuickActionsTip).toBe(true);
    expect(mocks.markTipSeen).toHaveBeenCalledOnce();
  });

  it('holds the board reveal tip back for a pending shelf too', async () => {
    Object.assign(mocks, { revealTipPending: true, climbLater: { visible: false, pending: true } });
    const view = await openClimbs();
    expect(view.result.current.showRevealTip).toBe(false);
    mocks.climbLater = { visible: false, pending: false };
    view.rerender();
    expect(view.result.current.showRevealTip).toBe(true);
  });
});
