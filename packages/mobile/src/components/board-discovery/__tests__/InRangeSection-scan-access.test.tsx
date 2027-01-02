// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import settingsCatalog from '@boardsesh/i18n/locales/en-US/settings.json';
import type { ScanAccess } from '../../../lib/ble/use-scan-access';

// The top of the board picker on an Android build that may not scan at all yet.
// It never looked, so "heard nothing" is not the condition, and nothing may read
// like an empty result.

type Children = { children?: ReactNode };
vi.mock('react-native', () => ({
  View: ({ children }: Children) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 393, height: 852, scale: 3, fontScale: 1 }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      key
        .split('.')
        .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], settingsCatalog),
  }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Card', () => ({ Card: ({ children }: Children) => createElement('section', null, children) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { type: 'button', onClick: onPress }, title),
}));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../ShelfHeader', () => ({
  SHELF_SECTION_GAP: 28,
  ShelfSection: ({ children }: Children) => createElement('section', null, children),
}));
vi.mock('../../EmptyState', () => ({ EmptyState: () => null }));
vi.mock('../../TextAction', () => ({ TextAction: () => null }));
vi.mock('../../InsetGroupedList', () => ({ InsetGroupedList: () => null, insetGroupedRowStyles: {} }));
vi.mock('../../ArtRow', () => ({ ArtRow: () => null }));
vi.mock('../../boards/BoardThumbnail', () => ({ BoardThumbnailView: () => null }));
vi.mock('../BoardRowList', () => ({ BoardRowList: () => null }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../lib/open-app-settings', () => ({ canOpenAppSettings: () => true, openAppSettings: vi.fn() }));
vi.mock('../../../theme/tokens', () => ({ spacing: {}, borderRadius: {} }));

import { InRangeSection, type InRangeSectionProps } from '../InRangeSection';

const copy = settingsCatalog.ble;

function open(over: Partial<ScanAccess> = {}): ScanAccess {
  const access: ScanAccess = {
    block: 'location_permission',
    busy: null,
    listOutcome: null,
    locationRefused: false,
    hasSystemList: true,
    allowLocation: vi.fn(),
    turnOnLocation: vi.fn(),
    openSystemList: vi.fn(),
    ...over,
  };
  const props = {
    view: {
      notice: null,
      content: { kind: 'none' },
      unnamed: null,
      scanning: false,
      heardNothing: false,
      loudestBoardKey: null,
    },
    BoardArt: () => null,
    locationHint: { kind: 'scan_access', access },
    bluetoothOffFix: 'control_center',
  } as unknown as InRangeSectionProps;
  render(<InRangeSection {...props} />);
  return access;
}

const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

afterEach(cleanup);

describe('the picker when Android won’t let it scan', () => {
  it('gives the reason, then both ways on', () => {
    const access = open();
    expect(screen.getByText(copy.scanAccess.title)).toBeTruthy();
    expect(screen.getByText(copy.scanAccess.body)).toBeTruthy();
    press(copy.locationHintGrant);
    expect(access.allowLocation).toHaveBeenCalledOnce();
    press(copy.scanAccess.useSystemList);
    expect(access.openSystemList).toHaveBeenCalledOnce();
  });

  it('offers only the Location switch while that is off: nothing else would work', () => {
    const access = open({ block: 'location_off' });
    expect(screen.getByText(copy.scanAccess.locationOffBody)).toBeTruthy();
    expect(buttons()).toEqual([copy.locationServicesHintEnable]);
    press(copy.locationServicesHintEnable);
    expect(access.turnOnLocation).toHaveBeenCalledOnce();
  });

  it('offers Settings on a phone without Android’s list', () => {
    open({ hasSystemList: false });
    expect(screen.getByText(copy.scanAccess.locationOnlyBody)).toBeTruthy();
    expect(buttons()).toEqual([copy.locationHintGrant, copy.openSettings]);
  });

  it('adds Settings after a no: Android may have stopped asking', () => {
    open({ locationRefused: true });
    expect(buttons()).toEqual([copy.locationHintGrant, copy.scanAccess.useSystemList, copy.openSettings]);
  });

  it.each([
    { listOutcome: 'none_found', body: copy.scanAccess.noneFound },
    { listOutcome: 'failed', body: copy.scanAccess.listFailed },
    { listOutcome: 'unknown_device', body: copy.scanAccess.unknownDevice },
  ] as const)('says how Android’s list ended: $listOutcome', ({ listOutcome, body }) => {
    open({ listOutcome });
    expect(screen.getByText(body)).toBeTruthy();
    expect(buttons()).toHaveLength(2);
  });
});
