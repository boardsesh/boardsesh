// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { UserBoard } from '@boardsesh/shared-schema';
import { GET_BOARDS_BY_SERIAL_NUMBERS, GET_OBSERVED_BOARD_SERIAL_MATCHES } from '@boardsesh/graphql/operations';

// The pure resolveBleSerialNumbers / serialsFromDiscoveredDevices suite stays in
// the node environment (resolve-serials.test.ts); only the React-Query hook
// needs jsdom, so it lives here to keep the environment switch off the rest.

const harness = vi.hoisted(() => ({
  request: vi.fn(),
}));

vi.mock('../../auth-store', () => ({
  getAuthToken: vi.fn(() => Promise.resolve(null)),
}));

vi.mock('../../graphql/client', () => ({
  getHttpClient: () => ({ request: harness.request }),
}));

vi.mock('../../graphql/use-auth-token', () => ({
  useAuthToken: vi.fn(() => ({ data: null })),
}));

import { useAuthToken } from '../../graphql/use-auth-token';
import { useResolvedBleDeviceBoards } from '../resolve-serials';

function makeBoard(serialNumber: string, overrides: Partial<UserBoard> = {}): UserBoard {
  return {
    uuid: `board-${serialNumber}`,
    slug: `board-${serialNumber}`,
    ownerId: 'owner-1',
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    name: `Board ${serialNumber}`,
    isPublic: false,
    isUnlisted: false,
    hideLocation: false,
    isOwned: true,
    angle: 40,
    isAngleAdjustable: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    totalAscents: 0,
    uniqueClimbers: 0,
    followerCount: 0,
    commentCount: 0,
    isFollowedByMe: false,
    canEdit: false,
    serialNumber,
    ...overrides,
  };
}

function makeDevices(serials: string[]) {
  return serials.map((serial, index) => ({
    deviceId: `device-${index}`,
    name: `Kilter Board#${serial}@3`,
    rssi: -50,
  }));
}

function QueryWrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe('useResolvedBleDeviceBoards', () => {
  beforeEach(() => {
    harness.request.mockReset();
    vi.mocked(useAuthToken).mockReturnValue({ data: undefined } as ReturnType<typeof useAuthToken>);
  });

  it('fires the saved-boards query when signed out (authToken === null) because null !== undefined', async () => {
    // The enabled guard is `authToken !== undefined`, so null (signed-out) lets
    // the query through — only the recorded-configs branch requires a token.
    vi.mocked(useAuthToken).mockReturnValue({ data: null } as ReturnType<typeof useAuthToken>);
    harness.request.mockImplementation((operation: unknown) => {
      if (operation === GET_OBSERVED_BOARD_SERIAL_MATCHES) {
        return Promise.resolve({
          observedBoardSerialMatches: [
            { boardType: 'kilter', observedSerialNumber: 'SN-A', candidates: [makeBoard('SN-A')] },
          ],
        });
      }
      return Promise.reject(new Error('Unexpected operation'));
    });

    const { result } = renderHook(() => useResolvedBleDeviceBoards(makeDevices(['SN-A'])), {
      wrapper: QueryWrapper,
    });

    await waitFor(() => expect(result.current.size).toBeGreaterThan(0));

    expect(result.current.get('SN-A')).toEqual({ kind: 'saved', board: makeBoard('SN-A') });
    // Only the public saved-boards query fires; the auth-gated recorded-configs
    // query is skipped because authToken is null (falsy) inside resolveBleSerialNumbers.
    expect(harness.request).toHaveBeenCalledTimes(1);
    // Scoped to the type the device names advertise (`Kilter Board#SN-A@3`),
    // so a Tension controller sharing this serial can't come back.
    expect(harness.request).toHaveBeenCalledWith(GET_OBSERVED_BOARD_SERIAL_MATCHES, {
      input: [{ boardType: 'kilter', observedSerialNumber: 'SN-A' }],
    });
  });

  it('refetches when a device name arrives late and reveals the board type', async () => {
    // A scan result can land without a name and get one moments later. The
    // advertised type decides which board may claim the serial, so it has to be
    // part of the query key — otherwise the first, type-less result stays cached
    // and the board stays mis-identified for the rest of the scan.
    vi.mocked(useAuthToken).mockReturnValue({ data: null } as ReturnType<typeof useAuthToken>);
    harness.request.mockImplementation((operation: unknown) => {
      if (operation === GET_OBSERVED_BOARD_SERIAL_MATCHES) {
        return Promise.resolve({ observedBoardSerialMatches: [] });
      }
      if (operation === GET_BOARDS_BY_SERIAL_NUMBERS) {
        return Promise.resolve({ boardsBySerialNumbers: [] });
      }
      return Promise.reject(new Error('Unexpected operation'));
    });

    const namelessDevices = [{ deviceId: 'device-0', name: 'Board#SN-A@3', rssi: -50 }];
    const { rerender } = renderHook(({ devices }) => useResolvedBleDeviceBoards(devices), {
      wrapper: QueryWrapper,
      initialProps: { devices: namelessDevices as ReturnType<typeof makeDevices> },
    });

    await waitFor(() =>
      expect(harness.request).toHaveBeenCalledWith(GET_BOARDS_BY_SERIAL_NUMBERS, {
        serialNumbers: ['SN-A'],
      }),
    );

    rerender({ devices: makeDevices(['SN-A']) });

    await waitFor(() =>
      expect(harness.request).toHaveBeenCalledWith(GET_OBSERVED_BOARD_SERIAL_MATCHES, {
        input: [{ boardType: 'kilter', observedSerialNumber: 'SN-A' }],
      }),
    );
  });

  it('does not fire any query while authToken is still loading (authToken === undefined)', async () => {
    // useAuthToken returns { data: undefined } while the token query is pending.
    // The enabled guard `authToken !== undefined` evaluates to false, so the
    // hook should return the empty map without making any requests.
    vi.mocked(useAuthToken).mockReturnValue({ data: undefined } as ReturnType<typeof useAuthToken>);

    const { result } = renderHook(() => useResolvedBleDeviceBoards(makeDevices(['SN-B'])), {
      wrapper: QueryWrapper,
    });

    // Give TanStack Query a tick to evaluate the enabled guard.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(harness.request).not.toHaveBeenCalled();
    expect(result.current.size).toBe(0);
  });

  describe('while the reply for one more box is out (#9475)', () => {
    type Match = { boardType: string; observedSerialNumber: string; candidates: UserBoard[] };
    let replies: Array<(matches: Match[]) => void>;
    const match = (serial: string): Match => ({
      boardType: 'kilter',
      observedSerialNumber: serial,
      candidates: [makeBoard(serial)],
    });

    /** Hears SN-A, answers it, and hands back the hook for what is heard next. */
    async function hearFirstBox() {
      const hook = renderHook(({ devices }) => useResolvedBleDeviceBoards(devices), {
        wrapper: QueryWrapper,
        initialProps: { devices: makeDevices(['SN-A']) },
      });
      await waitFor(() => expect(replies).toHaveLength(1));
      act(() => replies[0]?.([match('SN-A')]));
      await waitFor(() => expect(hook.result.current.has('SN-A')).toBe(true));
      return hook;
    }

    beforeEach(() => {
      replies = [];
      vi.mocked(useAuthToken).mockReturnValue({ data: null } as ReturnType<typeof useAuthToken>);
      harness.request.mockImplementation((operation: unknown) =>
        operation === GET_OBSERVED_BOARD_SERIAL_MATCHES
          ? new Promise((resolve) => {
              replies.push((matches) => resolve({ observedBoardSerialMatches: matches }));
            })
          : Promise.resolve({ boardsBySerialNumbers: [] }),
      );
    });

    it('keeps the boards already named, then takes the new reply', async () => {
      const { result, rerender } = await hearFirstBox();
      rerender({ devices: makeDevices(['SN-A', 'SN-B']) });
      expect([...result.current.keys()]).toEqual(['SN-A']);

      await waitFor(() => expect(replies).toHaveLength(2));
      act(() => replies[1]?.([match('SN-A'), match('SN-B')]));
      await waitFor(() => expect([...result.current.keys()]).toEqual(['SN-A', 'SN-B']));
    });

    it('drops them for a later scan that hears the same box and one more', async () => {
      const now = vi.spyOn(Date, 'now');
      try {
        const { result, rerender } = await hearFirstBox();
        rerender({ devices: [] });
        now.mockReturnValue(new Date().getTime() + 10 * 60_000);
        rerender({ devices: makeDevices(['SN-A', 'SN-B']) });
        expect(result.current.size).toBe(0);
      } finally {
        now.mockRestore();
      }
    });

    it('keeps them however long one scan runs', async () => {
      const now = vi.spyOn(Date, 'now');
      try {
        const { result, rerender } = await hearFirstBox();
        now.mockReturnValue(new Date().getTime() + 10 * 60_000);
        rerender({ devices: makeDevices(['SN-A', 'SN-B']) });
        expect([...result.current.keys()]).toEqual(['SN-A']);
      } finally {
        now.mockRestore();
      }
    });

    it('drops them for another account', async () => {
      const { result, rerender } = await hearFirstBox();
      vi.mocked(useAuthToken).mockReturnValue({ data: 'other-climber' } as ReturnType<typeof useAuthToken>);
      rerender({ devices: makeDevices(['SN-A']) });
      expect(result.current.size).toBe(0);
    });

    it('drops them for a scan that has not heard those boxes', async () => {
      const { result, rerender } = await hearFirstBox();
      rerender({ devices: makeDevices(['SN-B']) });
      expect(result.current.size).toBe(0);
    });

    it('drops them when a box turns out to be another type', async () => {
      const { result, rerender } = await hearFirstBox();
      rerender({ devices: [{ deviceId: 'device-0', name: 'Tension Board#SN-A@3', rssi: -50 }] });
      expect(result.current.size).toBe(0);
    });
  });
});
