// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: () => true,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../../lib/analytics-wall-control', () => ({
  trackWallControlTapped: () => {},
  trackWallControlSwiped: () => {},
  trackWallControlShown: () => {},
  trackDriveModeEnded: () => {},
  trackDriveModeStarted: () => {},
}));
vi.mock('../../../lib/analytics-board-connect', () => ({ trackBoardControlsOpened: () => {} }));
vi.mock('../../../lib/haptics', () => ({
  hapticMedium: () => {},
  hapticWarning: () => {},
  hapticLight: () => {},
  hapticSuccess: () => {},
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: () => {} }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { keepWayBack, takeWayBack } from '../../../lib/climb-videos/way-back';
import { resetDriveModeForTests } from '../drive-mode-store';
import { useWallControl, type WallControlRunners } from '../use-wall-control';
import { EMPTY_WALL_CONTROL, type WallControlModel } from '../wall-control';

const runners: WallControlRunners = {
  light: () => true,
  toggle: () => {},
  disconnect: () => {},
  openSheet: () => {},
  lightAgain: () => true,
  moveToBoard: () => {},
  switchBoard: () => {},
  drive: () => 'started',
  keepLighting: () => {},
};

/** Whether closing the drawer still brings the video back, after they did this with the board's button. */
function returnsAfter(model: Partial<WallControlModel>, use: (control: ReturnType<typeof useWallControl>) => void) {
  const token = keepWayBack(1, () => {}) ?? '';
  const { result } = renderHook(() =>
    useWallControl({
      model: { ...EMPTY_WALL_CONTROL, ...model } as WallControlModel,
      runners,
      climbUuid: 'climb-1',
      playerOpen: true,
      visible: true,
      linked: true,
    }),
  );
  act(() => use(result.current));
  return takeWayBack(token) !== null;
}

afterEach(resetDriveModeForTests);

describe('the way back to a video', () => {
  it.each(['connect', 'put_on_wall', 'take_wall', 'switch_board', 'move_to_board'] as const)(
    'ends with a tap on the button when it is %s',
    (tapAction) => {
      expect(returnsAfter({ tapAction }, ({ press }) => press('button'))).toBe(false);
    },
  );

  it('ends when the swipes start to light climbs', () => {
    expect(returnsAfter({ swipeAction: 'drive' }, ({ swipe }) => void swipe('button'))).toBe(false);
  });

  it('stays with a tap that does nothing', () => {
    expect(returnsAfter({ tapAction: 'noop' }, ({ press }) => press('button'))).toBe(true);
    expect(returnsAfter({}, ({ swipe }) => void swipe('button'))).toBe(true);
  });
});
