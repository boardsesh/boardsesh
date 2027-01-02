// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { DiscoveredDevice } from '../../../lib/ble/types';

// The device picker while Android won't let it scan. What the panel does is
// use-scan-access.test.tsx's; here it is what the sheet shows around it, and
// that a pick in Android's own list counts as a tap.

const scanAccess = vi.hoisted(() => ({
  input: null as null | { onPicked: (device: DiscoveredDevice) => void },
  listOutcome: null as 'none_found' | 'failed' | null,
}));
vi.mock('../../../lib/ble/use-scan-access', () => ({
  useScanAccess: (input: typeof scanAccess.input) => {
    scanAccess.input = input;
    return input && { block: 'location_permission', listOutcome: scanAccess.listOutcome };
  },
}));
vi.mock('../ScanAccessPanel', () => ({ ScanAccessPanel: () => createElement('p', null, 'scan-access') }));

type Children = { children?: ReactNode };
vi.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 34 },
  View: ({ children }: Children) => createElement('div', null, children),
  ActivityIndicator: () => createElement('p', null, 'spinner'),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));
vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetFlatList: ({ ListFooterComponent }: { ListFooterComponent?: ReactNode }) =>
    createElement('div', null, ListFooterComponent),
  BottomSheetScrollView: ({ children }: Children) => createElement('div', null, children),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({ children }: Children) => createElement('div', null, children),
}));
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: () => null }));
vi.mock('../../../providers/sheet-presentation-provider', () => ({ dismissManagedSheetAndWait: vi.fn() }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/onboarding/device-picker-no-lights', () => ({ recordDevicePickerNoLights: vi.fn() }));
vi.mock('../../../lib/ble/use-android-scan-location-hint', () => ({ useAndroidScanLocationHint: () => ({}) }));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../DeviceCard', () => ({ DeviceCard: () => null }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));

import { openScanAccessSession } from '../../../lib/ble/scan-access-session';
import { DevicePickerSheet } from '../DevicePickerSheet';

const device = (id: string): DiscoveredDevice => ({ deviceId: id, name: `Kilter Board#${id}@3`, rssi: -50 });
const onPicked = vi.fn();
let close = () => {};

function renderSheet(isScanning = false) {
  const onSelect = vi.fn();
  const sheet = (devices: DiscoveredDevice[]) => (
    <DevicePickerSheet
      devices={devices}
      onSelect={onSelect}
      onDismiss={vi.fn()}
      isScanning={isScanning}
      resolvedBoards={new Map()}
      currentBoardConfig={{ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' }}
    />
  );
  const { container, rerender } = render(sheet([]));
  return {
    onSelect,
    text: () => container.textContent ?? '',
    list: (ids: string[]) => rerender(sheet(ids.map(device))),
  };
}

beforeEach(() => {
  scanAccess.listOutcome = null;
  onPicked.mockClear();
  close = openScanAccessSession({
    target: 'board',
    block: 'location_permission',
    opensSystemList: false,
    onPicked,
    onAccess: vi.fn(),
  });
});
afterEach(() => act(() => close()));

describe('DevicePickerSheet while Android won’t let it scan', () => {
  it('offers the ways on, never an empty list or a spinner', () => {
    const { text } = renderSheet(true);
    expect(text()).toContain('scan-access');
    expect(text()).not.toContain('spinner');
    expect(text()).not.toContain('ble.noDevicesFound');
    expect(text()).not.toContain('ble.troubleshootTitle');
  });

  it('gives the hardware tips once Android’s own list heard nothing either', () => {
    scanAccess.listOutcome = 'none_found';
    const { text } = renderSheet();
    expect(text()).toContain('scan-access');
    expect(text()).toContain('ble.troubleshootTitle');
  });

  it('takes a pick in Android’s list as a tap on that row, once', () => {
    const { onSelect, list } = renderSheet();
    act(() => scanAccess.input?.onPicked(device('a')));
    expect(onPicked).toHaveBeenCalledExactlyOnceWith(device('a'));
    // Not in this list yet.
    expect(onSelect).not.toHaveBeenCalled();
    list(['a']);
    list(['a', 'b']);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('a');
  });

  it('goes back to scanning once Android allows it', () => {
    const { text } = renderSheet(true);
    act(() => close());
    expect(text()).not.toContain('scan-access');
    expect(text()).toContain('spinner');
  });
});
