import { vi } from 'vitest';

type FakeAdapterOverrides = Partial<
  Record<'isAvailable' | 'requestAndConnect' | 'disconnect' | 'write' | 'getConnectionDiagnostics', unknown>
>;

/**
 * A `write` spy typed with the adapter's real signature, so a test can decode the
 * bytes that reached the board. `makeFakeAdapter`'s override map is `unknown`-typed
 * (it takes any shape of stub), which erases that on the returned object.
 */
export function makeWriteSpy() {
  return vi.fn<(data: Uint8Array, signal?: AbortSignal) => Promise<void>>().mockResolvedValue(undefined);
}

export function makeFakeAdapter(overrides: FakeAdapterOverrides = {}) {
  return {
    prepareBoardConnection: vi.fn().mockResolvedValue(undefined),
    isAvailable: vi.fn().mockResolvedValue(true),
    requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'device-1', deviceName: 'Kilter Board#123@3' }),
    disconnect: vi.fn().mockResolvedValue(undefined),
    write: vi.fn().mockResolvedValue(undefined),
    onDisconnect: vi.fn(() => () => {}),
    ...overrides,
  };
}
