import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { TABLE_INVALIDATE_KEYS } from '@boardsesh/offline-sync';

// query-provider imports AppState/Platform from react-native; mock it for the wiring test.
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'ios' },
}));
vi.mock('../../error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../../aurora-credentials', () => ({ getAuroraCredentials: vi.fn() }));

import { createQueryClient } from '../../../providers/query-provider';
import { getSetting, resetAllSettings, setSetting } from '../../../settings/hooks';
import {
  completedMoonBoardImportRequestId,
  invalidateMoonBoardImportedData,
  MOONBOARD_IMPORT_EXTRA_KEYS,
  MOONBOARD_IMPORT_REFRESHED_LIMIT,
  watchMoonBoardImportCompletion,
  withMoonBoardImportRefreshed,
} from '../moonboard-import-completion';
import { MOONBOARD_IMPORT_STATUS_QUERY_KEY } from '../moonboard-import-query-keys';
import type { MoonBoardImportState, MoonBoardImportStatus } from '../moonboard-import-api';

function statusOf(state: MoonBoardImportState, requestId = 'request-1'): MoonBoardImportStatus {
  return {
    // The server deletes the login once the copy finishes.
    linked: state !== 'complete',
    importOpen: true,
    import: {
      requestId,
      status: state,
      requestedAt: '2026-12-01T10:00:00.000Z',
      completedAt: state === 'complete' ? '2026-12-01T11:00:00.000Z' : null,
      reason: null,
    },
  };
}

const clients: QueryClient[] = [];

beforeEach(() => {
  resetAllSettings();
});

afterEach(() => {
  clients.splice(0).forEach((client) => client.clear());
});

/** A fresh QueryClient with the watcher on: one app launch. */
function launch() {
  const queryClient = new QueryClient();
  clients.push(queryClient);
  const unsubscribe = watchMoonBoardImportCompletion(queryClient);
  const spy = vi.spyOn(queryClient, 'invalidateQueries');
  const refreshes = () => spy.mock.calls.filter(([filters]) => filters?.queryKey?.[0] === 'userTicks').length;
  const roots = () => spy.mock.calls.map(([filters]) => filters?.queryKey?.[0]);
  return { queryClient, unsubscribe, spy, refreshes, roots };
}

const write = (queryClient: QueryClient, status: MoonBoardImportStatus) =>
  queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, status);

describe('watchMoonBoardImportCompletion', () => {
  it('refreshes once when a copy it watched finishes, with no screen open', () => {
    const { queryClient, refreshes } = launch();
    write(queryClient, statusOf('pending'));
    write(queryClient, statusOf('running'));
    expect(refreshes()).toBe(0);
    write(queryClient, statusOf('complete'));
    expect(refreshes()).toBe(1);
    write(queryClient, statusOf('complete'));
    expect(refreshes()).toBe(1);
  });

  it('refreshes the logbook, totals, playlists and Climb later, never the status itself', () => {
    const { queryClient, roots } = launch();
    write(queryClient, statusOf('complete'));
    expect(roots()).toEqual(
      expect.arrayContaining([
        'logbook',
        'userTicks',
        'userProfileStats',
        'userTickCountsByBoard',
        'userPlaylists',
        'playlistClimbs',
        'playlist',
        'favoriteStatus',
        'myClimbLater',
        'smartPlaylist',
        'mySmartPlaylistCounts',
      ]),
    );
    expect(roots()).not.toContain(MOONBOARD_IMPORT_STATUS_QUERY_KEY[0]);
  });

  it('refreshes once for a copy first seen already finished, and not again on the next launch', () => {
    const first = launch();
    write(first.queryClient, statusOf('complete'));
    expect(first.refreshes()).toBe(1);
    expect(getSetting('moonboardImportRefreshedRequestIds')).toEqual(['request-1']);

    // The screen reopened, or the app relaunched with the same finished copy.
    const next = launch();
    write(next.queryClient, statusOf('complete'));
    expect(next.refreshes()).toBe(0);
  });

  it('refreshes for another request: a relinked copy, or another climber on this phone', () => {
    const { queryClient, refreshes } = launch();
    write(queryClient, statusOf('complete', 'request-1'));
    queryClient.clear();
    write(queryClient, statusOf('complete', 'request-2'));
    expect(refreshes()).toBe(2);
    expect(getSetting('moonboardImportRefreshedRequestIds')).toEqual(['request-1', 'request-2']);
  });

  it('does nothing for an import that is not finished, or for no import', () => {
    const { queryClient, spy } = launch();
    for (const state of ['pending', 'running', 'retryable', 'needs-attention', 'cancelled'] as const) {
      write(queryClient, statusOf(state));
    }
    write(queryClient, { linked: false, importOpen: true, import: null });
    expect(spy).not.toHaveBeenCalled();
    expect(getSetting('moonboardImportRefreshedRequestIds')).toEqual([]);
  });

  it('ignores other keys that start with the same name', () => {
    const { queryClient, spy } = launch();
    queryClient.setQueryData([MOONBOARD_IMPORT_STATUS_QUERY_KEY[0], 'other'], statusOf('complete'));
    expect(spy).not.toHaveBeenCalled();
  });

  it('refreshes once across a real observer polling to the finish', async () => {
    const { queryClient, refreshes } = launch();
    const reads: Array<MoonBoardImportStatus | Error> = [
      statusOf('running'),
      new Error('offline'),
      statusOf('complete'),
      statusOf('complete'),
    ];
    const observer = new QueryObserver(queryClient, {
      queryKey: MOONBOARD_IMPORT_STATUS_QUERY_KEY,
      queryFn: async () => {
        const next = reads.shift() as MoonBoardImportStatus | Error;
        if (next instanceof Error) {
          throw next;
        }
        return next;
      },
      retry: false,
    });
    const counts: number[] = [];
    for (let read = 0; read < 4; read += 1) {
      await observer.refetch().catch(() => undefined);
      counts.push(refreshes());
    }
    expect(counts).toEqual([0, 0, 1, 1]);
  });

  // Pins TanStack behaviour the account boundary relies on: sign-out's
  // `queryClient.clear()` destroys the query, which cancels its fetch silently,
  // so the previous account's answer never lands in the cache or reaches the watcher.
  it('never sees a status read that was in flight when the cache was cleared', async () => {
    const { queryClient, spy } = launch();
    let answer: (status: MoonBoardImportStatus) => void = () => undefined;
    const observer = new QueryObserver(queryClient, {
      queryKey: MOONBOARD_IMPORT_STATUS_QUERY_KEY,
      queryFn: () =>
        new Promise<MoonBoardImportStatus>((resolve) => {
          answer = resolve;
        }),
      retry: false,
    });
    const unsubscribeObserver = observer.subscribe(() => undefined);
    expect(queryClient.getQueryCache().find({ queryKey: MOONBOARD_IMPORT_STATUS_QUERY_KEY })?.state.fetchStatus).toBe(
      'fetching',
    );

    queryClient.clear();
    answer(statusOf('complete'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(queryClient.getQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY)).toBeUndefined();
    expect(spy).not.toHaveBeenCalled();
    expect(getSetting('moonboardImportRefreshedRequestIds')).toEqual([]);
    unsubscribeObserver();
  });

  it('stops watching after unsubscribe', () => {
    const { queryClient, unsubscribe, spy } = launch();
    unsubscribe();
    write(queryClient, statusOf('complete'));
    expect(spy).not.toHaveBeenCalled();
  });

  it('reads a damaged record as empty', () => {
    setSetting('moonboardImportRefreshedRequestIds', 'not-a-list' as unknown as string[]);
    const { queryClient, refreshes } = launch();
    write(queryClient, statusOf('complete'));
    expect(refreshes()).toBe(1);
    expect(getSetting('moonboardImportRefreshedRequestIds')).toEqual(['request-1']);
  });

  it('is wired into createQueryClient', () => {
    const queryClient = createQueryClient();
    clients.push(queryClient);
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    write(queryClient, statusOf('running'));
    write(queryClient, statusOf('complete'));
    expect(spy.mock.calls.map(([filters]) => filters?.queryKey?.[0])).toContain('myClimbLater');
  });
});

describe('completedMoonBoardImportRequestId', () => {
  it('names the request of a finished import only', () => {
    expect(completedMoonBoardImportRequestId(statusOf('complete', 'request-9'))).toBe('request-9');
    expect(completedMoonBoardImportRequestId(statusOf('running'))).toBeNull();
    expect(completedMoonBoardImportRequestId({ linked: false, importOpen: true, import: null })).toBeNull();
    expect(completedMoonBoardImportRequestId(undefined)).toBeNull();
  });
});

describe('withMoonBoardImportRefreshed', () => {
  it('adds the request last, once, and keeps the newest', () => {
    expect(withMoonBoardImportRefreshed(['a', 'b'], 'a')).toEqual(['b', 'a']);
    const full = Array.from({ length: MOONBOARD_IMPORT_REFRESHED_LIMIT }, (_, index) => `request-${index}`);
    const next = withMoonBoardImportRefreshed(full, 'request-new');
    expect(next).toHaveLength(MOONBOARD_IMPORT_REFRESHED_LIMIT);
    expect(next[0]).toBe('request-1');
    expect(next.at(-1)).toBe('request-new');
  });
});

describe('MOONBOARD_IMPORT_EXTRA_KEYS', () => {
  it('are keys the offline sync refreshes, so each has a reader', () => {
    const syncKeys = new Set(
      Object.values(TABLE_INVALIDATE_KEYS)
        .flat()
        .map((key) => JSON.stringify(key)),
    );
    expect(MOONBOARD_IMPORT_EXTRA_KEYS.filter((key) => !syncKeys.has(JSON.stringify(key)))).toEqual([]);
  });

  it('reads the Climb later list and what is on it again', () => {
    const queryClient = new QueryClient();
    clients.push(queryClient);
    const keys = [
      ['smartPlaylist', 'CLIMB_LATER'],
      ['myClimbLater', 'climber-1'],
    ];
    keys.forEach((key) => queryClient.setQueryData(key, []));
    invalidateMoonBoardImportedData(queryClient);
    expect(keys.map((key) => queryClient.getQueryState(key)?.isInvalidated)).toEqual([true, true]);
  });

  it('invalidateMoonBoardImportedData refreshes each extra key once', () => {
    const queryClient = new QueryClient();
    clients.push(queryClient);
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    invalidateMoonBoardImportedData(queryClient);
    const keys = spy.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
