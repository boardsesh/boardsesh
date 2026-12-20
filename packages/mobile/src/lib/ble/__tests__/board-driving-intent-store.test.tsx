// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getBoardDrivingIntent,
  notifyBoardDrivingIntent,
  registerBoardDrivingIntent,
  type BoardDrivingPickWindow,
} from '../board-driving-intent-store';
import {
  captureDrivingWallPickWindow,
  drivingWallAtPick,
  isDrivingWall,
  useDrivingWall,
} from '../../../components/play-drawer/use-climb-change-lights';
import {
  enterDriveMode,
  markDriveLive,
  resetDriveModeForTests,
} from '../../../components/play-drawer/drive-mode-store';

vi.mock('../../analytics', () => ({ track: vi.fn() }));
const releases: Array<() => void> = [];
function project(read: () => BoardDrivingPickWindow | false, owner: object = {}) {
  const release = registerBoardDrivingIntent(owner, read);
  releases.push(release);
  return release;
}
afterEach(() => {
  for (const release of releases.splice(0)) {
    release();
  }
  resetDriveModeForTests();
  vi.restoreAllMocks();
});

describe('scoped board-driving pick windows', () => {
  it('notifies a selector reader on arming, live and stop without entering the legacy drive', () => {
    let window: BoardDrivingPickWindow | false = { phase: 'arming', lease: {} };
    project(() => window);
    const hook = renderHook(() => useDrivingWall());
    expect(hook.result.current).toBe(false);
    act(() => {
      window = { phase: 'live', lease: {} };
      notifyBoardDrivingIntent();
    });
    expect(hook.result.current).toBe(true);
    act(() => {
      window = false;
      notifyBoardDrivingIntent();
    });
    expect(hook.result.current).toBe(false);
  });

  it('does not let an older owner cleanup clear a replacement registration', () => {
    const owner = {};
    const oldRelease = project(() => false, owner);
    const replacement: BoardDrivingPickWindow = { phase: 'live', lease: {} };
    project(() => replacement, owner);
    oldRelease();
    expect(getBoardDrivingIntent()).toBe(replacement);
  });

  it('never revives a captured manual window after stop and resume or a color change', () => {
    let window: BoardDrivingPickWindow | false = { phase: 'live', lease: {} };
    project(() => window);
    const captured = captureDrivingWallPickWindow();
    expect(drivingWallAtPick(true, captured)).toBe(true);
    window = false;
    expect(drivingWallAtPick(true, captured)).toBe(false);
    window = { phase: 'live', lease: {} };
    expect(isDrivingWall()).toBe(true);
    expect(drivingWallAtPick(true, captured)).toBe(false);
  });

  it('overrides a stale legacy live flag while stopped and ignores its expired timer while live', () => {
    vi.spyOn(Date, 'now').mockReturnValue(5_000);
    enterDriveMode({ startedBy: 'swipe', sessionId: null, boardId: 7, windowMs: 1_000, now: 0 });
    markDriveLive({ now: 0 });
    let window: BoardDrivingPickWindow | false = false;
    project(() => window);
    expect(isDrivingWall()).toBe(false);
    expect(drivingWallAtPick(true, captureDrivingWallPickWindow())).toBe(false);
    window = { phase: 'live', lease: {} };
    expect(isDrivingWall()).toBe(true);
    expect(drivingWallAtPick(true, captureDrivingWallPickWindow())).toBe(true);
  });

  it.each(['kilter', 'tension', 'moonboard'])('preserves the legacy live-only rule for %s', (boardType) => {
    enterDriveMode({ startedBy: 'swipe', sessionId: null, boardId: 7, boardType });
    expect(isDrivingWall()).toBe(false);
    markDriveLive();
    expect(isDrivingWall()).toBe(true);
    expect(drivingWallAtPick(true, captureDrivingWallPickWindow())).toBe(true);
  });
});
