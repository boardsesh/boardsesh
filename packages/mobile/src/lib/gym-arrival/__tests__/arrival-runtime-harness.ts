import { vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { RecognizedBoardDevices } from '../../ble/recognized-board-devices-store';

// Everything around ArrivalRuntime, by hand. The scan itself is the real one
// (use-board-scan.ts) over a fake radio, and so are the slot, the cooldown and
// the store: what matters here is how they work together.

type GymAnswer = {
  gym?: { name: string; latitude: number | null; longitude: number | null };
  boards?: UserBoard[];
  /** The list is the climber's own boards there, until the server answers. */
  isPlaceholder?: boolean;
};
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
  /** The gyms the server knows, for the one named by its Wi-Fi. */
  gyms: {} as Record<string, GymAnswer>,
  /** Every set of serials asked about, with the options it was asked with. */
  lookups: [] as { serials: string[]; options: unknown }[],
};

type Position = { coords: { latitude: number; longitude: number; accuracy: number | null }; timestamp: number };

/** expo-location. Not asked yet, unless a test says otherwise. */
export const location = {
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: vi.fn<() => Promise<{ status: string; canAskAgain?: boolean }>>(),
  requestForegroundPermissionsAsync: vi.fn(),
  getCurrentPositionAsync: vi.fn<(options: unknown) => Promise<Position>>(),
  getLastKnownPositionAsync: vi.fn(),
};

/** The server, for the gyms around a position: the two requests it may get. */
export const server = {
  searchBoards: vi.fn<(input: unknown) => Promise<{ boards: UserBoard[]; hasMore: boolean }>>(),
  gymBoards: vi.fn<(gymUuid: string) => Promise<UserBoard[]>>(),
};

/** What an iPhone says of its Wi-Fi. `name` null: none, or none it may name. */
export const wifiNetwork = { name: null as string | null, read: vi.fn<(ssids: readonly string[]) => void>() };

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
    gyms: {},
    ...overrides,
  });
  appState.currentState = 'active';
  wifiNetwork.name = null;
  wifiNetwork.read.mockReset();
  radio.state.mockReset().mockResolvedValue('PoweredOn');
  radio.startDeviceScan.mockReset();
  radio.stopDeviceScan.mockReset();
  track.mockReset();
  location.getForegroundPermissionsAsync.mockReset().mockResolvedValue({ status: 'undetermined', canAskAgain: true });
  location.requestForegroundPermissionsAsync.mockReset();
  location.getCurrentPositionAsync.mockReset();
  location.getLastKnownPositionAsync.mockReset();
  server.searchBoards.mockReset().mockResolvedValue({ boards: [], hasMore: false });
  server.gymBoards.mockReset().mockResolvedValue([]);
}
