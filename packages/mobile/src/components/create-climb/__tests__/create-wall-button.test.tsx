// @vitest-environment jsdom
// Put on board in the creator (CreateWallButton): the player's wall button fed
// from the authoring transport. The real model (`resolveCreateWallControl`) and
// the real drive store run; the button itself is a stand-in that shows the
// model and forwards the tap and the hold.
//
// Owner, 2026-11-03: "Yes, every bulb". While this phone drives the wall (a
// timed drive still running, an open-ended one, Always drive the wall's) a tap
// stops driving and keeps the link, and the button says so. `onTap` is the
// editor's own handler, so "no disconnect" is it never being called.
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WallControlModel } from '../../play-drawer/wall-control';

const signals = vi.hoisted(() => ({
  board: {
    localConnected: true,
    ledless: false,
    inAppBoardConnection: 'connectedByMe' as 'connectedByMe' | 'heldByPeer' | 'disconnected',
  },
  driveEnded: vi.fn(),
  wallControlTapped: vi.fn(),
  hapticLight: vi.fn(),
  hapticMedium: vi.fn(),
  announceQueued: vi.fn(),
}));

vi.mock('../../../lib/analytics-wall-control', () => ({
  trackDriveModeStarted: vi.fn(),
  trackDriveModeEnded: signals.driveEnded,
  trackWallControlTapped: signals.wallControlTapped,
}));
vi.mock('../../ble/use-board-connection-state', () => ({
  useBoardConnectionState: () => ({
    localConnected: signals.board.localConnected,
    ledless: signals.board.ledless,
    inAppBoardConnection: signals.board.inAppBoardConnection,
  }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/haptics', () => ({
  hapticSelection: vi.fn(),
  hapticLight: signals.hapticLight,
  hapticMedium: signals.hapticMedium,
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: signals.announceQueued }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 4: 16 } }));
vi.mock('../../play-drawer/WallControlButton', () => ({
  WallControlButton: ({
    model,
    onPress,
    onLongPress,
  }: {
    model: WallControlModel;
    onPress: () => void;
    onLongPress: () => void;
  }) =>
    createElement('button', {
      type: 'button',
      onClick: onPress,
      onContextMenu: model.longPress === 'sheet' ? onLongPress : undefined,
      'data-label': model.labelKey,
      'data-state': model.state,
      'data-tap': model.tapAction,
      'data-pending': String(model.pending),
    }),
}));

import { CreateWallButton } from '../CreateWallButton';
import {
  enterDriveMode,
  exitDriveMode,
  getDriveMode,
  getLastDriveModeExitReason,
  isDrivingStoppedForLink,
  markDriveLive,
  resetDriveModeForTests,
  startAlwaysDrive,
} from '../../play-drawer/drive-mode-store';
import { DISCONNECT_TAP_GUARD_MS, WINDOW_END_TAP_GRACE_MS } from '../../play-drawer/drive-tap-guards';
import { resetAllSettings, setSetting } from '../../../settings';

function startTapDrive(windowMs: number | null) {
  act(() => {
    enterDriveMode({
      startedBy: 'tap',
      sessionId: null,
      boardId: 7,
      windowMs,
      windowSetting: windowMs === null ? null : 'putOnBoardKeepsLighting',
    });
    markDriveLive();
  });
}

const DRIVES = [
  ["Put on board's timed drive (45 s)", () => startTapDrive(45_000), 'stop_window'],
  ['an open-ended swipe drive', () => startTapDrive(null), 'stop_driving'],
  [
    "Always drive the wall's drive",
    () => {
      act(() => {
        startAlwaysDrive({ sessionId: null, boardId: 7 });
      });
    },
    'stop_driving',
  ],
] as const;

const onTap = vi.fn();
const onLongPress = vi.fn();

type ButtonOptions = { onWall?: boolean; hasClimb?: boolean };

function buttonProps(connected: boolean, { onWall = true, hasClimb = true }: ButtonOptions = {}) {
  return {
    input: {
      lights: true,
      explicitSlots: false,
      connected,
      pending: false,
      puttingUp: false,
      pressAction: connected ? ('disconnect' as const) : ('connect' as const),
      onWall,
      hasClimb,
    },
    onTap,
    onLongPress,
  };
}

function renderButton(options: ButtonOptions = {}) {
  const connected = signals.board.localConnected;
  const view = render(createElement(CreateWallButton, buttonProps(connected, options)));
  return {
    ...view,
    button: () => view.getByRole('button'),
    linkDrops: () => {
      signals.board = { localConnected: false, ledless: false, inAppBoardConnection: 'disconnected' };
      view.rerender(createElement(CreateWallButton, buttonProps(false, options)));
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  resetDriveModeForTests();
  signals.board = { localConnected: true, ledless: false, inAppBoardConnection: 'connectedByMe' };
  for (const mock of [
    onTap,
    onLongPress,
    signals.driveEnded,
    signals.wallControlTapped,
    signals.hapticLight,
    signals.hapticMedium,
    signals.announceQueued,
  ]) {
    mock.mockClear();
  }
});
afterEach(() => {
  cleanup();
  resetDriveModeForTests();
  resetAllSettings();
  vi.useRealTimers();
});

describe("the creator's Put on board button", () => {
  it('sits under the brushes as the full-width wall button', () => {
    const view = renderButton({ onWall: false });
    expect(view.getByTestId('create-wall-button')).toBeTruthy();
    expect(view.button().getAttribute('data-label')).toBe('putOnBoard');
  });

  it('connects with no link: the tap is the connect', () => {
    signals.board = { localConnected: false, ledless: false, inAppBoardConnection: 'disconnected' };
    const view = renderButton({ onWall: false });
    expect(view.button().getAttribute('data-state')).toBe('connect');
    expect(view.button().getAttribute('data-label')).toBe('putOnBoard');
    fireEvent.click(view.button());
    expect(onTap).toHaveBeenCalledWith('connect');
    expect(signals.hapticMedium).toHaveBeenCalledOnce();
  });

  it('puts the climb on the wall while linked and painting', () => {
    const view = renderButton({ onWall: false });
    fireEvent.click(view.button());
    expect(onTap).toHaveBeenCalledWith('put_on_wall');
  });

  it('says Disconnect board once the climb is on the wall, and the tap disconnects', () => {
    const view = renderButton();
    expect(view.button().getAttribute('data-label')).toBe('disconnectBoard');
    fireEvent.click(view.button());
    expect(onTap).toHaveBeenCalledWith('disconnect');
    expect(signals.hapticMedium).toHaveBeenCalledOnce();
    expect(signals.wallControlTapped).not.toHaveBeenCalled();
  });

  it('opens the board sheet on a hold while linked', () => {
    const view = renderButton();
    fireEvent.contextMenu(view.button());
    expect(onLongPress).toHaveBeenCalledOnce();
  });

  it('still disconnects on an empty board while linked', () => {
    const view = renderButton({ onWall: false, hasClimb: false });
    expect(view.button().getAttribute('data-label')).toBe('disconnectBoard');
    fireEvent.click(view.button());
    expect(onTap).toHaveBeenCalledWith('disconnect');
  });

  it('does nothing on a no-op tap, and does not buzz', () => {
    const view = render(
      createElement(CreateWallButton, {
        input: { ...buttonProps(false).input, lights: false, hasClimb: false },
        onTap,
        onLongPress,
      }),
    );
    expect(view.getByRole('button').getAttribute('data-tap')).toBe('noop');
    fireEvent.click(view.getByRole('button'));
    expect(onTap).not.toHaveBeenCalled();
    expect(signals.hapticMedium).not.toHaveBeenCalled();
  });

  it.each(DRIVES)('stops %s on a tap and keeps the link: no disconnect', (_drive, start, action) => {
    start();
    const view = renderButton();
    fireEvent.click(view.button());
    expect(getDriveMode()).toBeNull();
    expect(getLastDriveModeExitReason()).toBe('stopped');
    expect(isDrivingStoppedForLink()).toBe(true);
    expect(onTap).not.toHaveBeenCalled();
    expect(signals.driveEnded).toHaveBeenCalledOnce();
    expect(signals.driveEnded).toHaveBeenCalledWith(expect.objectContaining({ reason: 'stopped' }));
    // The stop's light buzz, never the toggle's medium one.
    expect(signals.hapticLight).toHaveBeenCalledOnce();
    expect(signals.hapticMedium).not.toHaveBeenCalled();
    expect(signals.announceQueued).toHaveBeenCalledWith('playView.wallControl.stoppedDriving');
    expect(signals.wallControlTapped).toHaveBeenCalledOnce();
    expect(signals.wallControlTapped).toHaveBeenCalledWith({ state: 'lit', action, control: 'create_climb' });
  });

  it.each(DRIVES)('says You are driving the wall during %s, even mid-paint', (_drive, start) => {
    start();
    const view = renderButton({ onWall: false });
    expect(view.button().getAttribute('data-label')).toBe('youAreDriving');
    expect(view.button().getAttribute('data-tap')).toBe('stop_driving');
    fireEvent.click(view.button());
    expect(onTap).not.toHaveBeenCalled();
    expect(view.button().getAttribute('data-label')).toBe('putOnBoard');
  });

  it('runs its own tap while a drive is still arming: nothing drives yet', () => {
    act(() => {
      enterDriveMode({ startedBy: 'tap', sessionId: null, boardId: 7, windowMs: 45_000 });
    });
    const view = renderButton();
    fireEvent.click(view.button());
    expect(onTap).toHaveBeenCalledWith('disconnect');
  });

  it('drops the second tap of a double tap: one stop, never a hang-up', () => {
    startTapDrive(45_000);
    const view = renderButton();
    fireEvent.click(view.button());
    act(() => {
      vi.advanceTimersByTime(DISCONNECT_TAP_GUARD_MS - 1);
    });
    fireEvent.click(view.button());
    expect(onTap).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    fireEvent.click(view.button());
    expect(onTap).toHaveBeenCalledOnce();
  });

  it('drops a tap that lands just after the timed drive ran out: it was aimed at the stop', () => {
    startTapDrive(45_000);
    const view = renderButton();
    act(() => {
      exitDriveMode('window_ended');
    });
    act(() => {
      vi.advanceTimersByTime(WINDOW_END_TAP_GRACE_MS - 1);
    });
    fireEvent.click(view.button());
    expect(onTap).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    fireEvent.click(view.button());
    expect(onTap).toHaveBeenCalledOnce();
  });

  it('says Board disconnected once the link drops after a stop, with Disconnect Bluetooth when driving ends on', () => {
    setSetting('disconnectWhenDrivingEnds', true);
    startTapDrive(null);
    const view = renderButton();
    fireEvent.click(view.button());
    expect(signals.announceQueued).toHaveBeenLastCalledWith('playView.wallControl.stoppedDriving');
    expect(signals.announceQueued).not.toHaveBeenCalledWith('ble.barControl.disconnectedLabel');
    view.linkDrops();
    expect(signals.announceQueued).toHaveBeenLastCalledWith('ble.barControl.disconnectedLabel');
    expect(signals.announceQueued).toHaveBeenCalledTimes(2);
  });

  it('says nothing more when the link drops later with the setting off', () => {
    startTapDrive(null);
    const view = renderButton();
    fireEvent.click(view.button());
    signals.announceQueued.mockClear();
    view.linkDrops();
    expect(signals.announceQueued).not.toHaveBeenCalled();
  });
});
