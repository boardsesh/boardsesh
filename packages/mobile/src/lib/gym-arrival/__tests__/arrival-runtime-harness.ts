import { vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { RecognizedBoardDevices } from '../../ble/recognized-board-devices-store';
import type { Arrival } from '../arrival-store';

// Everything around ArrivalRuntime, by hand. The scan itself is the real one
// (use-board-scan.ts) over a fake radio, and so are the slot, the cooldown and
// the store: what matters here is how they work together.

type GymAnswer = { name: string; latitude: number | null; longitude: number | null };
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
  /** The route in sight. Home, unless a test goes somewhere. */
  segments: ['(tabs)'] as readonly string[],
  screenReader: false,
  switchesByItself: true,
  /** A board pick or a session join on its way, and how many there have been. */
  hasPendingWrite: false,
  writeGeneration: 0,
};

/** The board write, as `useSetActiveBoard` does it: the guard is asked again before the change shows. */
export const boards = {
  set: vi.fn<(board: UserBoard, isStillAllowed: () => boolean) => Promise<boolean>>(),
  /** What is kept of the climber's angles. Holds the switch open until it answers. */
  angleOf: vi.fn<(board: UserBoard) => Promise<number>>(),
  /** The screen in front opens the picker with the boards it can be. False when it can't. */
  ask: vi.fn<(host: string, arrival: Arrival) => boolean>(),
  /** A board taken for good: followed, and kept offline if they want that of every board. */
  adopt: vi.fn<(board: UserBoard) => Promise<void>>(),
  /** What the Undo bar was last given. */
  undo: async (): Promise<boolean> => false,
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

/** The server, for the gyms around a position and the one named by its Wi-Fi: every request it may get. */
export const server = {
  searchBoards: vi.fn<(input: unknown) => Promise<{ boards: UserBoard[]; hasMore: boolean }>>(),
  gymBoards: vi.fn<(gymUuid: string) => Promise<UserBoard[]>>(),
  gym: vi.fn<(gymUuid: string) => Promise<GymAnswer | null>>(),
};

/** What an iPhone says of its Wi-Fi. `name` null: none, or none it may name. */
export const wifiNetwork = {
  name: null as string | null,
  accessPoint: null as string | null,
  read: vi.fn<(ssids: readonly string[]) => void>(),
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
    segments: ['(tabs)'],
    screenReader: false,
    switchesByItself: true,
    hasPendingWrite: false,
    writeGeneration: 0,
    ...overrides,
  });
  boards.set.mockReset().mockImplementation(async (board, isStillAllowed) => {
    if (!isStillAllowed()) {
      return false;
    }
    world.activeBoard = board;
    return true;
  });
  boards.angleOf.mockReset().mockImplementation(async ({ angle }) => angle);
  boards.ask.mockReset().mockReturnValue(true);
  boards.adopt.mockReset().mockResolvedValue(undefined);
  appState.currentState = 'active';
  wifiNetwork.name = null;
  wifiNetwork.accessPoint = null;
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
  server.gym.mockReset().mockResolvedValue(null);
}
