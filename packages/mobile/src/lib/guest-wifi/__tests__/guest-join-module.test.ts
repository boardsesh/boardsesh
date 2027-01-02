import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// modules/wifi-join/src/guest.ts over a native module by hand, one for each app
// build it can land on. The module is resolved at import, so every test loads it.

type NativeStub = Partial<{
  join: unknown;
  canJoinGuest: () => boolean;
  joinGuest: (...args: unknown[]) => Promise<unknown>;
  currentNetworkAmong: (ssids: string[]) => Promise<{ ssid: string; accessPoint?: string } | null>;
}>;

const native = vi.hoisted(() => ({ module: null as unknown }));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => native.module }));

async function load(module: NativeStub | null) {
  vi.resetModules();
  native.module = module;
  // The real module file: the runner's alias only catches the path without its ending.
  return vi.importActual<typeof import('../../../../modules/wifi-join/src/guest')>(
    '../../../../modules/wifi-join/src/guest.ts',
  );
}

const NETWORK = { ssid: 'Gym Guest', passphrase: 'climbhard' };
const joining = (answer: unknown) => ({ canJoinGuest: () => true, joinGuest: vi.fn(async () => answer) });
const logged = ['log', 'info', 'warn', 'error', 'debug'] as const;

beforeEach(() => logged.forEach((method) => vi.spyOn(console, method).mockImplementation(() => {})));
afterEach(() => {
  logged.forEach((method) => expect(console[method]).not.toHaveBeenCalled());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('joinGuest', () => {
  it.each([
    [
      { outcome: 'joined', confirmed: true },
      { outcome: 'joined', confirmed: true },
    ],
    [
      { outcome: 'joined', confirmed: false },
      { outcome: 'joined', confirmed: false },
    ],
    [
      { outcome: 'already-joined', confirmed: true },
      { outcome: 'already-joined', confirmed: true },
    ],
    [{ outcome: 'already-joined' }, { outcome: 'already-joined', confirmed: false }],
    [{ outcome: 'declined', confirmed: false }, { outcome: 'declined' }],
    [{ outcome: 'unsupported', confirmed: false }, { outcome: 'unsupported' }],
    [
      { outcome: 'invalid', confirmed: false },
      { outcome: 'failed', reason: 'invalid' },
    ],
    [
      { outcome: 'not-confirmed', confirmed: false },
      { outcome: 'failed', reason: 'not-confirmed' },
    ],
    [
      { outcome: 'failed', confirmed: false },
      { outcome: 'failed', reason: 'unknown' },
    ],
    [{ outcome: 'from a later build' }, { outcome: 'failed', reason: 'unknown' }],
    [undefined, { outcome: 'failed', reason: 'unknown' }],
  ])('reads %j as %j', async (answer, result) => {
    const module = joining(answer);
    const { joinGuest } = await load(module);
    await expect(joinGuest(NETWORK)).resolves.toEqual({ result, accessPoint: null });
    expect(module.joinGuest).toHaveBeenCalledExactlyOnceWith('Gym Guest', 'climbhard', 15_000);
  });

  it('asks for an open network without a password', async () => {
    const module = joining({ outcome: 'joined', confirmed: true });
    const { joinGuest } = await load(module);
    await joinGuest({ ssid: 'Gym Guest' });
    await joinGuest({ ssid: 'Gym Guest', passphrase: '' });
    expect(module.joinGuest.mock.calls).toEqual([
      ['Gym Guest', null, 15_000],
      ['Gym Guest', null, 15_000],
    ]);
  });

  it.each([
    ['no name', { ssid: '' }],
    ['a name over 32 bytes', { ssid: 'é'.repeat(17) }],
    ['a password under 8', { ssid: 'Gym', passphrase: '1234567' }],
    ['a password over 63', { ssid: 'Gym', passphrase: 'a'.repeat(64) }],
  ])('asks nothing for %s', async (_name, network) => {
    const module = joining({ outcome: 'joined', confirmed: true });
    const { joinGuest } = await load(module);
    await expect(joinGuest(network)).resolves.toMatchObject({ result: { outcome: 'failed', reason: 'invalid' } });
    expect(module.joinGuest).not.toHaveBeenCalled();
  });

  it('never rejects, and drops what the platform said', async () => {
    const { joinGuest } = await load({
      canJoinGuest: () => true,
      joinGuest: async () => {
        throw new Error('Gym Guest climbhard');
      },
    });
    await expect(joinGuest(NETWORK)).resolves.toEqual({
      result: { outcome: 'failed', reason: 'unknown' },
      accessPoint: null,
    });
  });
});

describe('the access point', () => {
  it.each([
    ['0:1A:2:3:4:f', '00:1a:02:03:04:0f'],
    ['00:1a:02:03:04:0f', '00:1a:02:03:04:0f'],
    // Not told, in a few spellings.
    ['02:00:00:00:00:00', null],
    ['0:0:0:0:0:0', null],
    ['Gym Guest', null],
    ['', null],
    [null, null],
    [undefined, null],
  ])('reads %s as %s', async (said, accessPoint) => {
    const { joinGuest } = await load(joining({ outcome: 'joined', confirmed: true, accessPoint: said }));
    await expect(joinGuest(NETWORK)).resolves.toEqual({ result: { outcome: 'joined', confirmed: true }, accessPoint });
  });
});

describe('a phone or an app build that can’t', () => {
  it.each([
    ['no module at all', null],
    ['a build from before guest joins', { join: vi.fn() }],
    ['Android 10 and older', { canJoinGuest: () => false, joinGuest: vi.fn() }],
    [
      'a module that throws',
      {
        canJoinGuest: () => {
          throw new Error('bridge');
        },
        joinGuest: vi.fn(),
      },
    ],
  ])('%s: unsupported, and no network is read', async (_name, module) => {
    const { canJoinGuest, canReadCurrentNetwork, currentNetworkAmong, joinGuest } = await load(module);
    expect(canJoinGuest()).toBe(false);
    await expect(joinGuest(NETWORK)).resolves.toEqual({ result: { outcome: 'unsupported' }, accessPoint: null });
    expect(canReadCurrentNetwork()).toBe(false);
    await expect(currentNetworkAmong(['Gym Guest'])).resolves.toBeNull();
  });
});

describe('currentNetworkAmong', () => {
  it('asks only about the names it was given, and nothing without any', async () => {
    const currentNetworkAmongNative = vi.fn(async () => ({ ssid: 'Gym Guest', accessPoint: '0:1A:2:3:4:f' }));
    const { currentNetworkAmong } = await load({ currentNetworkAmong: currentNetworkAmongNative });
    await expect(currentNetworkAmong([])).resolves.toBeNull();
    expect(currentNetworkAmongNative).not.toHaveBeenCalled();
    await expect(currentNetworkAmong(['Gym Guest', 'Other'])).resolves.toEqual({
      ssid: 'Gym Guest',
      accessPoint: '00:1a:02:03:04:0f',
    });
    expect(currentNetworkAmongNative).toHaveBeenCalledExactlyOnceWith(['Gym Guest', 'Other']);
    await expect(currentNetworkAmong(['Other'])).resolves.toBeNull();
  });

  it('gives up on a phone that never answers, and on one that fails', async () => {
    vi.useFakeTimers();
    const { currentNetworkAmong } = await load({ currentNetworkAmong: () => new Promise(() => {}) });
    const answer = currentNetworkAmong(['Gym Guest']);
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(answer).resolves.toBeNull();
    const failing = await load({ currentNetworkAmong: () => Promise.reject(new Error('Gym Guest')) });
    await expect(failing.currentNetworkAmong(['Gym Guest'])).resolves.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
