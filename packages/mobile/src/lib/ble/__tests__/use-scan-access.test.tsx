// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { AndroidScanBlock } from '../android-scan-access';
import type { SystemListResult } from '../android-system-list';

// What a picker offers a climber whose Android won't let it scan: location when
// they tap for it, and Android's own list for everyone who says no.

const appState = vi.hoisted(() => ({ handlers: [] as Array<(state: string) => void> }));
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_event: string, handler: (state: string) => void) => {
      appState.handlers.push(handler);
      return {
        remove: () => {
          appState.handlers = appState.handlers.filter((registered) => registered !== handler);
        },
      };
    },
  },
}));

const phone = vi.hoisted(() => ({
  block: 'location_permission' as AndroidScanBlock | null,
  hasSystemList: true,
  requestLocation: vi.fn(async () => true),
  turnOnLocation: vi.fn(async () => true),
  pick: vi.fn(),
}));
vi.mock('../android-scan-access', () => ({
  readAndroidScanBlock: async () => phone.block,
  requestPreciseAndroidLocation: phone.requestLocation,
}));
vi.mock('../android-location-services', () => ({ promptEnableAndroidLocationServices: phone.turnOnLocation }));
vi.mock('../android-system-list', () => ({
  canPickFromSystemList: () => phone.hasSystemList,
  pickFromSystemList: phone.pick,
}));

import { useScanAccess, type ScanAccessInput } from '../use-scan-access';

const PICKED = { deviceId: 'AA:01', name: 'Kilter', rssi: -40 };

function open(input: Partial<ScanAccessInput> = {}) {
  const asked: ScanAccessInput = {
    target: 'board',
    block: 'location_permission',
    onPicked: vi.fn(),
    onAccess: vi.fn(),
    ...input,
  };
  const view = renderHook(({ current }: { current: ScanAccessInput | null }) => useScanAccess(current), {
    initialProps: { current: asked as ScanAccessInput | null },
  });
  return { ...view, asked };
}

beforeEach(() => {
  appState.handlers = [];
  phone.block = 'location_permission';
  phone.hasSystemList = true;
  phone.requestLocation.mockReset().mockResolvedValue(true);
  phone.turnOnLocation.mockReset().mockResolvedValue(true);
  phone.pick.mockReset().mockResolvedValue({ status: 'cancelled' } satisfies SystemListResult);
});

describe('nothing happens without a tap', () => {
  it('asks nothing and opens nothing when the panel appears', () => {
    const { result } = open();
    expect(result.current).toMatchObject({ block: 'location_permission', busy: null, hasSystemList: true });
    expect(phone.requestLocation).not.toHaveBeenCalled();
    expect(phone.pick).not.toHaveBeenCalled();
  });

  it('is null for a picker that scans as usual', () => {
    const { result, rerender } = open();
    rerender({ current: null });
    expect(result.current).toBeNull();
    expect(appState.handlers).toHaveLength(0);
  });
});

describe('Allow location', () => {
  it('scans once precise location is allowed', async () => {
    const { result, asked } = open();
    phone.block = null;
    act(() => result.current?.allowLocation());
    await waitFor(() => expect(asked.onAccess).toHaveBeenCalledOnce());
    expect(phone.pick).not.toHaveBeenCalled();
  });

  it("opens Android's list straight after a no, or after Approximate", async () => {
    phone.requestLocation.mockResolvedValue(false);
    phone.pick.mockResolvedValue({ status: 'picked', device: PICKED } satisfies SystemListResult);
    const { result, asked } = open();
    act(() => result.current?.allowLocation());
    await waitFor(() => expect(asked.onPicked).toHaveBeenCalledExactlyOnceWith(PICKED));
    expect(asked.onAccess).not.toHaveBeenCalled();
  });

  it('keeps the panel after a no on a phone without that list', async () => {
    phone.hasSystemList = false;
    phone.requestLocation.mockResolvedValue(false);
    const { result, asked } = open();
    act(() => result.current?.allowLocation());
    await waitFor(() => expect(result.current?.busy).toBeNull());
    expect(phone.pick).not.toHaveBeenCalled();
    expect(asked.onAccess).not.toHaveBeenCalled();
  });

  it('says it was refused, which is when Settings is worth offering', async () => {
    phone.requestLocation.mockResolvedValue(false);
    const { result } = open();
    expect(result.current?.locationRefused).toBe(false);
    act(() => result.current?.allowLocation());
    await waitFor(() => expect(result.current?.busy).toBeNull());
    expect(result.current?.locationRefused).toBe(true);
  });

  it('goes on to the Location switch when that is what is left', async () => {
    const { result } = open();
    phone.block = 'location_off';
    act(() => result.current?.allowLocation());
    await waitFor(() => expect(result.current?.block).toBe('location_off'));
  });
});

describe("Android's own list", () => {
  it('opens once however often it is tapped', async () => {
    const { result } = open();
    act(() => {
      result.current?.openSystemList();
      result.current?.openSystemList();
      result.current?.allowLocation();
    });
    expect(result.current?.busy).toBe('system_list');
    await waitFor(() => expect(result.current?.busy).toBeNull());
    expect(phone.pick).toHaveBeenCalledExactlyOnceWith('board', expect.any(AbortSignal));
    expect(phone.requestLocation).not.toHaveBeenCalled();
  });

  it.each(['none_found', 'failed'] as const)('says so when it ends as %s', async (status) => {
    phone.pick.mockResolvedValue({ status });
    const { result } = open();
    act(() => result.current?.openSystemList());
    await waitFor(() => expect(result.current?.listOutcome).toBe(status));
  });

  it('says nothing when the climber closed it', async () => {
    const { result } = open();
    act(() => result.current?.openSystemList());
    await waitFor(() => expect(result.current?.busy).toBeNull());
    expect(result.current?.listOutcome).toBeNull();
  });

  it('opens by itself after a known board did not answer: that tap already happened', async () => {
    phone.pick.mockResolvedValue({ status: 'picked', device: PICKED } satisfies SystemListResult);
    const { asked } = open({ opensSystemList: true });
    await waitFor(() => expect(asked.onPicked).toHaveBeenCalledExactlyOnceWith(PICKED));
    expect(phone.pick).toHaveBeenCalledOnce();
  });

  it('stays closed with Location off, when it would hear nothing', () => {
    open({ opensSystemList: true, block: 'location_off' });
    expect(phone.pick).not.toHaveBeenCalled();
  });

  it('says so when the picker has no use for the pick', async () => {
    phone.pick.mockResolvedValue({ status: 'picked', device: PICKED } satisfies SystemListResult);
    const { result } = open({ onPicked: () => false });
    act(() => result.current?.openSystemList());
    await waitFor(() => expect(result.current?.listOutcome).toBe('unknown_device'));
  });

  it.each(['unmounted', 'done with it'])('is called off when the picker is %s', (how) => {
    phone.pick.mockReturnValue(new Promise(() => {}));
    const { result, rerender, unmount } = open();
    act(() => result.current?.openSystemList());
    const signal = phone.pick.mock.calls[0]?.[1] as AbortSignal;
    expect(signal.aborted).toBe(false);
    if (how === 'unmounted') {
      unmount();
    } else {
      rerender({ current: null });
    }
    expect(signal.aborted).toBe(true);
  });

  it('drops a pick that lands after the picker closed', async () => {
    let answer: (result: SystemListResult) => void = () => {};
    phone.pick.mockReturnValue(new Promise<SystemListResult>((resolve) => (answer = resolve)));
    const { result, asked, unmount } = open();
    act(() => result.current?.openSystemList());
    unmount();
    await act(async () => answer({ status: 'picked', device: PICKED }));
    expect(asked.onPicked).not.toHaveBeenCalled();
  });
});

describe('Location off', () => {
  it('scans once it is switched on', async () => {
    phone.block = 'location_off';
    const { result, asked } = open({ block: 'location_off' });
    phone.block = null;
    act(() => result.current?.turnOnLocation());
    await waitFor(() => expect(asked.onAccess).toHaveBeenCalledOnce());
  });

  it('then offers the permission or the list when that is still missing', async () => {
    const { result } = open({ block: 'location_off' });
    act(() => result.current?.turnOnLocation());
    await waitFor(() => expect(result.current?.block).toBe('location_permission'));
  });
});

it('reads everything again when the climber comes back from Settings', async () => {
  const { asked } = open();
  phone.block = null;
  act(() => appState.handlers.forEach((handler) => handler('active')));
  await waitFor(() => expect(asked.onAccess).toHaveBeenCalledOnce());
});
