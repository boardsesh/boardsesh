import { beforeEach, describe, expect, it, vi } from 'vitest';

// The addresses an Android phone may connect to without a scan.

const KEY = 'boardsesh_known_device_addresses_v1';

const phone = vi.hoisted(() => ({
  os: 'android' as string,
  transport: undefined as object | undefined,
  stored: new Map<string, unknown>(),
  getPreference: vi.fn(),
  setPreference: vi.fn(),
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));
vi.mock('../transport-runtime', () => ({ bluetoothTransport: () => phone.transport }));
vi.mock('../recognized-board-devices-store', () => ({
  normalizeBoardDeviceId: (deviceId: string) => deviceId.toUpperCase(),
}));
vi.mock('../../preference-store', () => ({
  getPreference: phone.getPreference,
  setPreference: phone.setPreference,
  removePreference: async (key: string) => {
    phone.stored.delete(key);
  },
}));

let store: typeof import('../known-device-addresses-store');

beforeEach(async () => {
  phone.os = 'android';
  phone.transport = undefined;
  phone.stored = new Map();
  phone.getPreference.mockReset().mockImplementation(async (key: string) => phone.stored.get(key) ?? null);
  phone.setPreference.mockReset().mockImplementation(async (key: string, value: unknown) => {
    phone.stored.set(key, value);
  });
  // The list lives in module state.
  vi.resetModules();
  store = await import('../known-device-addresses-store');
});

const anything = () => true;

describe('rememberDeviceAddress', () => {
  it('keeps the address, its kind and its name for the next launch', async () => {
    await store.rememberDeviceAddress({ kind: 'board', deviceId: 'aa:01', name: 'Kilter Board#K1@3' });
    vi.resetModules();
    const nextLaunch = await import('../known-device-addresses-store');
    expect(await nextLaunch.findKnownDeviceAddress('board', anything)).toMatchObject({
      deviceId: 'AA:01',
      name: 'Kilter Board#K1@3',
    });
  });

  it('keeps the name it knew when a connect by address learns none', async () => {
    await store.rememberDeviceAddress({ kind: 'board', deviceId: 'aa:01', name: 'Kilter Board#K1@3' });
    await store.rememberDeviceAddress({ kind: 'board', deviceId: 'AA:01' });
    expect(phone.stored.get(KEY)).toMatchObject([{ deviceId: 'AA:01', name: 'Kilter Board#K1@3' }]);
  });

  it('puts the latest connect first, so a serial seen at two addresses gives the newer', async () => {
    await store.rememberDeviceAddress({ kind: 'board', deviceId: 'AA:01', name: 'Kilter Board#K1@3' });
    await store.rememberDeviceAddress({ kind: 'board', deviceId: 'AA:02', name: 'Kilter Board#K1@3' });
    const known = await store.findKnownDeviceAddress('board', ({ name }) => name === 'Kilter Board#K1@3');
    expect(known?.deviceId).toBe('AA:02');
  });

  it('loses nothing when two connects settle together', async () => {
    await Promise.all([
      store.rememberDeviceAddress({ kind: 'board', deviceId: 'AA:01' }),
      store.rememberDeviceAddress({ kind: 'timer', deviceId: 'AA:02' }),
    ]);
    expect(phone.stored.get(KEY)).toHaveLength(2);
  });

  it('drops the oldest past the limit', async () => {
    for (let box = 0; box <= store.MAX_KNOWN_DEVICE_ADDRESSES; box += 1) {
      await store.rememberDeviceAddress({ kind: 'board', deviceId: `BOX-${box}` });
    }
    expect(phone.stored.get(KEY)).toHaveLength(store.MAX_KNOWN_DEVICE_ADDRESSES);
    expect(await store.findKnownDeviceAddress('board', ({ deviceId }) => deviceId === 'BOX-0')).toBeNull();
  });

  it.each([
    { name: 'iOS', change: () => (phone.os = 'ios') },
    { name: 'an installed transport', change: () => (phone.transport = {}) },
  ])('stores nothing on $name', async ({ change }) => {
    change();
    await store.rememberDeviceAddress({ kind: 'board', deviceId: 'AA:01' });
    expect(phone.setPreference).not.toHaveBeenCalled();
  });
});

describe('findKnownDeviceAddress', () => {
  it('only looks at its own kind', async () => {
    await store.rememberDeviceAddress({ kind: 'timer', deviceId: 'AA:01' });
    expect(await store.findKnownDeviceAddress('board', anything)).toBeNull();
  });

  it('skips stored entries it cannot read', async () => {
    phone.stored.set(KEY, [null, 'AA:01', { kind: 'fridge', deviceId: 'AA:02', savedAt: 1 }, { kind: 'board' }]);
    expect(await store.findKnownDeviceAddress('board', anything)).toBeNull();
  });

  it('answers null when storage fails, and recovers', async () => {
    phone.stored.set(KEY, [{ kind: 'board', deviceId: 'AA:01', savedAt: 1 }]);
    phone.getPreference.mockRejectedValueOnce(new Error('locked'));
    expect(await store.findKnownDeviceAddress('board', anything)).toBeNull();
    expect((await store.findKnownDeviceAddress('board', anything))?.deviceId).toBe('AA:01');
  });
});

describe('knownDeviceIds', () => {
  it('lists every kind, and tells an unreadable list from an empty one', async () => {
    expect(await store.knownDeviceIds()).toEqual([]);
    await store.rememberDeviceAddress({ kind: 'board', deviceId: 'AA:01' });
    await store.rememberDeviceAddress({ kind: 'timer', deviceId: 'AA:02' });
    expect(await store.knownDeviceIds()).toEqual(['AA:02', 'AA:01']);
    vi.resetModules();
    const nextLaunch = await import('../known-device-addresses-store');
    phone.getPreference.mockRejectedValueOnce(new Error('locked'));
    expect(await nextLaunch.knownDeviceIds()).toBeNull();
  });
});

describe('clearKnownDeviceAddresses', () => {
  it('forgets one kind, or all of them', async () => {
    await store.rememberDeviceAddress({ kind: 'board', deviceId: 'AA:01' });
    await store.rememberDeviceAddress({ kind: 'wled', deviceId: 'AA:02', key: 'wall' });
    await store.clearKnownDeviceAddresses('wled');
    expect(phone.stored.get(KEY)).toMatchObject([{ kind: 'board' }]);
    await store.clearKnownDeviceAddresses();
    expect(phone.stored.has(KEY)).toBe(false);
    expect(await store.findKnownDeviceAddress('board', anything)).toBeNull();
  });
});
