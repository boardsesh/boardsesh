import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  reveal: vi.fn(),
  lastConnected: null as { serial: string | null; configKey: string } | null,
  position: vi.fn(),
  reported: vi.fn(),
}));
vi.mock('../guest-wifi-requests', () => ({ revealGuestWifiPassword: phone.reveal }));
vi.mock('../../ble/last-connected-board-store', () => ({
  getStoredLastConnectedBoard: async () => phone.lastConnected,
}));
vi.mock('../../use-device-location', () => ({ readPositionIfAllowed: phone.position }));
vi.mock('../../error-reporting', () => ({ reportHandledError: phone.reported }));
vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage');
  },
}));

import type { QuickstartScanDevice } from '../../ble/quickstart-scan-device';
import { noteAppOpenScanEnded, resetRecentBoardScansForTests } from '../../ble/recent-board-scan';
import { getCredentialGeneration, invalidateCredentialSnapshots } from '../../privacy/privacy-cache';
import { askWifiPassword, boardsInReach, MAX_HEARD_BOARDS } from '../ask-wifi-password';

const PASSWORD = { ssid: 'Cellar_Guest', password: 'climbhard' };
const HERE = { latitude: 51.5, longitude: -0.1, accuracyMeters: 20, ageMs: 0, receivedAtMs: 0 };
const HOUR = 60 * 60 * 1000;

const heard = (serial: string | null, rssi: number | null, boardType: string | null = 'kilter') =>
  ({ serial, rssi, boardType }) as QuickstartScanDevice;
const hear = (devices: QuickstartScanDevice[], agoMs = 0) => {
  const endedAtMs = Date.now() - agoMs;
  noteAppOpenScanEnded({ devices, startedAtMs: endedAtMs - 6000, endedAtMs }, getCredentialGeneration());
};
const ask = (changes: Partial<Parameters<typeof askWifiPassword>[0]> = {}) =>
  askWifiPassword({ gymUuid: 'cellar', isStaff: false, isConnected: false, ...changes });
const no = (code: string, extensions: object = {}) =>
  Object.assign(new Error(code), {
    response: { status: 200, errors: [{ message: code, extensions: { code, ...extensions } }] },
  });

beforeEach(() => {
  resetRecentBoardScansForTests();
  phone.lastConnected = null;
  phone.reveal.mockReset().mockResolvedValue(PASSWORD);
  phone.position.mockReset().mockResolvedValue(HERE);
  phone.reported.mockReset();
});

describe('the boards it heard', () => {
  it('go nearest first, and never more than the server takes', async () => {
    hear(Array.from({ length: 14 }, (_each, index) => heard(`s${index}`, -90 + index)));
    const boards = await boardsInReach(false);
    expect(boards).toHaveLength(MAX_HEARD_BOARDS);
    expect(boards[0]).toEqual({ boardType: 'kilter', observedSerialNumber: 's13' });
    expect(boards.at(-1)?.observedSerialNumber).toBe('s4');
  });

  it('start with the one it is connected to, which no scan hears, and each goes once', async () => {
    phone.lastConnected = { serial: '751737', configKey: 'tension::9::1::12,13' };
    hear([heard('751737', -40, 'tension'), heard('751737', -50), heard('1', null), heard('2', -60)]);
    expect((await boardsInReach(true)).map(({ boardType, observedSerialNumber }) => boardType + observedSerialNumber)) //
      .toEqual(['tension751737', 'kilter751737', 'kilter2', 'kilter1']);
    expect((await boardsInReach(false))[0]?.observedSerialNumber).toBe('751737');
  });

  it('leave out a box without a serial or a type, and a scan from another visit', async () => {
    hear([heard(null, -40), heard('1', -40, null)]);
    expect(await boardsInReach(false)).toEqual([]);
    hear([heard('1', -40)], 4 * HOUR);
    expect(await boardsInReach(false)).toEqual([]);
    hear([heard('1', -40)], 4 * HOUR - 60_000);
    expect(await boardsInReach(false)).toHaveLength(1);
  });

  it('are none of those the last account on this phone heard', async () => {
    hear([heard('1', -40)]);
    invalidateCredentialSnapshots();
    expect(await boardsInReach(false)).toEqual([]);
  });
});

describe('asking', () => {
  it('sends the boards alone when they are enough, and reads no position', async () => {
    hear([heard('1', -40)]);
    await expect(ask()).resolves.toEqual({ kind: 'password', network: PASSWORD });
    expect(phone.reveal.mock.calls).toEqual([
      [{ gymUuid: 'cellar', heardBoards: [{ boardType: 'kilter', observedSerialNumber: '1' }] }],
    ]);
    expect(phone.position).not.toHaveBeenCalled();
  });

  it('asks again with the position when they weren’t', async () => {
    hear([heard('1', -40)]);
    phone.reveal.mockResolvedValueOnce(null);
    await expect(ask()).resolves.toMatchObject({ kind: 'password' });
    expect(phone.reveal.mock.calls[1]).toEqual([{ gymUuid: 'cellar', position: { latitude: 51.5, longitude: -0.1 } }]);
  });

  it.each([
    ['there is none to read', null],
    ['it is off by a kilometre', { ...HERE, accuracyMeters: 1000 }],
    ['it is an hour old', { ...HERE, ageMs: HOUR }],
  ])('sends no position when %s, and asks once without anything', async (_why, position) => {
    phone.position.mockResolvedValue(position);
    phone.reveal.mockResolvedValue(null);
    await expect(ask()).resolves.toEqual({ kind: 'notHere' });
    expect(phone.reveal.mock.calls).toEqual([[{ gymUuid: 'cellar' }]]);
  });

  it('doesn’t ask without anything when the boards got a no', async () => {
    hear([heard('1', -40)]);
    phone.position.mockResolvedValue(null);
    phone.reveal.mockResolvedValue(null);
    await expect(ask()).resolves.toEqual({ kind: 'notHere' });
    expect(phone.reveal).toHaveBeenCalledOnce();
  });

  it('sends nothing about where staff are', async () => {
    hear([heard('1', -40)]);
    await expect(ask({ isStaff: true, isConnected: true })).resolves.toMatchObject({ kind: 'password' });
    expect(phone.reveal.mock.calls).toEqual([[{ gymUuid: 'cellar' }]]);
    expect(phone.position).not.toHaveBeenCalled();
    phone.reveal.mockResolvedValue(null);
    await expect(ask({ isStaff: true })).resolves.toEqual({ kind: 'failed' });
  });
});

describe('a no', () => {
  it.each([
    [no('RATE_LIMITED', { retryAfterSeconds: 120 }), { kind: 'limit', retryAfterSeconds: 120 }],
    [no('RATE_LIMITED'), { kind: 'limit', retryAfterSeconds: null }],
    [no('SERVICE_UNAVAILABLE'), { kind: 'unavailable' }],
    [no('GYM_WIFI_PASSWORD_UNREADABLE'), { kind: 'unreadable' }],
  ])('%s is told apart, and is no error of ours', async (error, trouble) => {
    phone.reveal.mockRejectedValue(error);
    await expect(ask()).resolves.toEqual(trouble);
    expect(phone.reported).not.toHaveBeenCalled();
  });

  it('that nobody meant is reported, with nothing about the gym', async () => {
    const error = new Error('timeout');
    phone.reveal.mockRejectedValue(error);
    await expect(ask()).resolves.toEqual({ kind: 'failed' });
    expect(phone.reported).toHaveBeenCalledExactlyOnceWith(error, { tags: { source: 'gym-wifi', op: 'reveal' } });
  });
});
