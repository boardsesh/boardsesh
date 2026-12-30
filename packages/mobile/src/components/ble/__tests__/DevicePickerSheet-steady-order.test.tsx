// @vitest-environment jsdom
// The picker's rows under a climber's finger (#9475), through the real grouping,
// the real scan cache and the real settling hook. DevicePickerSheet.test.tsx
// covers what the sheet says; the hook's own rules are in
// use-steady-scan-order.test.tsx.
import { act, render } from '@testing-library/react';
import { createElement, forwardRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedBoardEntry } from '../../../lib/ble/resolve-serials';
import { upsertDiscoveredDevice } from '../../../lib/ble/scan-device-cache';
import type { DiscoveredDevice } from '../../../lib/ble/types';

type ChildrenProps = { children?: ReactNode };
vi.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 35 },
  View: ({ children }: ChildrenProps) => createElement('div', {}, children),
  ActivityIndicator: () => null,
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));
type ListProps = { data?: DiscoveredDevice[] };
vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetFlatList: ({ data }: ListProps) =>
    createElement('div', { 'data-ids': data?.map((device) => device.deviceId).join(' ') }),
  BottomSheetScrollView: ({ children }: ChildrenProps) => createElement('div', {}, children),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: forwardRef(function ModalSheetMock({ children }: ChildrenProps) {
    return createElement('div', {}, children);
  }),
}));
vi.mock('../../../providers/sheet-presentation-provider', () => ({
  dismissManagedSheetAndWait: () => new Promise(() => {}),
}));
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: () => null }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/onboarding/device-picker-no-lights', () => ({ recordDevicePickerNoLights: vi.fn() }));
vi.mock('../../../lib/ble/use-android-scan-location-hint', () => ({ useAndroidScanLocationHint: () => ({}) }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../DeviceCard', () => ({ DeviceCard: () => null }));
vi.mock('../ScanTips', () => ({ ScanTips: () => null }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));

import { DevicePickerSheet } from '../DevicePickerSheet';
import { SCAN_ORDER_SETTLE_MS } from '../use-steady-scan-order';

const TARGET = { boardUuid: 'wall', boardName: 'tension' };
const NOTHING_NAMED: ReadonlyMap<string, ResolvedBoardEntry> = new Map();

function recorded(serialNumber: string, boardUuid: string): ResolvedBoardEntry {
  return {
    kind: 'recorded',
    config: {
      serialNumber,
      boardName: 'tension',
      boardUuid,
      boardSlug: null,
      layoutId: 10,
      sizeId: 8,
      setIds: '12,13',
      apiLevel: 3,
      updatedAt: '2026-12-29T00:00:00Z',
    },
  };
}

/** One picker session fed by adverts, as the adapter feeds it. */
function openPicker(targetBoard?: typeof TARGET) {
  const heard = new Map<string, DiscoveredDevice>();
  let resolvedBoards = NOTHING_NAMED;
  let devices: DiscoveredDevice[] = [];
  let closing = false;
  const sheet = () => (
    <DevicePickerSheet
      closing={closing}
      devices={devices}
      onSelect={vi.fn()}
      onDismiss={vi.fn()}
      isScanning
      resolvedBoards={resolvedBoards}
      targetBoard={targetBoard}
    />
  );
  const { container, rerender } = render(sheet());
  return {
    rows: () => container.querySelector('[data-ids]')?.getAttribute('data-ids'),
    hear: (serial: string, rssi: number) => {
      const device = { deviceId: serial, name: `Tension Board#${serial}@3`, rssi };
      if (upsertDiscoveredDevice(heard, device)) {
        devices = [...heard.values()];
        rerender(sheet());
      }
    },
    nameBoards: (named: ReadonlyMap<string, ResolvedBoardEntry>) => {
      resolvedBoards = named;
      rerender(sheet());
    },
    close: () => {
      closing = true;
      rerender(sheet());
    },
    settle: () =>
      act(() => {
        vi.advanceTimersByTime(SCAN_ORDER_SETTLE_MS);
      }),
  };
}

describe('DevicePickerSheet rows under a finger (#9475)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('never swaps drawn rows as their signals cross', () => {
    const picker = openPicker();
    picker.hear('near', -45);
    picker.hear('far', -85);
    picker.settle();
    expect(picker.rows()).toBe('near far');
    picker.hear('near', -90);
    picker.hear('far', -50);
    expect(picker.rows()).toBe('near far');
    // Nor while the sheet slides away after a pick.
    picker.close();
    expect(picker.rows()).toBe('near far');
  });

  it('leaves neighbours in place when a box is heard and then named as another board', () => {
    const picker = openPicker(TARGET);
    picker.hear('mine', -50);
    picker.hear('neighbour', -60);
    const named = new Map([
      ['mine', recorded('mine', 'wall')],
      ['neighbour', recorded('neighbour', 'other-wall')],
    ]);
    picker.nameBoards(named);
    picker.settle();
    picker.hear('late', -30);
    expect(picker.rows()).toBe('mine neighbour late');
    picker.nameBoards(new Map([...named, ['late', recorded('late', 'third-wall')]]));
    expect(picker.rows()).toBe('mine neighbour late');
  });

  it('brings the saved board to the top when a late lookup names it', () => {
    const picker = openPicker(TARGET);
    picker.hear('neighbour', -40);
    picker.hear('other', -50);
    picker.hear('mine', -70);
    picker.settle();
    picker.nameBoards(new Map([['mine', recorded('mine', 'wall')]]));
    expect(picker.rows()).toBe('mine neighbour other');
  });
});
