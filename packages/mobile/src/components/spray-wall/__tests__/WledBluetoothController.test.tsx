// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscoveredDevice } from '../../../lib/ble/types';
import type { SprayWallLedSettings } from '../../../lib/spray/spray-wall-led-cache';

// Finding a Bluetooth controller when Android won't let this build scan.

type AccessInput = {
  target: string;
  block: string;
  onPicked: (device: DiscoveredDevice) => void;
  onAccess: () => void;
};
const mocks = vi.hoisted(() => ({ discover: vi.fn(), access: null as AccessInput | null }));
vi.mock('../../../lib/spray/wled-ble-native', () => ({ discoverWledBluetooth: mocks.discover }));
vi.mock('../../../lib/ble/use-scan-access', () => ({
  useScanAccess: (input: AccessInput | null) => {
    mocks.access = input;
    return input;
  },
}));
vi.mock('../../ble/ScanAccessPanel', () => ({ ScanAccessPanel: () => createElement('p', null, 'scan-access') }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({ data }: { data: unknown[] }) => createElement('output', null, `controllers:${data.length}`),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { type: 'button', onClick: onPress }, title),
}));

import { WledBluetoothController } from '../WledBluetoothController';

const settings = { controller: { type: 'wled-ble', url: '' } } as unknown as SprayWallLedSettings;
const blocked = (block: string) => Object.assign(new Error('unavailable'), { block });

async function find() {
  render(
    <WledBluetoothController settings={settings} disabled={false} save={vi.fn()} lightAll={vi.fn()} clear={vi.fn()} />,
  );
  await act(async () => {
    fireEvent.click(screen.getByText('sprayLed.bluetooth.find'));
  });
}

beforeEach(() => {
  mocks.discover.mockReset();
  mocks.access = null;
});
afterEach(cleanup);

describe('WledBluetoothController', () => {
  it('offers the ways on instead of a failure, and probes the pick without a scan', async () => {
    mocks.discover.mockRejectedValueOnce(blocked('location_permission')).mockResolvedValueOnce([{}]);
    await find();
    expect(screen.queryByText('scan-access')).not.toBeNull();
    expect(screen.queryByText('sprayLed.bluetooth.failed')).toBeNull();
    expect(mocks.access).toMatchObject({ target: 'wled', block: 'location_permission' });

    await act(async () => mocks.access?.onPicked({ deviceId: 'AA:01', rssi: -40 }));
    expect(mocks.discover).toHaveBeenLastCalledWith(expect.any(AbortSignal), 'AA:01');
    expect(screen.queryByText('controllers:1')).not.toBeNull();
    expect(screen.queryByText('scan-access')).toBeNull();
  });

  it('looks again once Android allows the scan', async () => {
    mocks.discover.mockRejectedValueOnce(blocked('location_off')).mockResolvedValueOnce([]);
    await find();
    await act(async () => mocks.access?.onAccess());
    expect(mocks.discover).toHaveBeenLastCalledWith(expect.any(AbortSignal), undefined);
    expect(screen.queryByText('sprayLed.bluetooth.empty')).not.toBeNull();
  });

  it('still says so when looking failed for any other reason', async () => {
    mocks.discover.mockRejectedValueOnce(new Error('radio'));
    await find();
    expect(screen.queryByText('sprayLed.bluetooth.failed')).not.toBeNull();
    expect(mocks.access).toBeNull();
  });
});
