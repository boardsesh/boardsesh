import { beforeEach, describe, expect, it, vi } from 'vitest';

// The JS side of modules/companion-pairing. It ships over the air to binaries
// without the module, where every answer has to be "as before".

const native = vi.hoisted(() => ({
  module: null as null | {
    isScanNeverForLocation: () => boolean | null;
    isAvailable: () => boolean;
    pickDevice: (options: unknown) => Promise<unknown>;
    cancelPick: () => Promise<void>;
    forgetPicksExcept: (deviceIds: string[]) => Promise<void>;
  },
}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => native.module }));

/** The module is looked up once, at import. The path skips the suite-wide stub (vite.config.ts). */
async function load() {
  vi.resetModules();
  return import('../../../../modules/companion-pairing/src');
}

beforeEach(() => {
  native.module = {
    isScanNeverForLocation: () => false,
    isAvailable: () => true,
    pickDevice: vi.fn(async () => ({ status: 'cancelled' })),
    cancelPick: vi.fn(async () => {}),
    forgetPicksExcept: vi.fn(async () => {}),
  };
});

describe('a binary without the module', () => {
  it('knows nothing about the flag, has no list, and never rejects', async () => {
    native.module = null;
    const module = await load();
    const { isScanNeverForLocation, isSystemPickerAvailable, pickDevice } = module;
    expect(module.isCompanionPairingInstalled()).toBe(false);
    expect(() => module.cancelPick()).not.toThrow();
    await module.forgetPicksExcept(['AA:01']);
    expect(isScanNeverForLocation()).toBeNull();
    expect(isSystemPickerAvailable()).toBe(false);
    expect(await pickDevice({ timeoutMs: 1 })).toEqual({ status: 'failed' });
  });
});

describe('a binary with it', () => {
  it.each([true, false, null])('passes the flag on: %s', async (flag) => {
    native.module!.isScanNeverForLocation = () => flag;
    expect((await load()).isScanNeverForLocation()).toBe(flag);
  });

  it('reads the flag once, and again only while it has no answer', async () => {
    const read = vi
      .fn<() => boolean | null>()
      .mockReturnValueOnce(null)
      .mockImplementationOnce(() => {
        throw new Error('package manager died');
      })
      .mockReturnValue(false);
    native.module!.isScanNeverForLocation = read;
    const { isScanNeverForLocation } = await load();
    expect([1, 2, 3, 4, 5].map(() => isScanNeverForLocation())).toEqual([null, null, false, false, false]);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('reads a native failure as unknown', async () => {
    native.module!.isScanNeverForLocation = native.module!.isAvailable = () => {
      throw new Error('package manager died');
    };
    const { isScanNeverForLocation, isSystemPickerAvailable } = await load();
    expect(isScanNeverForLocation()).toBeNull();
    expect(isSystemPickerAvailable()).toBe(false);
  });

  it('sends every option, and drops what Android left empty', async () => {
    const pickDevice = vi.fn(async () => ({ status: 'picked', deviceId: 'AA:01', name: null, rssi: null }));
    native.module!.pickDevice = pickDevice;
    const module = await load();
    expect(await module.pickDevice({ namePattern: 'kilter', timeoutMs: 5 })).toEqual({
      status: 'picked',
      deviceId: 'AA:01',
    });
    expect(pickDevice).toHaveBeenCalledExactlyOnceWith({ namePattern: 'kilter', serviceUuids: [], timeoutMs: 5 });
  });

  it.each([
    { answer: { status: 'cancelled' }, status: 'cancelled' },
    { answer: { status: 'none_found' }, status: 'none_found' },
    { answer: { status: 'picked' }, status: 'failed' },
    { answer: { status: 'something new' }, status: 'failed' },
  ])('reads $answer as $status', async ({ answer, status }) => {
    native.module!.pickDevice = async () => answer;
    expect(await (await load()).pickDevice({ timeoutMs: 1 })).toEqual({ status });
  });

  it('ends a pick whose picker closed', async () => {
    let answer: (result: unknown) => void = () => {};
    native.module!.pickDevice = () => new Promise((resolve) => (answer = resolve));
    native.module!.cancelPick = vi.fn(async () => answer({ status: 'cancelled' }));
    const { pickDevice } = await load();
    const closing = new AbortController();
    const pick = pickDevice({ timeoutMs: 1, signal: closing.signal });
    closing.abort();
    expect(await pick).toEqual({ status: 'cancelled' });
    expect(native.module!.cancelPick).toHaveBeenCalledOnce();
  });

  it('ends only its own pick: not a newer one, not one that is over', async () => {
    native.module!.pickDevice = vi
      .fn()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValue({});
    const { pickDevice } = await load();
    const older = new AbortController();
    const newer = new AbortController();
    void pickDevice({ timeoutMs: 1, signal: older.signal });
    const over = pickDevice({ timeoutMs: 1, signal: newer.signal });
    older.abort();
    await over;
    newer.abort();
    expect(native.module!.cancelPick).not.toHaveBeenCalled();
  });

  it('never opens a pick that was ended first', async () => {
    const { pickDevice } = await load();
    expect(await pickDevice({ timeoutMs: 1, signal: AbortSignal.abort() })).toEqual({ status: 'cancelled' });
    expect(native.module!.pickDevice).not.toHaveBeenCalled();
  });

  it('swallows a clean-up or a cancel that failed', async () => {
    native.module!.forgetPicksExcept = native.module!.cancelPick = async () => {
      throw new Error('no service');
    };
    const { cancelPick, forgetPicksExcept } = await load();
    await expect(forgetPicksExcept(['AA:01'])).resolves.toBeUndefined();
    expect(() => cancelPick()).not.toThrow();
  });

  it('reads a rejection as failed', async () => {
    native.module!.pickDevice = async () => {
      throw new Error('no activity');
    };
    expect(await (await load()).pickDevice({ timeoutMs: 1 })).toEqual({ status: 'failed' });
  });
});
