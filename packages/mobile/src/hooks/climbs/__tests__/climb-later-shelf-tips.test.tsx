// @vitest-environment jsdom
//
// The quick-actions tip shows once ever. With the real shelf and the real cues, a
// start where the rows are there before the saves must not use it up.
import { act, renderHook } from '@testing-library/react';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { at, hold, kilter, mocks, pass, save, setUpShelf } from './climbs-climb-later-harness';

const storage = vi.hoisted(() => ({ markTipSeen: vi.fn(async () => {}) }));

vi.mock('../use-climbs-gym-picks', () => ({ useClimbsGymPicks: () => ({ visible: false, pending: false }) }));
vi.mock('../../../components/onboarding/FirstConnectCard', () => ({ useFirstConnectCardExpected: () => false }));
vi.mock('../../../lib/boards/board-lighting', () => ({ drivesWithoutBluetooth: () => false }));
vi.mock('../../../lib/onboarding/first-connect-confirmation-presence', () => ({
  useFirstConnectConfirmationShowing: () => false,
}));
vi.mock('../../../lib/onboarding/list-card-presence', () => ({ setListCardShowing: vi.fn() }));
vi.mock('../../../lib/onboarding/onboarding-storage', () => ({
  hasSeenTip: async () => false,
  markTipSeen: storage.markTipSeen,
  hasBoardRevealTipPending: async () => false,
  clearBoardRevealTipPending: async () => {},
}));

const { useClimbsOnboarding } = await import('../use-climbs-onboarding');
const { CLIMB_LATER_LANDING_MS } = await import('../use-climbs-climb-later');
const position = { name: '', isAtTop: () => true };

describe.each([
  ['with a signal', false],
  ['with no signal', true],
])('the quick-actions tip while the saves load, %s', (_signal, offline) => {
  setUpShelf();
  beforeEach(() => {
    storage.markTipSeen.mockClear();
    climbLaterStore.reset();
    mocks.offline = offline;
  });

  async function openClimbs() {
    const view = renderHook(() => useClimbsOnboarding(kilter, 20, position));
    // The stored tips answer.
    await act(async () => {});
    return view;
  }

  it('is not used up before the shelf comes in', async () => {
    const view = await openClimbs();
    expect(view.result.current.showQuickActionsTip).toBe(false);
    hold(save('old', at(24, 18)));
    expect(view.result.current).toMatchObject({ climbLater: { visible: true }, showQuickActionsTip: false });
    expect(storage.markTipSeen).not.toHaveBeenCalled();
  });

  it('shows when the saves do not answer in time', async () => {
    const view = await openClimbs();
    pass(CLIMB_LATER_LANDING_MS);
    expect(view.result.current.showQuickActionsTip).toBe(true);
    expect(storage.markTipSeen).toHaveBeenCalledOnce();
  });
});
