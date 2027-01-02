import { beforeEach, describe, expect, it, vi } from 'vitest';

// The JS side of modules/companion-pairing. It ships over the air to binaries
// without the module, where every answer has to be "as before".

const native = vi.hoisted(() => ({
  module: null as null | {
    isScanNeverForLocation: () => boolean | null;
    isAvailable: () => boolean;
    pickDevice: (options: unknown) => Promise<unknown>;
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
  };
});

describe('a binary without the module', () => {
  it('knows nothing about the flag, has no list, and never rejects', async () => {
    native.module = null;
    const { isScanNeverForLocation, isSystemPickerAvailable, pickDevice } = await load();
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

  it('reads a rejection as failed', async () => {
    native.module!.pickDevice = async () => {
      throw new Error('no activity');
    };
    expect(await (await load()).pickDevice({ timeoutMs: 1 })).toEqual({ status: 'failed' });
  });
});
