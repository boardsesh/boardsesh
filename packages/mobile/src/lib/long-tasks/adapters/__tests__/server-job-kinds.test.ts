import type { LogbookImportState, LogbookImportStatus } from '@boardsesh/graphql/operations';
import type { TaskState } from '@boardsesh/long-tasks';
import type { UserDataExportStatus } from '@boardsesh/shared-schema';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { userDataExportQueryKey } from '../../../graphql/hooks/user-data-export-query-keys';
import type { MoonBoardImportStatus } from '../../../moonboard-import/moonboard-import-api';

const { requestAgain } = vi.hoisted(() => ({ requestAgain: vi.fn(async () => {}) }));
vi.mock('../../../moonboard-import/request-moonboard-import-again', () => ({
  requestMoonBoardImportAgain: requestAgain,
}));

import { dataExportJobs } from '../data-export';
import { logbookImportJobs } from '../logbook-import';
import { moonboardImportJobs } from '../moonboard-import';
import { watching } from './server-jobs-fixture';

const settings = (key: string, params?: Record<string, number>) => ({
  namespace: 'settings',
  key,
  ...(params && { params }),
});
const SERVER = { is: 'keeps-going', via: 'server' };

beforeEach(() => requestAgain.mockClear());

describe('bringing a logbook over', () => {
  const KEY = ['logbookImports'];
  const row = (state: LogbookImportState, changes: Partial<LogbookImportStatus> = {}) =>
    ({ boardType: 'kilter', state, ticksAdded: 0, ...changes }) as LogbookImportStatus;
  const signIn = settings('importLogbook.status.signInAgain');

  const table: [LogbookImportState, number, TaskState, string, string][] = [
    ['QUEUED', 0, { is: 'queued' }, '/import-logbook', ''],
    ['COPYING', 0, { is: 'running' }, '/import-logbook', ''],
    ['DONE', 0, { is: 'done', result: settings('importLogbook.status.done') }, '/logbook-arrival', 'clear'],
    [
      'DONE',
      412,
      { is: 'done', result: settings('importLogbook.status.doneCount', { count: 412 }) },
      '/logbook-arrival',
      'clear',
    ],
    [
      'FAILED',
      0,
      { is: 'failed', reason: settings('aurora.moonboard.logbookImport.ready.stopped'), isRetryable: false },
      '/import-logbook',
      'clear',
    ],
    ['NEEDS_RELINK', 0, { is: 'failed', reason: signIn, isRetryable: false }, '/import-logbook', 'clear'],
  ];
  it.each(table)('says %s with %i ticks', (state, ticksAdded, expected, path, actions) => {
    const { answer, only, tasks } = watching([logbookImportJobs]);
    answer(KEY, [row('COPYING')]);
    answer(KEY, [row(state, { ticksAdded })]);
    expect(only()).toMatchObject({
      id: 'logbook-import:kilter',
      title: { namespace: 'common', key: 'longTasks.logbookImport', params: { board: 'Kilter' } },
      state: expected,
      tier: SERVER,
      home: { path },
      notifyOnDone: 'failure-only',
    });
    expect(tasks.actionNames('logbook-import:kilter')).toBe(actions);
  });

  it('has one row per brand, and none for a brand that is not linked or for MoonBoard', () => {
    const { answer, tasks } = watching([logbookImportJobs]);
    answer(KEY, [
      row('COPYING'),
      row('QUEUED', { boardType: 'tension' }),
      row('NOT_LINKED', { boardType: 'decoy' }),
      row('COPYING', { boardType: 'moonboard' }),
    ]);
    expect([...tasks.ids()].sort()).toEqual(['logbook-import:kilter', 'logbook-import:tension']);
  });
});

describe('copying a MoonBoard logbook', () => {
  const KEY = ['moonboardImportStatus'];
  type Import = NonNullable<MoonBoardImportStatus['import']>;
  const status = (phase: Import['status'], changes: Partial<Import> = {}, linked = true): MoonBoardImportStatus => ({
    linked,
    importOpen: true,
    import: { requestId: 'one', status: phase, requestedAt: '', completedAt: null, reason: null, ...changes },
  });
  const stopped = settings('aurora.moonboard.logbookImport.ready.stopped');
  const signIn = settings('importLogbook.status.signInAgain');

  const table: [string, MoonBoardImportStatus, TaskState, string][] = [
    ['pending', status('pending'), { is: 'queued' }, ''],
    ['running', status('running'), { is: 'running' }, ''],
    ['retryable', status('retryable'), { is: 'waiting', reason: 'server' }, ''],
    ['complete', status('complete', {}, false), { is: 'done', result: settings('importLogbook.status.done') }, 'clear'],
    ['cancelled', status('cancelled', {}, false), { is: 'stopped' }, 'clear'],
    ['needs-attention', status('needs-attention'), { is: 'failed', reason: stopped, isRetryable: true }, 'retry,clear'],
    [
      'needs-attention, and no login left',
      status('needs-attention', {}, false),
      { is: 'failed', reason: stopped, isRetryable: false },
      'clear',
    ],
    [
      'a rejected login',
      status('needs-attention', { reason: 'credentials_rejected' }),
      { is: 'failed', reason: signIn, isRetryable: false },
      'clear',
    ],
  ];
  it.each(table)('says %s', (_name, answered, expected, actions) => {
    const { answer, only, tasks } = watching([moonboardImportJobs]);
    answer(KEY, status('running'));
    answer(KEY, answered);
    expect(only()).toMatchObject({
      id: 'moonboard-import:one',
      title: { key: 'longTasks.logbookImport', params: { board: 'MoonBoard' } },
      state: expected,
      tier: SERVER,
      home: { path: '/moonboard-import' },
      notifyOnDone: 'failure-only',
    });
    expect(tasks.actionNames('moonboard-import:one')).toBe(actions);
  });

  it('asks again, and the new request takes the place of the failed one', () => {
    const { answer, tasks, queryClient } = watching([moonboardImportJobs]);
    answer(KEY, status('running'));
    answer(KEY, status('needs-attention'));
    tasks.actions('moonboard-import:one').retry?.();
    expect(requestAgain).toHaveBeenCalledWith(queryClient);
    answer(KEY, status('pending', { requestId: 'two' }));
    expect(tasks.ids()).toEqual(['moonboard-import:two']);
  });

  it('has no row when nothing was asked for', () => {
    const { answer, tasks } = watching([moonboardImportJobs]);
    answer(KEY, { linked: true, importOpen: true, import: null });
    expect(tasks.ids()).toEqual([]);
  });
});

describe('getting the data ready', () => {
  const keyFor = (userId: string, period: string | null = null) => userDataExportQueryKey(userId, 4, 'kilter', period);
  const status = (phase: UserDataExportStatus['status'], changes: Partial<UserDataExportStatus> = {}) =>
    ({
      boardType: 'kilter',
      period: '2026-W52',
      status: phase,
      files: [],
      ...changes,
    }) as unknown as UserDataExportStatus;
  const failedFor = (key: string): TaskState => ({ is: 'failed', reason: settings(key), isRetryable: false });

  const table: [string, UserDataExportStatus, TaskState, string][] = [
    ['generating', status('generating'), { is: 'running' }, ''],
    ['ready', status('ready'), { is: 'done', result: settings('export.ready') }, 'clear'],
    ['failed', status('failed'), failedFor('export.failed'), 'clear'],
    ['too large', status('failed', { errorCode: 'EXPORT_TOO_LARGE' }), failedFor('export.tooLarge'), 'clear'],
    [
      'unreadable',
      status('failed', { errorCode: 'EXPORT_ARCHIVE_INVALID' }),
      failedFor('export.archiveInvalid'),
      'clear',
    ],
  ];
  it.each(table)('says %s', (_name, answered, expected, actions) => {
    const { answer, only, tasks } = watching([dataExportJobs]);
    answer(keyFor('alex'), status('generating'));
    answer(keyFor('alex'), answered);
    expect(only()).toMatchObject({
      id: 'data-export:kilter:2026-W52',
      title: { key: 'longTasks.dataExport', params: { board: 'Kilter' } },
      state: expected,
      tier: SERVER,
      home: { path: '/settings/export' },
      notifyOnDone: 'when-away',
    });
    expect(tasks.actionNames('data-export:kilter:2026-W52')).toBe(actions);
  });

  it.each(['not_requested', 'unavailable'] as const)('has no row for %s', (phase) => {
    const { answer, tasks } = watching([dataExportJobs]);
    answer(keyFor('alex'), status(phase));
    expect(tasks.ids()).toEqual([]);
  });

  it('goes by the query of the week the screen settled on, not by the one it began with', () => {
    const { answer, only, tasks } = watching([dataExportJobs]);
    answer(keyFor('alex'), status('generating'));
    answer(keyFor('alex', '2026-W52'), status('ready'));
    expect(tasks.ids()).toHaveLength(1);
    expect(only()?.state.is).toBe('done');
  });

  it("leaves another account's export alone", () => {
    const { answer, tasks } = watching([dataExportJobs]);
    answer(keyFor('sam'), status('generating'));
    expect(tasks.ids()).toEqual([]);
  });
});
