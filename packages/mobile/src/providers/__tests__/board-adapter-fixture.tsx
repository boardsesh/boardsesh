// Delivery metadata is covered by offline-write-context.test.ts; keep these unit tests native-free.
vi.mock('../../offline/offline-write-context', () => ({
  readOfflineWriteRelease: () => ({
    platform: 'ios',
    appVersion: null,
    runtimeVersion: null,
    updateId: null,
    isEmbedded: null,
    branch: null,
  }),
  enqueueMeasuredMutation: async (...args: Parameters<typeof import('@boardsesh/offline-sync').enqueue>) =>
    (await import('@boardsesh/offline-sync')).enqueue(...args),
}));

import { vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { BoardAdapter } from '@boardsesh/board-react';

const wsMocks = vi.hoisted(() => ({
  getClient: vi.fn(),
  on: vi.fn(() => vi.fn()),
  subscribe: vi.fn((_request: unknown, _handlers: { complete: () => void }) => vi.fn()),
}));
wsMocks.getClient.mockReturnValue({ on: wsMocks.on, subscribe: wsMocks.subscribe });

// Controllable connectivity store (#4862). `effectiveOffline` is read
// synchronously by the stats-subscription gate; `emit` changes the snapshot AND
// notifies subscribers, like a real snapshot change.
const connectivity = vi.hoisted(() => {
  let effectiveOffline = false;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => ({
      effectiveOffline,
      reason: effectiveOffline ? 'backend_unreachable' : null,
      backend: effectiveOffline ? 'unreachable' : 'reachable',
      device: 'online',
    }),
    /** Change the snapshot without notifying — models an outage starting while
     *  a retry timer is already armed. */
    setOffline: (next: boolean) => {
      effectiveOffline = next;
    },
    emit: (next: boolean) => {
      effectiveOffline = next;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    listenerCount: () => listeners.size,
    reset: () => {
      effectiveOffline = false;
      listeners.clear();
    },
  };
});

// BoardAdapterWrapper is the mobile flag boundary for the tick dual-write:
// `saveTickOffline` must only exist on the adapter when the offline engine is
// on — the shared useSaveTick optional-chains it, so `undefined` IS the
// pre-offline direct network save.

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// Capture the adapter at the provider boundary instead of consuming the real
// context: the workspace's @boardsesh/board-react resolves its own React copy
// under vitest, so its useContext can't read a context created by this test's
// renderer. The wrapper's contract is the `value` it provides — asserting on
// the captured value covers exactly that.
let capturedAdapter: BoardAdapter | undefined;
vi.mock('@boardsesh/board-react', () => ({
  BoardAdapterProvider: ({ value, children }: { value: BoardAdapter; children: ReactNode }) => {
    capturedAdapter = value;
    return children;
  },
}));

vi.mock('expo-crypto', () => ({
  randomUUID: () => 'uuid-fixed',
}));

const executeMock = vi.hoisted(() => vi.fn());
vi.mock('@boardsesh/graphql-client', () => ({ execute: executeMock }));

vi.mock('../auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));

vi.mock('../queue-provider', () => ({
  useQueueSessionId: () => ({ sessionId: 'session-1' }),
}));

vi.mock('../toast-provider', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));

let offlineEnabled = false;
vi.mock('../feature-flags-provider', () => ({
  useOfflineDownloadsEnabled: () => offlineEnabled,
}));

vi.mock('../../db', () => ({
  getDatabaseHandle: () => ({ tag: 'db' }),
}));

// The sync cycle must run on the offline-sync client (the one with a hard
// request deadline), never on the interactive client behind `executeHttp`: a
// fetch that never resolves would hold runSync's single-flight latch forever.
const httpRequestMock = vi.hoisted(() => vi.fn());
const offlineSyncRequestMock = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('../../lib/graphql/client', () => ({
  getHttpClient: () => ({ request: httpRequestMock }),
  getOfflineSyncHttpClient: () => ({ request: offlineSyncRequestMock }),
}));

const credential = vi.hoisted(() => ({ generation: 7 }));
vi.mock('../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => credential.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === credential.generation,
}));

vi.mock('../../lib/graphql/ws-client', () => ({
  getWsClient: wsMocks.getClient,
}));

vi.mock('../../lib/connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: connectivity.getSnapshot,
  subscribeConnectivity: connectivity.subscribe,
}));

const reportHandledErrorMock = vi.hoisted(() => vi.fn());
vi.mock('../../lib/error-reporting', () => ({
  reportHandledError: reportHandledErrorMock,
}));

const trackMock = vi.hoisted(() => vi.fn());
vi.mock('../../lib/analytics', () => ({ track: trackMock }));

const isOnlineMock = vi.hoisted(() => vi.fn(() => true));
const drainMutationQueueMock = vi.hoisted(() => vi.fn(async () => {}));
const triggerSyncMock = vi.hoisted(() => vi.fn());
vi.mock('../../offline/offline-sync-adapter', () => ({
  drainMutationQueue: drainMutationQueueMock,
  subscribeMutationDelivery: vi.fn(() => () => {}),
  isOnline: isOnlineMock,
  triggerSync: triggerSyncMock,
}));

// The sync cycle's collaborators. `snapshotSource` is the one that must reach
// triggerSync: without it the pull paged-crawls an enabled-but-undownloaded
// scope and permanently disqualifies the snapshot path for it.
const snapshotSourceMock = vi.hoisted(() => ({ tag: 'snapshot-source' }));
vi.mock('../../offline/use-snapshot-source', () => ({
  useSnapshotSource: () => snapshotSourceMock,
}));

vi.mock('../../settings', () => ({ getSetting: vi.fn(() => ['kilter']) }));

const syncCollaboratorMocks = vi.hoisted(() => ({
  setSyncProgress: vi.fn(),
  notifyBootstrapMetadataChanged: vi.fn(),
  notifyScopeDownloadComplete: vi.fn(),
}));
vi.mock('../../sync', () => syncCollaboratorMocks);

type TickWrites = typeof import('../../hooks/use-offline-mutations');
const writeTickLocalMock = vi.hoisted(() => vi.fn<TickWrites['writeTickLocal']>());
const enqueueTickOutboxOnlyMock = vi.hoisted(() => vi.fn<TickWrites['enqueueTickOutboxOnly']>());
vi.mock('../../hooks/use-offline-mutations', () => ({
  writeTickLocal: writeTickLocalMock,
  enqueueTickOutboxOnly: enqueueTickOutboxOnlyMock,
}));

import { BoardAdapterWrapper } from '../board-adapter';

beforeEach(() => {
  vi.clearAllMocks();
  // vi.clearAllMocks() only clears the spy; the listener set and the offline
  // flag live outside it.
  connectivity.reset();
  offlineEnabled = false;
  credential.generation = 7;
  executeMock.mockReset();
  httpRequestMock.mockReset();
  capturedAdapter = undefined;
  isOnlineMock.mockReturnValue(true);
  writeTickLocalMock.mockResolvedValue(undefined);
  enqueueTickOutboxOnlyMock.mockResolvedValue(undefined);
});

export function renderBoardAdapter({ downloadsEnabled = false } = {}): BoardAdapter {
  offlineEnabled = downloadsEnabled;
  render(<BoardAdapterWrapper>{null}</BoardAdapterWrapper>);
  if (!capturedAdapter) {
    throw new Error('BoardAdapterWrapper did not provide an adapter');
  }
  return capturedAdapter;
}

export {
  connectivity,
  credential,
  drainMutationQueueMock,
  enqueueTickOutboxOnlyMock,
  executeMock,
  httpRequestMock,
  isOnlineMock,
  offlineSyncRequestMock,
  reportHandledErrorMock,
  snapshotSourceMock,
  syncCollaboratorMocks,
  trackMock,
  triggerSyncMock,
  writeTickLocalMock,
  wsMocks,
};
