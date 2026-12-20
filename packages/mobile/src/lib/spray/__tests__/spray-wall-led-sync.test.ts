import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLedStripes,
  DEFAULT_TNUT_CORNERS,
  readTnutLayout,
  type TnutLayout,
} from '@boardsesh/spray-wall-geometry';

// The sync module loads its storage and network layers on first use; under a
// full parallel run that can take longer than the default 5 s.
vi.setConfig({ testTimeout: 20_000 });

const backend = vi.hoisted(() => ({ request: vi.fn() }));
const storage = vi.hoisted(() => ({
  records: new Map<string, unknown>(),
  writes: [] as string[],
  beforeRead: vi.fn(async (_key: string, _options?: { strictParsing?: boolean }) => undefined),
  beforeWrite: vi.fn(async (_key: string) => undefined),
}));

const auth = vi.hoisted(() => ({ token: 'token' as string | null }));
const connectivity = vi.hoisted(() => ({ effectiveOffline: false }));
vi.mock('../../auth-store', () => ({ getAuthToken: async () => auth.token }));
vi.mock('../../connectivity/connectivity-store', () => ({ getConnectivitySnapshot: () => connectivity }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => backend }));
vi.mock('../../preference-store', () => ({
  getPreference: async (key: string, options?: { strictParsing?: boolean }) => {
    await storage.beforeRead(key, options);
    return storage.records.has(key) ? storage.records.get(key) : null;
  },
  setPreference: async (key: string, value: unknown) => {
    await storage.beforeWrite(key);
    storage.writes.push(key);
    storage.records.set(key, value);
  },
  removePreference: async (key: string) => {
    storage.records.delete(key);
  },
  removePreferencesMatching: async (matchesKey: (key: string) => boolean) => {
    for (const key of storage.records.keys()) {
      if (matchesKey(key)) {
        storage.records.delete(key);
      }
    }
  },
}));

import { subscribeSprayLedConfiguration } from '../spray-led-config-events';
import {
  eraseAllSprayWallLedCaches,
  eraseSprayWallLedCache,
  subscribeSprayWallLedServerChange,
  subscribeSprayWallLedUploadOutcome,
  type SprayWallLedUploadOutcome,
} from '../spray-wall-led-cache';
import {
  markSprayWallLedSaveStarted,
  prepareSprayWallLedEdit,
  prepareSprayWallLedRead,
  queueSprayWallLedUpload,
  recheckSprayWallLedAccess,
  resetSprayWallLedSyncForTests,
} from '../spray-wall-led-sync';
import { loadSprayWallTnutLayout, saveSprayWallTnutLayout } from '../spray-wall-tnut-store';

const WALL = 'wall-one';
const SETTINGS_KEY = 'sprayWallLedSettings:wall-one';
const LAYOUT_KEY = 'sprayWallTnutLayout:wall-one';
const UNSENT_SETTINGS = 'sprayWallLedUnsent:settings:wall-one';
const UNSENT_LAYOUT = 'sprayWallLedUnsent:layout:wall-one';
const UNSENT_BRIGHTNESS = 'sprayWallLedUnsent:brightness:wall-one';
const UNSENT_AUTO_OFF = 'sprayWallLedUnsent:autoOff:wall-one';

const local = {
  version: 1,
  enabled: true,
  controller: { type: 'wled', url: 'http://wled.local' },
  brightness: 64,
  autoOffMinutes: 0,
};

function layout(photoKey = 'photo-key'): TnutLayout {
  return {
    version: 1,
    pattern: 'custom',
    rows: 1,
    columns: 1,
    firstRowOffset: false,
    corners: structuredClone(DEFAULT_TNUT_CORNERS),
    holes: [{ x: 0.5, y: 0.5 }],
    photoKey,
  };
}

/** Modern uploads name all supported override lists, including explicit clears. */
const uploaded = (sent: TnutLayout) => ({
  ...sent,
  ledGroups: sent.ledGroups ?? null,
  tnutLeds: sent.tnutLeds ?? [],
  holdAboveLeds: sent.holdAboveLeds ?? [],
  ledStripes: sent.ledStripes ?? null,
});

/** The server's row: jsonb key order differs from what the reader builds. */
const rowFor = (overrides: Record<string, unknown> = {}) => ({
  boardUuid: WALL,
  controllerType: 'wled',
  controllerUrl: 'http://wled.local',
  brightness: 64,
  autoOffMinutes: 0,
  enabled: true,
  layout: null as unknown,
  updatedAt: '2026-11-09T00:00:00.000Z',
  ...overrides,
});
const answering = (viewerCanEdit: boolean, setup: ReturnType<typeof rowFor> | null) => ({
  sprayWallLedSetup: { viewerCanEdit, setup },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

/** Long enough for the on-demand HTTP client import and the upload chain behind it. */
const settle = async () => {
  for (let round = 0; round < 4; round += 1) {
    await vi.dynamicImportSettled();
    for (let turn = 0; turn < 40; turn += 1) {
      await Promise.resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const operations = () =>
  backend.request.mock.calls.map(([document]) => String(document).match(/(query|mutation) (\w+)/)?.[2]);
const saves = () =>
  backend.request.mock.calls
    .filter(([document]) => String(document).includes('mutation'))
    .map(([, variables]) => (variables as { input: Record<string, unknown> }).input);

let configurationEvents: string[];
let serverChanges: string[];
let uploadOutcomes: SprayWallLedUploadOutcome[];
const unsubscribes: Array<() => void> = [];

beforeEach(() => {
  auth.token = 'token';
  connectivity.effectiveOffline = false;
  backend.request.mockReset().mockResolvedValue(answering(true, null));
  storage.records.clear();
  storage.writes.length = 0;
  storage.beforeRead.mockReset().mockResolvedValue(undefined);
  storage.beforeWrite.mockReset().mockResolvedValue(undefined);
  resetSprayWallLedSyncForTests();
  configurationEvents = [];
  serverChanges = [];
  uploadOutcomes = [];
  unsubscribes.splice(0).forEach((unsubscribe) => unsubscribe());
  unsubscribes.push(
    subscribeSprayLedConfiguration((wallUuid) => configurationEvents.push(wallUuid)),
    subscribeSprayWallLedServerChange((wallUuid) => serverChanges.push(wallUuid)),
    subscribeSprayWallLedUploadOutcome((_wall, outcome) => uploadOutcomes.push(outcome)),
  );
});

describe('reading a wall’s LED setup', () => {
  it('keeps the copy when a routine withdrawal turns out not to be one', async () => {
    storage.records.set(SETTINGS_KEY, local);
    backend.request.mockResolvedValue(answering(false, rowFor()));
    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();
    backend.request.mockClear();
    recheckSprayWallLedAccess(WALL);
    await settle();
    expect(backend.request).toHaveBeenCalledTimes(1);
    expect(storage.records.get(SETTINGS_KEY)).toEqual(local);
  });

  it('erases the copy once the server says access has gone', async () => {
    storage.records.set(SETTINGS_KEY, local);
    backend.request.mockResolvedValue({ sprayWallLedSetup: null });
    recheckSprayWallLedAccess(WALL);
    await settle();
    expect(storage.records.has(SETTINGS_KEY)).toBe(false);
  });

  it('asks the server nothing while signed out', async () => {
    auth.token = null;
    await prepareSprayWallLedRead(WALL, 'settings');
    expect(backend.request).not.toHaveBeenCalled();
  });

  it('waits for the server when this phone has no copy, and stores what it says', async () => {
    const answer = deferred<unknown>();
    backend.request.mockReturnValueOnce(answer.promise);
    let done = false;
    const reading = prepareSprayWallLedRead(WALL, 'settings').then(() => {
      done = true;
    });
    await settle();
    expect(done).toBe(false);
    expect(operations()).toEqual(['GetSprayWallLedSetup']);

    answer.resolve(answering(false, rowFor({ layout: layout() })));
    await reading;
    expect(storage.records.get(SETTINGS_KEY)).toEqual(local);
    expect(storage.records.get(LAYOUT_KEY)).toEqual(layout());
    expect(configurationEvents).toEqual([WALL]);
    expect(serverChanges).toEqual([WALL]);
  });

  it('answers from the copy at once and corrects it from the server behind that', async () => {
    storage.records.set(SETTINGS_KEY, { ...local, enabled: false });
    const answer = deferred<unknown>();
    backend.request.mockReturnValueOnce(answer.promise);

    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();
    expect(operations()).toEqual(['GetSprayWallLedSetup']);
    expect(storage.records.get(SETTINGS_KEY)).toEqual({ ...local, enabled: false });

    answer.resolve(answering(false, rowFor()));
    await settle();
    expect(storage.records.get(SETTINGS_KEY)).toEqual(local);
    expect(configurationEvents).toEqual([WALL]);
  });

  it.each(['', 'wled-ble:wled-aabbccddeeff'])(
    'keeps Bluetooth mode and this phone’s Wi-Fi address for target %s',
    async (target) => {
      storage.records.set(SETTINGS_KEY, local);
      backend.request.mockResolvedValue(
        answering(false, rowFor({ controllerType: 'wled-ble', controllerUrl: target })),
      );
      await prepareSprayWallLedRead(WALL, 'settings');
      await settle();
      expect(storage.records.get(SETTINGS_KEY)).toEqual({
        version: 1,
        enabled: true,
        controller: { type: 'wled-ble', url: target },
        wifiUrl: local.controller.url,
        brightness: 64,
        autoOffMinutes: 0,
      });
    },
  );

  it('disables an unsupported controller type without contacting that target', async () => {
    storage.records.set(SETTINGS_KEY, local);
    backend.request.mockResolvedValue(
      answering(false, rowFor({ controllerType: 'future-system', controllerUrl: 'future:target' })),
    );
    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();
    expect(storage.records.get(SETTINGS_KEY)).toEqual({
      version: 1,
      enabled: false,
      controller: { type: 'wled', url: '' },
      brightness: 64,
      autoOffMinutes: 0,
    });
  });

  it('keeps a wall already set up working with no internet', async () => {
    storage.records.set(SETTINGS_KEY, local);
    storage.records.set(LAYOUT_KEY, layout());
    backend.request.mockRejectedValue(new Error('Network request failed'));

    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();
    expect(storage.records.get(SETTINGS_KEY)).toEqual(local);
    expect(storage.records.get(LAYOUT_KEY)).toEqual(layout());
    expect(configurationEvents).toEqual([]);
  });

  it('never fires the relight event for a refresh that changes nothing', async () => {
    storage.records.set(SETTINGS_KEY, local);
    storage.records.set(LAYOUT_KEY, layout());
    // The server's jsonb column returns object keys in its own order.
    const reordered = Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(layout()))).reverse());
    backend.request.mockResolvedValue(answering(false, rowFor({ layout: reordered })));

    await prepareSprayWallLedRead(WALL, 'layout');
    await settle();
    expect(configurationEvents).toEqual([]);
    expect(storage.writes).toEqual([]);
  });

  it('does not treat a server row with a blank, disabled setup as a change for a phone with no copy', async () => {
    backend.request.mockResolvedValue(answering(false, rowFor({ controllerUrl: '', enabled: false })));
    await prepareSprayWallLedRead(WALL, 'settings');
    expect(configurationEvents).toEqual([]);
    expect(storage.records.has(SETTINGS_KEY)).toBe(false);
  });

  it('sends one request for every reader of a wall, and keeps the answer fresh', async () => {
    await Promise.all([prepareSprayWallLedRead(WALL, 'settings'), prepareSprayWallLedRead(WALL, 'layout')]);
    await prepareSprayWallLedRead(WALL, 'settings');
    expect(operations()).toEqual(['GetSprayWallLedSetup']);
  });

  it('tries a failed read again only after the short window, not on every press', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      backend.request.mockRejectedValue(new Error('offline'));
      await prepareSprayWallLedRead(WALL, 'settings');
      await prepareSprayWallLedRead(WALL, 'settings');
      expect(operations()).toHaveLength(1);
      vi.advanceTimersByTime(31_000);
      await prepareSprayWallLedRead(WALL, 'settings');
      expect(operations()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('treats an address the server sends that is not on a local network as no address', async () => {
    backend.request.mockResolvedValue(answering(false, rowFor({ controllerUrl: 'http://example.com' })));
    await prepareSprayWallLedRead(WALL, 'settings');
    expect(storage.records.get(SETTINGS_KEY)).toMatchObject({ controller: { url: '' } });
  });

  it('drops the copy when the server says this viewer can no longer read the wall', async () => {
    storage.records.set(SETTINGS_KEY, local);
    storage.records.set(LAYOUT_KEY, layout());
    backend.request.mockResolvedValue({ sprayWallLedSetup: null });
    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();
    expect(storage.records.has(SETTINGS_KEY)).toBe(false);
    expect(storage.records.has(LAYOUT_KEY)).toBe(false);
    expect(configurationEvents).toEqual([WALL]);
  });

  it('clears a stale copy for a non-owner when the wall has no setup any more', async () => {
    storage.records.set(SETTINGS_KEY, local);
    backend.request.mockResolvedValue(answering(false, null));
    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();
    expect(storage.records.get(SETTINGS_KEY)).toMatchObject({ enabled: false, controller: { url: '' } });
    expect(configurationEvents).toEqual([WALL]);
  });
});

describe('taking the editor\u2019s initial layout snapshot', () => {
  it.each([false, true])('joins a delayed playback refresh when offline is %s', async (offline) => {
    storage.records.set(LAYOUT_KEY, layout('old-copy'));
    const answer = deferred<unknown>();
    backend.request.mockReturnValueOnce(answer.promise);
    await prepareSprayWallLedRead(WALL, 'layout');
    connectivity.effectiveOffline = offline;
    let ready = false;
    const editing = prepareSprayWallLedEdit(WALL).then(() => {
      ready = true;
    });
    await settle();
    expect(ready).toBe(false);
    expect(operations()).toEqual(['GetSprayWallLedSetup']);
    answer.resolve(answering(true, rowFor({ layout: layout('new-server-copy') })));
    await editing;
    expect(storage.records.get(LAYOUT_KEY)).toEqual(layout('new-server-copy'));
  });

  it('refreshes even while the playback copy is still fresh', async () => {
    backend.request.mockResolvedValueOnce(answering(true, rowFor({ layout: layout('old-copy') })));
    await prepareSprayWallLedRead(WALL, 'layout');
    backend.request.mockResolvedValueOnce(answering(true, rowFor({ layout: layout('new-server-copy') })));
    await prepareSprayWallLedEdit(WALL);
    expect(operations()).toEqual(['GetSprayWallLedSetup', 'GetSprayWallLedSetup']);
    expect(storage.records.get(LAYOUT_KEY)).toEqual(layout('new-server-copy'));
  });

  it('opens a modern cached layout immediately when already offline without a pending refresh', async () => {
    storage.records.set(LAYOUT_KEY, uploaded(layout('offline-copy')));
    connectivity.effectiveOffline = true;
    await prepareSprayWallLedEdit(WALL);
    expect(backend.request).not.toHaveBeenCalled();
    expect(storage.records.get(LAYOUT_KEY)).toEqual(uploaded(layout('offline-copy')));
  });

  it('keeps a modern cached layout when the backend refresh fails', async () => {
    storage.records.set(LAYOUT_KEY, uploaded(layout('offline-copy')));
    backend.request.mockRejectedValueOnce(new Error('offline'));
    await prepareSprayWallLedEdit(WALL);
    expect(storage.records.get(LAYOUT_KEY)).toEqual(uploaded(layout('offline-copy')));
  });

  it('bounds a stalled refresh and never applies its late answer over the editor', async () => {
    vi.useFakeTimers();
    try {
      storage.records.set(LAYOUT_KEY, uploaded(layout('offline-copy')));
      const answer = deferred<unknown>();
      backend.request.mockReturnValueOnce(answer.promise);
      const editing = prepareSprayWallLedEdit(WALL);
      await vi.waitFor(() => expect(backend.request).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(20_000);
      await editing;
      expect(storage.records.get(LAYOUT_KEY)).toEqual(uploaded(layout('offline-copy')));
      answer.resolve(answering(true, rowFor({ layout: layout('late-server-copy') })));
      await vi.advanceTimersByTimeAsync(0);
      expect(storage.records.get(LAYOUT_KEY)).toEqual(uploaded(layout('offline-copy')));
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['account', 'wall'])(
    'rejects the initial snapshot if %s access changes during the refresh',
    async (scope) => {
      storage.records.set(LAYOUT_KEY, layout('old-copy'));
      const answer = deferred<unknown>();
      backend.request.mockReturnValueOnce(answer.promise);
      const editing = expect(prepareSprayWallLedEdit(WALL)).rejects.toThrow('access changed');
      await settle();
      if (scope === 'account') {
        await eraseAllSprayWallLedCaches();
      } else {
        await eraseSprayWallLedCache(WALL);
      }
      answer.resolve(answering(true, rowFor({ layout: layout('old-account-answer') })));
      await editing;
      expect(storage.records.size).toBe(0);
    },
  );

  it('rejects a snapshot after the server withdraws wall access', async () => {
    storage.records.set(LAYOUT_KEY, layout('old-copy'));
    backend.request.mockResolvedValueOnce({ sprayWallLedSetup: null });
    await expect(prepareSprayWallLedEdit(WALL)).rejects.toThrow('access changed');
    expect(storage.records.size).toBe(0);
  });
});

describe('one-time adoption of a phone-only setup', () => {
  it('keeps local layout and controller settings when only brightness is dirty and the server has no row', async () => {
    storage.records.set(LAYOUT_KEY, layout());
    storage.records.set(SETTINGS_KEY, { ...local, brightness: 128 });
    storage.records.set(UNSENT_BRIGHTNESS, true);
    backend.request.mockImplementation(async (document: unknown) => {
      if (String(document).includes('mutation')) {
        throw new Error('offline');
      }
      return answering(true, null);
    });
    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();
    expect(storage.records.get(SETTINGS_KEY)).toEqual({ ...local, brightness: 128 });
    expect(storage.records.get(LAYOUT_KEY)).toEqual(layout());
    expect(saves()).toEqual([{ boardUuid: WALL, brightness: 128 }]);
    await expect(loadSprayWallTnutLayout(WALL, { forEditing: true })).resolves.toEqual(layout());
    await settle();
  });

  it('uploads a local setup when the wall has no row and this viewer owns it', async () => {
    storage.records.set(SETTINGS_KEY, local);
    storage.records.set(LAYOUT_KEY, layout());
    backend.request
      .mockResolvedValueOnce(answering(true, null))
      .mockResolvedValueOnce({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });

    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();

    expect(operations()).toEqual(['GetSprayWallLedSetup', 'SaveSprayWallLedSetup']);
    expect(saves()[0]).toEqual({
      boardUuid: WALL,
      controllerType: 'wled',
      controllerUrl: 'http://wled.local',
      enabled: true,
      brightness: 64,
      autoOffMinutes: 0,
      layout: layout(),
    });
    expect(storage.records.has(UNSENT_SETTINGS)).toBe(false);
    expect(storage.records.has(UNSENT_LAYOUT)).toBe(false);
    expect(configurationEvents).toEqual([]);
  });

  it('uploads nothing for a viewer who does not own the wall', async () => {
    storage.records.set(LAYOUT_KEY, layout());
    backend.request.mockResolvedValue(answering(false, null));
    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();
    expect(operations()).toEqual(['GetSprayWallLedSetup']);
  });

  it('adopts nothing when there is no local setup', async () => {
    backend.request.mockResolvedValue(answering(true, null));
    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();
    expect(operations()).toEqual(['GetSprayWallLedSetup']);
  });

  it('leaves a non-local address behind instead of having the server refuse the whole upload', async () => {
    storage.records.set(SETTINGS_KEY, { ...local, controller: { type: 'wled', url: 'http://example.com' } });
    storage.records.set(LAYOUT_KEY, layout());
    backend.request
      .mockResolvedValueOnce(answering(true, null))
      .mockResolvedValueOnce({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });
    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();
    expect(saves()[0]).toMatchObject({ controllerUrl: '', layout: layout() });
  });
});

describe('saving', () => {
  async function saveLocally(field: 'settings' | 'layout', value: unknown) {
    await markSprayWallLedSaveStarted(WALL, field, async () => {
      storage.records.set(
        field === 'settings' ? SETTINGS_KEY : LAYOUT_KEY,
        field === 'layout' ? uploaded(value as TnutLayout) : value,
      );
    });
    queueSprayWallLedUpload(WALL, field);
  }

  it('keeps a layout saved while a refresh is writing settings', async () => {
    storage.records.set(SETTINGS_KEY, { ...local, enabled: false });
    storage.records.set(LAYOUT_KEY, layout('old-local'));
    const settingsWrite = deferred<void>();
    storage.beforeWrite.mockImplementation(async (key: string) => {
      if (key === SETTINGS_KEY) {
        await settingsWrite.promise;
      }
    });
    backend.request.mockImplementation(async (document: unknown) =>
      String(document).includes('mutation')
        ? Promise.reject(new Error('offline'))
        : answering(true, rowFor({ layout: layout('old-server') })),
    );
    await prepareSprayWallLedRead(WALL, 'settings');
    await vi.waitFor(() => expect(storage.beforeWrite).toHaveBeenCalledWith(SETTINGS_KEY));
    const saving = markSprayWallLedSaveStarted(WALL, 'layout', async () => {
      storage.records.set(LAYOUT_KEY, layout('new-local'));
    });
    settingsWrite.resolve();
    await saving;
    await settle();
    expect(storage.records.get(LAYOUT_KEY)).toMatchObject(layout('new-local'));
    expect(storage.records.get(UNSENT_LAYOUT)).toBe(true);
  });

  it('preserves a newer unsent save when an older upload finishes during its disk write', async () => {
    const firstUpload = deferred<unknown>();
    backend.request.mockReturnValueOnce(firstUpload.promise).mockRejectedValue(new Error('offline'));
    await saveLocally('layout', layout('first'));
    await settle();
    const diskWrite = deferred<void>();
    const saving = markSprayWallLedSaveStarted(WALL, 'layout', async () => {
      await diskWrite.promise;
      storage.records.set(LAYOUT_KEY, layout('newest'));
    });
    firstUpload.resolve({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });
    await settle();
    expect(storage.records.get(UNSENT_LAYOUT)).toBe(true);
    diskWrite.resolve();
    await saving;
    queueSprayWallLedUpload(WALL, 'layout');
    await settle();
    expect(storage.records.get(UNSENT_LAYOUT)).toBe(true);
    resetSprayWallLedSyncForTests();
    backend.request.mockImplementation(async (document: unknown) =>
      String(document).includes('mutation')
        ? Promise.reject(new Error('offline'))
        : answering(true, rowFor({ layout: layout('server-still-old') })),
    );
    await prepareSprayWallLedRead(WALL, 'layout');
    await settle();
    expect(storage.records.get(LAYOUT_KEY)).toMatchObject(layout('newest'));
    expect(storage.records.get(UNSENT_LAYOUT)).toBe(true);
  });

  it('uploads and clears the unsent mark', async () => {
    backend.request.mockResolvedValue({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });
    await saveLocally('settings', local);
    expect(storage.records.get(UNSENT_SETTINGS)).toBe(true);
    await settle();
    expect(saves()).toEqual([
      {
        boardUuid: WALL,
        controllerType: 'wled',
        controllerUrl: 'http://wled.local',
        enabled: true,
      },
    ]);
    expect(storage.records.has(UNSENT_SETTINGS)).toBe(false);
    expect(uploadOutcomes).toEqual(['uploaded']);
  });

  it('sends only the lighting value that changed, so a stale copy cannot undo another phone’s', async () => {
    backend.request.mockResolvedValue({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });
    // This phone still has auto-off 0 while another phone set 30 on the server.
    await markSprayWallLedSaveStarted(WALL, ['brightness'], async () => {
      storage.records.set(SETTINGS_KEY, { ...local, brightness: 128 });
    });
    queueSprayWallLedUpload(WALL, ['brightness']);
    await settle();
    expect(saves()).toEqual([{ boardUuid: WALL, brightness: 128 }]);
    expect(storage.records.has('sprayWallLedUnsent:brightness:wall-one')).toBe(false);
    await markSprayWallLedSaveStarted(WALL, 'autoOff', async () => {
      storage.records.set(SETTINGS_KEY, { ...local, brightness: 128, autoOffMinutes: 60 });
    });
    queueSprayWallLedUpload(WALL, 'autoOff');
    await settle();
    expect(saves().at(-1)).toEqual({ boardUuid: WALL, autoOffMinutes: 60 });
  });

  it('keeps an unsent brightness over the server copy while taking the server’s auto-off', async () => {
    storage.records.set(SETTINGS_KEY, { ...local, brightness: 128 });
    await markSprayWallLedSaveStarted(WALL, 'brightness');
    backend.request.mockImplementation(async (document: unknown) => {
      if (String(document).includes('mutation')) {
        throw new Error('offline');
      }
      return answering(true, rowFor({ brightness: 64, autoOffMinutes: 30 }));
    });
    await prepareSprayWallLedRead(WALL, 'settings');
    await settle();
    expect(storage.records.get(SETTINGS_KEY)).toMatchObject({ brightness: 128, autoOffMinutes: 30 });
    expect(storage.records.get('sprayWallLedUnsent:brightness:wall-one')).toBe(true);
  });

  it('keeps layout and settings separate: a layout save sends no settings', async () => {
    backend.request.mockResolvedValue({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });
    await saveLocally('layout', layout());
    await settle();
    expect(Object.keys(saves()[0])).toEqual(['boardUuid', 'layout']);
  });

  it('always names the LED pairs, so the server can tell this app from one that predates them', async () => {
    backend.request.mockResolvedValue({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });
    await saveLocally('layout', layout());
    await settle();
    // No list: the default pairs, said out loud.
    expect(saves()[0].layout).toHaveProperty('ledGroups', null);
    // A list, even an empty one, goes as it is.
    await saveLocally('layout', { ...layout(), ledGroups: [] });
    await settle();
    expect(saves()[1].layout).toHaveProperty('ledGroups', []);
  });

  it('sends the stripe capability for both a complete stripe setup and an explicit switch away', async () => {
    backend.request.mockResolvedValue({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });
    const stripes = createLedStripes(layout(), 'vertical', 3);
    if (stripes === 'capacity') {
      throw new Error('Unexpected fixture capacity');
    }
    await saveLocally('layout', stripes);
    await settle();
    expect(saves()[0].layout).toHaveProperty('ledStripes', stripes.ledStripes);
    await saveLocally('layout', layout());
    await settle();
    expect(saves()[1].layout).toHaveProperty('ledStripes', null);
  });

  it('sends persistent T-nut roles and upper hold links, and explicitly clears them', async () => {
    backend.request.mockResolvedValue({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });
    const assigned: TnutLayout = {
      ...layout(),
      ledPositions: [{ id: 'manual-0', x: 0.5, y: 0.6 }],
      tnutLeds: [{ hole: { x: 0.5, y: 0.5 }, ledIds: ['manual-0'], aboveLedIds: [] }],
      holdAboveLeds: [{ holdId: 11, ledIds: ['manual-0'] }],
    };
    await saveLocally('layout', assigned);
    await settle();
    expect(saves()[0].layout).toMatchObject({
      tnutLeds: assigned.tnutLeds,
      holdAboveLeds: assigned.holdAboveLeds,
    });
    await saveLocally('layout', { ...assigned, tnutLeds: [], holdAboveLeds: [] });
    await settle();
    expect(saves()[1].layout).toHaveProperty('tnutLeds', []);
    expect(saves()[1].layout).toHaveProperty('holdAboveLeds', []);
    await saveLocally('layout', layout());
    await settle();
    expect(saves()[2].layout).toHaveProperty('tnutLeds', []);
    expect(saves()[2].layout).toHaveProperty('holdAboveLeds', []);
  });

  it('coalesces step saves: one upload in flight, then only the newest', async () => {
    const firstUpload = deferred<unknown>();
    backend.request
      .mockReturnValueOnce(firstUpload.promise)
      .mockResolvedValue({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });

    await saveLocally('layout', layout('step-1'));
    await settle();
    await saveLocally('layout', layout('step-2'));
    await saveLocally('layout', layout('step-3'));
    await saveLocally('settings', local);
    await settle();
    expect(backend.request).toHaveBeenCalledTimes(1);

    firstUpload.resolve({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });
    await settle();

    expect(saves()).toHaveLength(2);
    expect(saves()[0].layout).toEqual(uploaded(layout('step-1')));
    expect(saves()[1]).toMatchObject({ layout: uploaded(layout('step-3')), enabled: true });
  });

  it('does not let a read started before an upload overwrite what the upload just sent', async () => {
    const answer = deferred<unknown>();
    backend.request.mockReturnValueOnce(answer.promise);
    storage.records.set(SETTINGS_KEY, { ...local, enabled: false });
    await prepareSprayWallLedRead(WALL, 'settings');

    backend.request.mockResolvedValueOnce({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });
    await saveLocally('settings', local);
    await settle();

    answer.resolve(answering(true, rowFor({ enabled: false })));
    await settle();
    expect(storage.records.get(SETTINGS_KEY)).toEqual(local);
    expect(configurationEvents).toEqual([]);
  });

  it('keeps an unsent save over the server copy, and surfaces the failure', async () => {
    storage.records.set(LAYOUT_KEY, layout('mine'));
    await markSprayWallLedSaveStarted(WALL, 'layout');
    backend.request.mockRejectedValueOnce(new Error('offline'));
    queueSprayWallLedUpload(WALL, 'layout');
    await settle();
    expect(uploadOutcomes).toEqual(['failed']);
    expect(storage.records.get(UNSENT_LAYOUT)).toBe(true);

    // The next launch: nothing in memory, the unsent mark still on disk.
    resetSprayWallLedSyncForTests();
    backend.request.mockImplementation(async (document: unknown) =>
      String(document).includes('mutation')
        ? { saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } }
        : answering(true, rowFor({ layout: layout('theirs') })),
    );
    await prepareSprayWallLedRead(WALL, 'layout');
    await settle();

    expect(storage.records.get(LAYOUT_KEY)).toMatchObject(layout('mine'));
    expect(saves()).toHaveLength(2);
    expect(saves()[1].layout).toEqual(layout('mine'));
    expect(storage.records.has(UNSENT_LAYOUT)).toBe(false);
    expect(uploadOutcomes).toEqual(['failed', 'uploaded']);
  });

  it('stops holding a save the server will never accept', async () => {
    storage.records.set(SETTINGS_KEY, local);
    await markSprayWallLedSaveStarted(WALL, 'settings');
    backend.request.mockRejectedValueOnce({
      response: { errors: [{ message: 'no', extensions: { code: 'SPRAY_WALL_LED_EDIT_DENIED' } }] },
    });
    queueSprayWallLedUpload(WALL, 'settings');
    await settle();
    expect(storage.records.has(UNSENT_SETTINGS)).toBe(false);
    expect(uploadOutcomes).toEqual(['failed']);
  });
});

describe('replaying layouts saved before modern LED assignments', () => {
  const stripeRefusal = {
    response: { errors: [{ extensions: { code: 'SPRAY_WALL_LED_STRIPE_UPGRADE_REQUIRED' } }] },
  };

  function stripes() {
    const configured = createLedStripes(layout(), 'vertical', 3);
    if (configured === 'capacity') {
      throw new Error('Unexpected fixture capacity');
    }
    return configured;
  }

  function queueLegacyLayout() {
    storage.records.set(LAYOUT_KEY, layout());
    storage.records.set(UNSENT_LAYOUT, true);
    storage.records.set(SETTINGS_KEY, { ...local, brightness: 128, autoOffMinutes: 60 });
    storage.records.set(UNSENT_BRIGHTNESS, true);
    storage.records.set(UNSENT_AUTO_OFF, true);
  }

  it.each([
    { offline: true, priorRefresh: 'none' },
    { offline: false, priorRefresh: 'none' },
    { offline: true, priorRefresh: 'playback' },
    { offline: false, priorRefresh: 'playback' },
    { offline: true, priorRefresh: 'editor' },
    { offline: false, priorRefresh: 'editor' },
  ])(
    'keeps another phone’s strips and links with offline=$offline after prior $priorRefresh refresh',
    async ({ offline, priorRefresh }) => {
      // Phone A last synchronized before strip/link capabilities existed. It
      // has neither an unsent mark nor provenance added by modern replay.
      const cleanLegacy = layout('phone-a-old-photo');
      storage.records.set(LAYOUT_KEY, cleanLegacy);
      expect(storage.records.has(UNSENT_LAYOUT)).toBe(false);
      expect(cleanLegacy).not.toHaveProperty('_legacyLedCapabilities');

      if (priorRefresh !== 'none') {
        backend.request.mockResolvedValue(answering(true, rowFor({ layout: cleanLegacy })));
        if (priorRefresh === 'playback') {
          await prepareSprayWallLedRead(WALL, 'layout');
        } else {
          await loadSprayWallTnutLayout(WALL, { forEditing: true });
        }
        await settle();
        backend.request.mockClear();
        storage.writes.length = 0;
      }

      // Phone B has since replaced the physical LEDs with strips and links.
      const configured = stripes();
      const [lower, upper] = configured.ledPositions ?? [];
      if (!lower || !upper) {
        throw new Error('Missing fixture LEDs');
      }
      const phoneBLayout = uploaded({
        ...configured,
        tnutLeds: [{ hole: configured.holes[0], ledIds: [lower.id], aboveLedIds: [upper.id] }],
        holdAboveLeds: [{ holdId: 11, ledIds: [upper.id] }],
      });
      expect(readTnutLayout(phoneBLayout)).not.toBeNull();
      let serverLayout = structuredClone(phoneBLayout);
      let serverAvailable = false;
      backend.request.mockImplementation(async (document: unknown, variables: { input?: { layout?: TnutLayout } }) => {
        if (!serverAvailable) {
          throw new Error('offline');
        }
        if (String(document).includes('mutation')) {
          if (variables.input?.layout) {
            serverLayout = uploaded(variables.input.layout);
          }
          return { saveSprayWallLedSetup: rowFor({ layout: serverLayout }) };
        }
        return answering(true, rowFor({ layout: serverLayout }));
      });
      connectivity.effectiveOffline = offline;

      // Follow the actual admission -> load -> save pipeline. A rejected
      // admission never gives the editor a snapshot it can modernize on save.
      const opening = await loadSprayWallTnutLayout(WALL, { forEditing: true })
        .then(async (snapshot) => {
          if (!snapshot) {
            throw new Error('Missing cached layout');
          }
          await saveSprayWallTnutLayout(WALL, { ...snapshot, photoKey: 'phone-a-edited-photo' });
          return null;
        })
        .catch((error: unknown) => error);
      await settle();
      const savedBeforeReconnect = structuredClone(storage.records.get(LAYOUT_KEY));
      const writesBeforeReconnect = [...storage.writes];
      const requestsBeforeReconnect = backend.request.mock.calls.length;

      // Reconnect and restart so any incorrectly authored modern copy would
      // retry through the real upload path and overwrite phone B's setup.
      resetSprayWallLedSyncForTests();
      connectivity.effectiveOffline = false;
      serverAvailable = true;
      await prepareSprayWallLedRead(WALL, 'layout');
      await settle();

      expect(opening).toBeInstanceOf(Error);
      expect(opening).toHaveProperty('message', 'Refresh the saved LED layout before editing');
      expect(savedBeforeReconnect).toEqual(cleanLegacy);
      for (const capability of ['ledGroups', 'tnutLeds', 'holdAboveLeds', 'ledStripes']) {
        expect(savedBeforeReconnect).not.toHaveProperty(capability);
      }
      expect(writesBeforeReconnect).toEqual([]);
      if (offline) {
        expect(requestsBeforeReconnect).toBe(0);
      }
      expect(saves()).toEqual([]);
      expect(storage.records.has(UNSENT_LAYOUT)).toBe(false);
      expect(serverLayout).toEqual(phoneBLayout);
      expect(storage.records.get(LAYOUT_KEY)).toEqual(phoneBLayout);
    },
  );

  it('allows a clean legacy layout after an authoritative refresh confirms the same legacy setup', async () => {
    const cleanLegacy = layout();
    storage.records.set(LAYOUT_KEY, cleanLegacy);
    backend.request.mockImplementation(async (document: unknown) =>
      String(document).includes('mutation')
        ? { saveSprayWallLedSetup: rowFor() }
        : answering(true, rowFor({ layout: cleanLegacy })),
    );
    const snapshot = await loadSprayWallTnutLayout(WALL, { forEditing: true });
    expect(snapshot).toEqual(cleanLegacy);
    if (!snapshot) {
      throw new Error('Missing refreshed layout');
    }
    await saveSprayWallTnutLayout(WALL, { ...snapshot, photoKey: 'authorized-edit' });
    await settle();
    expect(saves()).toEqual([{ boardUuid: WALL, layout: uploaded(layout('authorized-edit')) }]);
  });

  it.each(['empty', 'legacy'] as const)(
    'caches a modern server layout over a %s copy for offline edits',
    async (initial) => {
      const modern = uploaded(layout());
      if (initial === 'legacy') {
        // Same geometry, missing only the two explicit null capability markers.
        storage.records.set(LAYOUT_KEY, readTnutLayout(modern));
      }
      backend.request.mockResolvedValue(answering(true, rowFor({ layout: modern })));
      await prepareSprayWallLedEdit(WALL);
      expect(storage.records.get(LAYOUT_KEY)).toEqual(modern);
      resetSprayWallLedSyncForTests();
      backend.request.mockClear();
      connectivity.effectiveOffline = true;
      backend.request.mockRejectedValue(new Error('offline'));
      const snapshot = await loadSprayWallTnutLayout(WALL, { forEditing: true });
      expect(snapshot).toEqual(readTnutLayout(modern));
      if (!snapshot) {
        throw new Error('Missing modern layout');
      }
      await saveSprayWallTnutLayout(WALL, { ...snapshot, photoKey: 'offline-modern-edit' });
      await settle();
      expect(storage.records.get(LAYOUT_KEY)).toEqual(uploaded(layout('offline-modern-edit')));
      expect(storage.records.get(UNSENT_LAYOUT)).toBe(true);
      expect(operations()).not.toContain('GetSprayWallLedSetup');
    },
  );

  it('allows a brand-new null cache to create its first layout offline', async () => {
    connectivity.effectiveOffline = true;
    backend.request.mockRejectedValue(new Error('offline'));
    await expect(loadSprayWallTnutLayout(WALL, { forEditing: true })).resolves.toBeNull();
    expect(backend.request).not.toHaveBeenCalled();
    await saveSprayWallTnutLayout(WALL, layout('first-photo'));
    await settle();
    expect(storage.records.get(LAYOUT_KEY)).toEqual(uploaded(layout('first-photo')));
    expect(storage.records.get(UNSENT_LAYOUT)).toBe(true);
  });

  it.each(['true', 1, {}, []])('fails closed for an invalid clean legacy dirty flag %j', async (invalidFlag) => {
    const cleanLegacy = layout();
    storage.records.set(LAYOUT_KEY, cleanLegacy);
    storage.records.set(UNSENT_LAYOUT, invalidFlag);
    connectivity.effectiveOffline = true;
    await expect(loadSprayWallTnutLayout(WALL, { forEditing: true })).rejects.toThrow('Invalid saved LED layout flag');
    expect(storage.beforeRead).toHaveBeenCalledWith(UNSENT_LAYOUT, { strictParsing: true });
    expect(storage.records.get(LAYOUT_KEY)).toEqual(cleanLegacy);
    expect(storage.writes).toEqual([]);
    expect(backend.request).not.toHaveBeenCalled();
  });

  it.each([null, []])(
    'retains an older writer’s explicit pair marker %j across retry and restart',
    async (ledGroups) => {
      const legacy = { ...layout(), ledGroups };
      storage.records.set(LAYOUT_KEY, legacy);
      storage.records.set(UNSENT_LAYOUT, true);
      backend.request.mockImplementation(async (document: unknown) => {
        if (String(document).includes('mutation')) {
          throw new Error('offline');
        }
        return answering(true, rowFor({ layout: legacy }));
      });
      queueSprayWallLedUpload(WALL, 'layout');
      await settle();
      resetSprayWallLedSyncForTests();
      await prepareSprayWallLedRead(WALL, 'layout');
      await settle();
      expect(saves().map((input) => input.layout)).toEqual([legacy, legacy]);
      expect(storage.records.get(LAYOUT_KEY)).toHaveProperty('_legacyLedCapabilities', ['ledGroups']);
    },
  );

  it('replaces a legacy dirty layout with server strips after restart and sends only pending lighting settings', async () => {
    queueLegacyLayout();
    resetSprayWallLedSyncForTests();
    const configured = stripes();
    backend.request.mockImplementation(async (document: unknown) =>
      String(document).includes('mutation')
        ? { saveSprayWallLedSetup: rowFor() }
        : answering(true, rowFor({ layout: configured })),
    );
    await prepareSprayWallLedRead(WALL, 'layout');
    await settle();
    expect(storage.records.get(LAYOUT_KEY)).toEqual(readTnutLayout(configured));
    expect(storage.records.has(UNSENT_LAYOUT)).toBe(false);
    expect(saves()).toEqual([{ boardUuid: WALL, brightness: 128, autoOffMinutes: 60 }]);
    expect(storage.records.has(UNSENT_BRIGHTNESS)).toBe(false);
    expect(storage.records.has(UNSENT_AUTO_OFF)).toBe(false);
  });

  it.each([true, false])(
    'requires authority before opening a legacy dirty editor when offline is %s',
    async (offline) => {
      queueLegacyLayout();
      connectivity.effectiveOffline = offline;
      backend.request.mockRejectedValue(new Error('offline'));
      await expect(loadSprayWallTnutLayout(WALL, { forEditing: true })).rejects.toThrow('before editing');
      expect(storage.records.get(LAYOUT_KEY)).not.toHaveProperty('ledStripes');
      expect(storage.records.get(UNSENT_LAYOUT)).toBe(true);
      if (offline) {
        expect(backend.request).not.toHaveBeenCalled();
      }
      await settle();
    },
  );

  it('fails closed when an offline legacy editor cannot read its unsent flag', async () => {
    queueLegacyLayout();
    connectivity.effectiveOffline = true;
    storage.beforeRead.mockImplementation(async (key) => {
      if (key === UNSENT_LAYOUT) {
        throw new SyntaxError('Corrupt dirty flag');
      }
    });
    await expect(loadSprayWallTnutLayout(WALL, { forEditing: true })).rejects.toThrow('Corrupt dirty flag');
    expect(storage.beforeRead).toHaveBeenCalledWith(UNSENT_LAYOUT, { strictParsing: true });
    expect(storage.records.get(LAYOUT_KEY)).toEqual(layout());
    expect(storage.writes).toEqual([]);
  });

  it('preserves server-only assignments locally without promoting their upload capabilities across restart', async () => {
    const legacy = {
      ...layout(),
      ledPlacement: 'sides' as const,
      ledPositions: [
        { id: 'a', x: 0.49, y: 0.5 },
        { id: 'b', x: 0.51, y: 0.5 },
      ],
    };
    const modern = {
      ...legacy,
      ledGroups: [['a', 'b']],
      tnutLeds: [{ hole: legacy.holes[0], ledIds: ['a'], aboveLedIds: [] }],
      holdAboveLeds: [{ holdId: 11, ledIds: ['b'] }],
    };
    storage.records.set(LAYOUT_KEY, legacy);
    storage.records.set(UNSENT_LAYOUT, true);
    backend.request.mockImplementation(async (document: unknown) => {
      if (String(document).includes('mutation')) {
        throw new Error('offline');
      }
      return answering(true, rowFor({ layout: modern }));
    });
    await expect(loadSprayWallTnutLayout(WALL, { forEditing: true })).resolves.toMatchObject(modern);
    await settle();
    expect(storage.records.get(LAYOUT_KEY)).toHaveProperty('_legacyLedCapabilities', []);
    expect(saves()[0].layout).toEqual(legacy);
    resetSprayWallLedSyncForTests();
    connectivity.effectiveOffline = true;
    await expect(loadSprayWallTnutLayout(WALL, { forEditing: true })).rejects.toThrow('before editing');
    connectivity.effectiveOffline = false;
    await prepareSprayWallLedRead(WALL, 'layout');
    await settle();
    expect(saves()[1].layout).toEqual(legacy);
    expect(storage.records.get(LAYOUT_KEY)).toMatchObject(modern);
    expect(saves()[1].layout).not.toHaveProperty('_legacyLedCapabilities');
  });

  it('refreshes an explicitly refused legacy layout and retries every independent dirty field', async () => {
    queueLegacyLayout();
    storage.records.set(UNSENT_SETTINGS, true);
    const answer = deferred<unknown>();
    backend.request
      .mockRejectedValueOnce(stripeRefusal)
      .mockReturnValueOnce(answer.promise)
      .mockResolvedValue({ saveSprayWallLedSetup: rowFor() });
    queueSprayWallLedUpload(WALL, ['layout', 'settings', 'brightness', 'autoOff']);
    await settle();
    expect(storage.records.get(UNSENT_LAYOUT)).toBe(true);
    expect(storage.records.get(UNSENT_BRIGHTNESS)).toBe(true);
    const configured = stripes();
    answer.resolve(answering(true, rowFor({ layout: configured })));
    await settle();
    expect(storage.records.get(LAYOUT_KEY)).toEqual(readTnutLayout(configured));
    expect(saves()).toHaveLength(2);
    expect(saves()[0].layout).not.toHaveProperty('ledStripes');
    expect(saves()[1]).toEqual({
      boardUuid: WALL,
      controllerType: 'wled',
      controllerUrl: 'http://wled.local',
      enabled: true,
      brightness: 128,
      autoOffMinutes: 60,
    });
    for (const key of [UNSENT_LAYOUT, UNSENT_SETTINGS, UNSENT_BRIGHTNESS, UNSENT_AUTO_OFF]) {
      expect(storage.records.has(key)).toBe(false);
    }
  });

  it('keeps a refused layout fenced after a failed refresh and restart while lighting settings still upload', async () => {
    queueLegacyLayout();
    backend.request.mockImplementation(async (document: unknown, variables: { input?: Record<string, unknown> }) => {
      if (!String(document).includes('mutation')) {
        throw new Error('offline');
      }
      if (variables.input?.layout) {
        throw stripeRefusal;
      }
      return { saveSprayWallLedSetup: rowFor() };
    });
    queueSprayWallLedUpload(WALL, ['layout', 'brightness', 'autoOff']);
    await settle();
    expect(saves()).toHaveLength(2);
    expect(saves()[1]).toEqual({ boardUuid: WALL, brightness: 128, autoOffMinutes: 60 });
    expect(storage.records.get(UNSENT_LAYOUT)).toBe(true);
    expect(storage.records.has(UNSENT_BRIGHTNESS)).toBe(false);
    expect(uploadOutcomes).not.toContain('uploaded');
    resetSprayWallLedSyncForTests();
    connectivity.effectiveOffline = true;
    await expect(loadSprayWallTnutLayout(WALL, { forEditing: true })).rejects.toThrow('before editing');
  });

  it('keeps a newer authored layout and its dirty mark when a legacy upload is refused', async () => {
    queueLegacyLayout();
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    let uploadCount = 0;
    backend.request.mockImplementation((document: unknown) => {
      if (!String(document).includes('mutation')) {
        return Promise.resolve(answering(true, rowFor({ layout: stripes() })));
      }
      uploadCount += 1;
      return uploadCount === 1 ? first.promise : second.promise;
    });
    queueSprayWallLedUpload(WALL, ['layout', 'brightness']);
    await settle();
    const latest = layout('new-authored-photo');
    await saveSprayWallTnutLayout(WALL, latest);
    first.reject(stripeRefusal);
    await settle();
    expect(storage.records.get(LAYOUT_KEY)).toEqual(uploaded(latest));
    expect(storage.records.get(UNSENT_LAYOUT)).toBe(true);
    expect(saves()).toHaveLength(2);
    expect(saves()[1]).toMatchObject({ layout: uploaded(latest), brightness: 128 });
    second.resolve({ saveSprayWallLedSetup: rowFor() });
    await settle();
    expect(storage.records.has(UNSENT_LAYOUT)).toBe(false);
  });
});

describe('forgetting a wall', () => {
  it('drops the copy, the unsent marks and any answer still on the wire when access is withdrawn', async () => {
    storage.records.set(LAYOUT_KEY, layout());
    storage.records.set(SETTINGS_KEY, local);
    await markSprayWallLedSaveStarted(WALL, 'layout');

    const answer = deferred<unknown>();
    backend.request.mockReturnValueOnce(answer.promise);
    await prepareSprayWallLedRead(WALL, 'layout');

    await eraseSprayWallLedCache(WALL);
    answer.resolve(answering(false, rowFor({ layout: layout('late') })));
    await settle();

    expect(storage.records.size).toBe(0);
    expect(configurationEvents).toEqual([]);
  });

  it('erases every wall at sign-out and stops an upload mid-flight from marking anything', async () => {
    storage.records.set(SETTINGS_KEY, local);
    storage.records.set('sprayWallTnutLayout:wall-two', layout());
    storage.records.set('sprayWallLedUnsent:settings:wall-two', true);
    storage.records.set('someOtherPreference', 'kept');

    const upload = deferred<unknown>();
    backend.request.mockReturnValueOnce(upload.promise);
    queueSprayWallLedUpload(WALL, 'settings');
    await settle();

    await eraseAllSprayWallLedCaches();
    upload.resolve({ saveSprayWallLedSetup: { boardUuid: WALL, updatedAt: 'now' } });
    await settle();

    expect([...storage.records.keys()]).toEqual(['someOtherPreference']);
    expect(uploadOutcomes).toEqual([]);
  });
});

it('sends nothing for the dev story wall, which is not a real wall', async () => {
  const story = 'dev-story-spray-led';
  await prepareSprayWallLedRead(story, 'settings');
  await markSprayWallLedSaveStarted(story, 'settings');
  queueSprayWallLedUpload(story, 'settings');
  await settle();
  expect(backend.request).not.toHaveBeenCalled();
  expect(storage.records.size).toBe(0);
});
