// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

type PermissionState = { granted: boolean; canAskAgain: boolean } | null;
type CameraProps = { active?: boolean; onBarcodeScanned?: (scan: { data: string }) => void };

const cfg = vi.hoisted(() => ({
  permission: null as PermissionState,
  requestPermission: vi.fn(),
  getPermission: vi.fn(),
  cameraProps: null as CameraProps | null,
  router: { replace: vi.fn() },
  openAppSettings: vi.fn(),
  hapticSuccess: vi.fn(),
  hapticWarning: vi.fn(),
  reportHandledError: vi.fn(),
  announce: vi.fn(),
}));

type HostProps = { children?: ReactNode; testID?: string };

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AccessibilityInfo: { announceForAccessibility: cfg.announce },
  View: ({ children, testID }: HostProps) => createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
}));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => cfg.router }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => createElement('div', { role: 'progressbar' }) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, title),
}));
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title, actions, testID }: { title: string; actions?: ReactNode; testID?: string }) =>
    createElement('section', { 'data-testid': testID }, title, actions),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => createElement('p', null, children) }));
vi.mock('../../../lib/board-code-scanner/camera-module', () => ({
  loadBoardCodeCamera: () => ({
    CameraView: (props: CameraProps) => {
      cfg.cameraProps = props;
      return createElement('div', { 'data-testid': 'camera' });
    },
    useCameraPermissions: () => [cfg.permission, cfg.requestPermission, cfg.getPermission],
  }),
}));
vi.mock('../../../lib/board-code-scanner/use-recheck-on-foreground', () => ({ useRecheckOnForeground: () => {} }));
vi.mock('../../../lib/boards/board-create-flow', () => ({ noteBoardFlowSecured: () => {} }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: cfg.reportHandledError }));
vi.mock('../../../lib/haptics', () => ({ hapticSuccess: cfg.hapticSuccess, hapticWarning: cfg.hapticWarning }));
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: cfg.openAppSettings }));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: '#888888' } }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 4: 16 }, borderRadius: { xl: 16 } }));

import { BoardCodeScannerScreen, HANDOFF_RETRY_MS, REFUSED_CAPTION_MS } from '../BoardCodeScannerScreen';

const NOT_OURS = 'WIFI:S:the-garage;T:WPA;P:hunter2;;';
const BOARD_CODE = 'https://www.boardsesh.com/b/the-garage?src=qr&medium=board';
const REFUSED = 'mobile.scanCode.notBoardsesh';

function scan(data: string) {
  act(() => {
    cfg.cameraProps?.onBarcodeScanned?.({ data });
  });
}

describe('BoardCodeScannerScreen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    cfg.permission = { granted: true, canAskAgain: true };
    cfg.cameraProps = null;
    cfg.requestPermission.mockReset();
    cfg.getPermission.mockReset();
    cfg.router.replace.mockReset();
    cfg.openAppSettings.mockReset();
    cfg.hapticSuccess.mockReset();
    cfg.hapticWarning.mockReset();
    cfg.reportHandledError.mockReset();
    cfg.announce.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks for the camera when permission was never asked', () => {
    cfg.permission = { granted: false, canAskAgain: true };
    const view = render(<BoardCodeScannerScreen />);

    expect(view.getByTestId('board-code-scanner-permission')).toBeTruthy();
    fireEvent.click(view.getByText('mobile.scanCode.allowCamera'));
    expect(cfg.requestPermission).toHaveBeenCalledTimes(1);
    expect(view.queryByTestId('camera')).toBeNull();
  });

  it('sends a climber who turned the camera off to Settings', () => {
    cfg.permission = { granted: false, canAskAgain: false };
    const view = render(<BoardCodeScannerScreen />);

    expect(view.getByTestId('board-code-scanner-denied')).toBeTruthy();
    fireEvent.click(view.getByText('mobile.scanCode.openSettings'));
    expect(cfg.openAppSettings).toHaveBeenCalledTimes(1);
  });

  it('refuses a foreign code once, then clears the caption', () => {
    const view = render(<BoardCodeScannerScreen />);

    scan(NOT_OURS);
    scan(NOT_OURS);
    expect(view.queryByText(REFUSED)).not.toBeNull();
    expect(cfg.hapticWarning).toHaveBeenCalledTimes(1);
    expect(cfg.announce).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(REFUSED_CAPTION_MS);
    });
    expect(view.queryByText(REFUSED)).toBeNull();

    // Still the same code in frame: no caption, no buzz.
    scan(NOT_OURS);
    expect(view.queryByText(REFUSED)).toBeNull();
    expect(cfg.hapticWarning).toHaveBeenCalledTimes(1);
    expect(cfg.router.replace).not.toHaveBeenCalled();
  });

  it('opens a board code in place of the scanner and stops reading', () => {
    render(<BoardCodeScannerScreen />);

    scan(BOARD_CODE);
    expect(cfg.router.replace).toHaveBeenCalledWith('/b/the-garage?src=qr&medium=board');
    expect(cfg.hapticSuccess).toHaveBeenCalledTimes(1);
    expect(cfg.cameraProps?.active).toBe(false);
    expect(cfg.cameraProps?.onBarcodeScanned).toBeUndefined();
  });

  it('looks again after a pause when the hand-off fails', () => {
    cfg.router.replace.mockImplementationOnce(() => {
      throw new Error('navigation not ready');
    });
    render(<BoardCodeScannerScreen />);

    scan(BOARD_CODE);
    expect(cfg.reportHandledError).toHaveBeenCalledTimes(1);
    expect(cfg.cameraProps?.active).toBe(false);

    act(() => {
      vi.advanceTimersByTime(HANDOFF_RETRY_MS);
    });
    expect(cfg.cameraProps?.active).toBe(true);

    scan(BOARD_CODE);
    expect(cfg.router.replace).toHaveBeenCalledTimes(2);
  });

  it('clears its timers when the screen goes away', () => {
    const view = render(<BoardCodeScannerScreen />);
    scan(NOT_OURS);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
