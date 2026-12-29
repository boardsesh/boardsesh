// @vitest-environment jsdom
import { focusManager, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { ctrl, api } = vi.hoisted(() => ({
  ctrl: { longTasks: true, imports: true, generation: 1 },
  api: { exports: vi.fn(), spray: vi.fn(), imports: vi.fn() },
}));
vi.mock('../long-tasks-flag', () => ({ isLongTasksOn: () => ctrl.longTasks }));
vi.mock('../../logbook-import/logbook-import-flag', () => ({
  useLogbookImportOnboardingEnabled: () => ctrl.imports,
}));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => ctrl.generation,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../user-data-export-status', () => ({
  USER_DATA_EXPORT_POLL_MS: 5_000,
  fetchUserDataExport: api.exports,
}));
vi.mock('../../spray/fetch-spray-import-progress', () => ({
  SPRAY_IMPORT_PROGRESS_POLL_MS: 5_000,
  fetchSprayImportProgress: api.spray,
}));
vi.mock('../../logbook-import/use-logbook-imports', () => ({ fetchLogbookImports: api.imports }));
vi.mock('../../spray/retry-spray-detection', () => ({ retrySprayDetection: vi.fn() }));
vi.mock('../../error-reporting', () => ({ reportHandledError: vi.fn() }));

const { dataExportJobs } = await import('../adapters/data-export');
const { logbookImportJobs } = await import('../adapters/logbook-import');
const { connectServerJobs } = await import('../adapters/server-jobs');
const { sprayDetectionJobs } = await import('../adapters/spray-detection');
const { longTasks } = await import('../registry');
const { ServerJobsPoller, SLOW_AFTER_MS, SLOW_POLL_MS } = await import('../ServerJobsPoller');

const EXPORT_KEY = ['userDataExport', 'alex', 1, 'kilter', '2026-W52'];
const DETECTION_KEY = ['spray-wall-detection', 'wall', 'photo'];
const IMPORTS_KEY = ['logbookImports'];
const exportThatIs = (status: string) => ({ boardType: 'kilter', period: '2026-W52', status, errorCode: null });
const detectionThatIs = (status: string) => ({ id: 'job', wallUuid: 'wall', versionId: 'photo', status });
const progressThatIs = (stage: string) => [
  { wallUuid: 'wall', versionId: 'photo', detectionId: 'job', stage, queuePosition: null, retryAt: null },
];
const importThatIs = (boardType: string, state: string) => ({ boardType, state, ticksAdded: 0 });
const stateOf = (id: string) => longTasks.get(id)?.state.is;

let queryClient: QueryClient;
let leave: () => void;

/** A screen that asks about the job itself, while `isOpen`. */
function Screen({ queryKey, isOpen }: { queryKey: readonly unknown[]; isOpen: boolean }) {
  useQuery({ queryKey, queryFn: () => new Promise(() => {}), enabled: isOpen, staleTime: Infinity });
  return null;
}
const app = (screen?: { queryKey: readonly unknown[]; isOpen: boolean }) => (
  <QueryClientProvider client={queryClient}>
    {screen ? <Screen {...screen} /> : null}
    <ServerJobsPoller />
  </QueryClientProvider>
);
const hear = (queryKey: readonly unknown[], data: unknown) => act(() => void queryClient.setQueryData(queryKey, data));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  focusManager.setFocused(true);
  Object.assign(ctrl, { longTasks: true, imports: true, generation: 1 });
  api.exports.mockReset().mockResolvedValue(exportThatIs('generating'));
  api.spray.mockReset().mockResolvedValue(progressThatIs('running'));
  api.imports.mockReset().mockResolvedValue([importThatIs('kilter', 'COPYING')]);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  longTasks.setOwner('alex');
  leave = connectServerJobs(queryClient, [dataExportJobs, sprayDetectionJobs, logbookImportJobs]);
});

afterEach(() => {
  leave();
  act(() => longTasks.forgetAccounts());
  queryClient.clear();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

describe('following jobs on the server with their screens closed', () => {
  it('asks about an export until it is ready, and then no more', async () => {
    render(app());
    await wait(60_000);
    expect(api.exports).not.toHaveBeenCalled();
    hear(EXPORT_KEY, exportThatIs('generating'));
    await wait(5_000);
    expect(api.exports).toHaveBeenCalledExactlyOnceWith(1, 'kilter', '2026-W52');
    api.exports.mockResolvedValue(exportThatIs('ready'));
    await wait(5_000);
    expect(stateOf('data-export:kilter:2026-W52')).toBe('done');
    await wait(10 * 60_000);
    expect(api.exports).toHaveBeenCalledTimes(2);
  });

  it('asks about the holds in a photo the way My Boards does, until they are found', async () => {
    render(app());
    hear(DETECTION_KEY, detectionThatIs('running'));
    await wait(0);
    expect(api.spray).toHaveBeenCalledExactlyOnceWith(['wall']);
    api.spray.mockResolvedValue(progressThatIs('ready'));
    await wait(5_000);
    expect(stateOf('spray-detection:wall:photo')).toBe('done');
    await wait(60 * 60_000);
    expect(api.spray).toHaveBeenCalledTimes(2);
    // The wizard's older answer is still about a job at work. It doesn't come back.
    expect(stateOf('spray-detection:wall:photo')).toBe('done');
  });

  it('asks about logbooks once for all of them, and only while bringing them over is on', async () => {
    api.imports.mockResolvedValue([importThatIs('kilter', 'COPYING'), importThatIs('tension', 'QUEUED')]);
    const { rerender } = render(app());
    hear(IMPORTS_KEY, [importThatIs('kilter', 'COPYING'), importThatIs('tension', 'QUEUED')]);
    await wait(45_000);
    expect(api.imports).toHaveBeenCalledTimes(1);
    ctrl.imports = false;
    rerender(app());
    act(() => longTasks.remove('logbook-import:tension'));
    await wait(5 * 60_000);
    expect(api.imports).toHaveBeenCalledTimes(1);
  });

  it('stops asking about logbooks once none is under way', async () => {
    api.imports.mockResolvedValue([importThatIs('kilter', 'DONE')]);
    render(app());
    hear(IMPORTS_KEY, [importThatIs('kilter', 'COPYING')]);
    await wait(10 * 60_000);
    expect(api.imports).toHaveBeenCalledTimes(1);
    expect(stateOf('logbook-import:kilter')).toBe('done');
  });

  it.each([
    ['the same query', ['userDataExport', 'alex', 1, 'kilter', '2026-W52']],
    ['another query about the job', ['userDataExport', 'alex', 1, 'kilter', null]],
  ])('leaves it to an open screen with %s', async (_name, queryKey) => {
    hear(queryKey, exportThatIs('generating'));
    const { rerender } = render(app({ queryKey, isOpen: true }));
    await wait(60_000);
    expect(api.exports).not.toHaveBeenCalled();
    rerender(app({ queryKey, isOpen: false }));
    await wait(5_000);
    expect(api.exports).toHaveBeenCalled();
  });

  it('asks nothing in the background, and again right after', async () => {
    render(app());
    hear(EXPORT_KEY, exportThatIs('generating'));
    act(() => focusManager.setFocused(false));
    await wait(10 * 60_000);
    expect(api.exports).not.toHaveBeenCalled();
    act(() => focusManager.setFocused(true));
    await wait(0);
    expect(api.exports).toHaveBeenCalledTimes(1);
  });

  it('slows down for a job that is stuck, and for a server that does not answer', async () => {
    render(app());
    hear(EXPORT_KEY, exportThatIs('generating'));
    await wait(SLOW_AFTER_MS + SLOW_POLL_MS);
    api.exports.mockClear();
    await wait(10 * SLOW_POLL_MS);
    expect(api.exports).toHaveBeenCalledTimes(10);

    api.spray.mockRejectedValue(new Error('no signal'));
    hear(DETECTION_KEY, detectionThatIs('running'));
    await wait(0);
    api.spray.mockClear();
    await wait(2 * SLOW_POLL_MS);
    expect(api.spray).toHaveBeenCalledTimes(2);
    expect(stateOf('spray-detection:wall:photo')).toBe('running');
  });

  it('asks nothing after a sign-out', async () => {
    render(app());
    hear(EXPORT_KEY, exportThatIs('generating'));
    act(() => longTasks.forgetAccounts());
    await wait(60_000);
    expect(api.exports).not.toHaveBeenCalled();
  });

  it('asks nothing at all with long tasks off', async () => {
    ctrl.longTasks = false;
    render(app());
    hear(EXPORT_KEY, exportThatIs('generating'));
    hear(DETECTION_KEY, detectionThatIs('running'));
    hear(IMPORTS_KEY, [importThatIs('kilter', 'COPYING')]);
    await wait(10 * 60_000);
    expect([api.exports, api.spray, api.imports].flatMap(({ mock }) => mock.calls)).toEqual([]);
  });
});
