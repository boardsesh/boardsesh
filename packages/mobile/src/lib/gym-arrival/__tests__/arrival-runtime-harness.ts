import { vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { RecognizedBoardDevices } from '../../ble/recognized-board-devices-store';

// Everything around ArrivalRuntime, by hand. The scan itself is the real one
// (use-board-scan.ts) over a fake radio, and so are the slot, the cooldown and
// the store: what matters here is how they work together.

type Lookup = { boards: UserBoard[] | undefined; failed: boolean };

export const world = {
  flags: {} as Record<string, boolean>,
  flagsResolved: true,
  launchReady: true,
  isAuthenticated: true,
  viewerUserId: 'me' as string | null,
  sessionId: null as string | null,
  sessionAuthorityReady: true,
  connected: false,
  connecting: false,
  /** A wall held with no board link: a spray wall's WLED lights, among others. */
  virtualWallHeld: false,
  quantumStatus: 'idle',
  activeBoard: undefined as UserBoard | null | undefined,
  myBoards: [] as UserBoard[],
  recognizedDevices: [] as RecognizedBoardDevices,
  lookup: { boards: [], failed: false } as Lookup,
  /** Every set of serials asked about, with the options it was asked with. */
  lookups: [] as { serials: string[]; options: unknown }[],
};

export const appState = {
  currentState: 'active',
  handlers: new Set<(state: string) => void>(),
};

export const radio = {
  state: vi.fn(),
  onStateChange: vi.fn(() => ({ remove: vi.fn() })),
  startDeviceScan: vi.fn(),
  stopDeviceScan: vi.fn(),
};

export const track = vi.fn();

export function resetWorld(overrides: Partial<typeof world>): void {
  Object.assign(world, {
    flags: {},
    flagsResolved: true,
    launchReady: true,
    isAuthenticated: true,
    viewerUserId: 'me',
    sessionId: null,
    sessionAuthorityReady: true,
    connected: false,
    connecting: false,
    virtualWallHeld: false,
    quantumStatus: 'idle',
    activeBoard: undefined,
    myBoards: [],
    recognizedDevices: [],
    lookup: { boards: [], failed: false },
    lookups: [],
    ...overrides,
  });
  appState.currentState = 'active';
  radio.state.mockReset().mockResolvedValue('PoweredOn');
  radio.startDeviceScan.mockReset();
  radio.stopDeviceScan.mockReset();
  track.mockReset();
}
