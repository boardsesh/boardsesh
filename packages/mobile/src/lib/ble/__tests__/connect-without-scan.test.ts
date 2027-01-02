import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AndroidScanBlock } from '../android-scan-access';

// Which way a connect goes on an Android build whose scans need location: the
// address it knows, the picker, or a scan.

const phone = vi.hoisted(() => ({
  block: null as AndroidScanBlock | null,
  cancelDeviceConnection: vi.fn(async () => {}),
}));
vi.mock('../android-scan-access', () => ({ readAndroidScanBlock: async () => phone.block }));
vi.mock('../ble-manager', () => ({
  getBleManager: () => ({ cancelDeviceConnection: phone.cancelDeviceConnection }),
}));

const recent = vi.hoisted(() => ({ pick: null as null | { deviceId: string; rssi: number } }));
vi.mock('../recent-system-list-pick', () => ({ recentSystemListPick: () => recent.pick }));

import {
  KNOWN_ADDRESS_LIMITS,
  connectWithoutScan,
  type ConnectWithoutScanInput,
  type ScanlessDevice,
} from '../connect-without-scan';
import { readScanAccessSession } from '../scan-access-session';

const KNOWN: ScanlessDevice = { deviceId: 'AA:01', name: 'Kilter Board#K1@3' };

function connect(input: Partial<ConnectWithoutScanInput<string>> = {}) {
  const calls = {
    findKnown: vi.fn(async (): Promise<ScanlessDevice | null> => null),
    connectKnown: vi.fn(async (_deviceId: string) => 'link'),
    onConnected: vi.fn(),
    showPicker: vi.fn(() => true),
    addDevice: vi.fn(),
    startScan: vi.fn(),
    onError: vi.fn(),
  };
  const all = { target: 'board' as const, inBackground: false, ...calls, ...input };
  const end = connectWithoutScan<string>(all);
  return { ...calls, ...input, end };
}

/** Lets every read and connect above settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let ends: Array<() => void> = [];
beforeEach(() => {
  ends.forEach((end) => end());
  ends = [];
  phone.block = null;
  recent.pick = null;
  phone.cancelDeviceConnection.mockClear();
});
function run(input?: Partial<ConnectWithoutScanInput<string>>) {
  const attempt = connect(input);
  ends.push(attempt.end);
  return attempt;
}

describe('a phone that may scan', () => {
  it('scans, and never looks for an address', async () => {
    const attempt = run({ findKnown: vi.fn(async () => KNOWN) });
    await settle();
    expect(attempt.startScan).toHaveBeenCalledOnce();
    expect(attempt.findKnown).not.toHaveBeenCalled();
    expect(readScanAccessSession()).toBeNull();
  });

  it('goes to the known address from the notification, where a scan hears nothing', async () => {
    const attempt = run({ inBackground: true, findKnown: vi.fn(async () => KNOWN) });
    await settle();
    expect(attempt.onConnected).toHaveBeenCalledExactlyOnceWith(KNOWN, 'link');
    expect(attempt.startScan).not.toHaveBeenCalled();
    // Nothing follows it there, so it gets the time any connect gets.
    expect(attempt.connectKnown).toHaveBeenCalledExactlyOnceWith('AA:01', undefined);
  });

  it('scans from the notification when it knows no address', async () => {
    const attempt = run({ inBackground: true });
    await settle();
    expect(attempt.startScan).toHaveBeenCalledOnce();
  });
});

describe('a phone that may not scan', () => {
  beforeEach(() => {
    phone.block = 'location_permission';
  });

  it('connects to a known board without a scan or a picker', async () => {
    const attempt = run({ findKnown: vi.fn(async () => KNOWN) });
    await settle();
    expect(attempt.connectKnown).toHaveBeenCalledExactlyOnceWith('AA:01', KNOWN_ADDRESS_LIMITS);
    expect(attempt.onConnected).toHaveBeenCalledExactlyOnceWith(KNOWN, 'link');
    expect(attempt.showPicker).not.toHaveBeenCalled();
    expect(attempt.startScan).not.toHaveBeenCalled();
  });

  it("opens Android's list when the known board does not answer", async () => {
    const attempt = run({
      findKnown: vi.fn(async () => KNOWN),
      connectKnown: vi.fn(async () => {
        throw new Error('out of range');
      }),
    });
    await settle();
    expect(attempt.onConnected).not.toHaveBeenCalled();
    expect(attempt.startScan).not.toHaveBeenCalled();
    expect(readScanAccessSession()).toMatchObject({ block: 'location_permission', opensSystemList: true });
  });

  it('explains itself first when it knows no board: nothing opens by itself', async () => {
    const attempt = run();
    await settle();
    expect(attempt.connectKnown).not.toHaveBeenCalled();
    expect(readScanAccessSession()).toMatchObject({ target: 'board', opensSystemList: false });
  });

  it('lists the box they just picked for the board picker, and connects to nothing', async () => {
    recent.pick = { deviceId: 'AA:03', rssi: -50 };
    const attempt = run();
    await settle();
    expect(attempt.addDevice).toHaveBeenCalledExactlyOnceWith(recent.pick);
    expect(attempt.connectKnown).not.toHaveBeenCalled();
    expect(readScanAccessSession()).toMatchObject({ opensSystemList: false });
  });

  it("puts a pick from Android's list into the picker, which still has to choose it", async () => {
    const attempt = run();
    await settle();
    readScanAccessSession()?.onPicked({ deviceId: 'AA:02', rssi: -50 });
    expect(attempt.addDevice).toHaveBeenCalledExactlyOnceWith({ deviceId: 'AA:02', rssi: -50 });
    expect(attempt.connectKnown).not.toHaveBeenCalled();
  });

  it('scans once, into the same picker, when the climber allows location', async () => {
    const attempt = run();
    await settle();
    const session = readScanAccessSession();
    session?.onAccess();
    session?.onAccess();
    expect(attempt.startScan).toHaveBeenCalledOnce();
    expect(readScanAccessSession()).toBeNull();
  });

  it('shows no picker for a connect nobody can see', async () => {
    run({ inBackground: true, showPicker: vi.fn(() => false) });
    await settle();
    expect(readScanAccessSession()).toBeNull();
  });
});

describe('ending it', () => {
  beforeEach(() => {
    phone.block = 'location_permission';
  });

  it('takes the panel away, and ignores a pick that lands afterwards', async () => {
    const attempt = run();
    await settle();
    const session = readScanAccessSession();
    attempt.end();
    expect(readScanAccessSession()).toBeNull();
    session?.onPicked({ deviceId: 'AA:02', rssi: -50 });
    session?.onAccess();
    expect(attempt.addDevice).not.toHaveBeenCalled();
    expect(attempt.startScan).not.toHaveBeenCalled();
  });

  it('lets go of a board that answers after a cancel', async () => {
    let answer: (link: string) => void = () => {};
    const attempt = run({
      findKnown: vi.fn(async () => KNOWN),
      connectKnown: vi.fn(() => new Promise<string>((resolve) => (answer = resolve))),
    });
    await settle();
    attempt.end();
    expect(phone.cancelDeviceConnection).toHaveBeenCalledWith('AA:01');
    phone.cancelDeviceConnection.mockClear();
    answer('link');
    await settle();
    expect(attempt.onConnected).not.toHaveBeenCalled();
    expect(phone.cancelDeviceConnection).toHaveBeenCalledWith('AA:01');
  });

  it('opens nothing when cancelled while it is still reading', async () => {
    const attempt = run({ findKnown: vi.fn(async () => KNOWN) });
    attempt.end();
    await settle();
    expect(attempt.connectKnown).not.toHaveBeenCalled();
    expect(readScanAccessSession()).toBeNull();
  });
});

it('reports a scan that threw on start', async () => {
  const attempt = run({
    startScan: vi.fn(() => {
      throw new Error('no radio');
    }),
  });
  await settle();
  expect(attempt.onError).toHaveBeenCalledExactlyOnceWith(new Error('no radio'));
});
