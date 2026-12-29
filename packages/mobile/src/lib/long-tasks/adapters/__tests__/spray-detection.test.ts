import type { TaskState } from '@boardsesh/long-tasks';
import type { SprayDetectionView, SprayWallImportProgress } from '@boardsesh/shared-schema';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { retryDetection, report } = vi.hoisted(() => ({
  retryDetection: vi.fn(async () => {}),
  report: vi.fn(),
}));
vi.mock('../../../spray/retry-spray-detection', () => ({ retrySprayDetection: retryDetection }));
vi.mock('../../../error-reporting', () => ({ reportHandledError: report }));

import { sprayDetectionJobs } from '../spray-detection';
import { watching } from './server-jobs-fixture';

const ID = 'spray-detection:wall:photo';
const DETECTION = ['spray-wall-detection', 'wall', 'photo'];
const PROGRESS = ['sprayImportProgress', ['wall']];
const boards = (key: string) => ({ namespace: 'boards', key });

const detection = (status: SprayDetectionView['status'], changes: Partial<SprayDetectionView> = {}) =>
  ({ id: 'job', wallUuid: 'wall', versionId: 'photo', status, ...changes }) as SprayDetectionView;
const progress = (stage: SprayWallImportProgress['stage'], changes: Partial<SprayWallImportProgress> = {}) => [
  {
    wallUuid: 'wall',
    versionId: 'photo',
    detectionId: 'job',
    stage,
    queuePosition: null,
    retryAt: null,
    resetOfWallUuid: null,
    ...changes,
  },
];
const DONE: TaskState = { is: 'done', result: boards('sprayImport.ready') };
const FAILED: TaskState = { is: 'failed', reason: boards('sprayDetection.failed'), isRetryable: true };
const AHEAD: TaskState = { is: 'waiting', reason: 'ahead-in-line', ahead: 3 };

beforeEach(() => vi.clearAllMocks());

describe('finding the holds in a photo', () => {
  const table: [string, SprayDetectionView, TaskState, string][] = [
    ['in line', detection('pending'), { is: 'queued' }, ''],
    ['first in line', detection('pending', { queuePosition: 1 }), { is: 'queued' }, ''],
    ['fourth in line', detection('pending', { queuePosition: 4 }), AHEAD, ''],
    ['about to try again', detection('pending', { retryAt: '2026' }), { is: 'waiting', reason: 'server' }, ''],
    ['running', detection('running'), { is: 'running' }, ''],
    ['done', detection('done'), DONE, 'clear'],
    ['failed', detection('failed'), FAILED, 'retry,clear'],
    ['cancelled', detection('cancelled'), { is: 'stopped' }, 'clear'],
  ];
  it.each(table)('says %s as the wizard hears it', (_name, answered, state, actions) => {
    const { answer, only, tasks } = watching([sprayDetectionJobs]);
    answer(DETECTION, detection('running'));
    answer(DETECTION, answered);
    expect(only()).toMatchObject({
      id: ID,
      state,
      progress: { type: 'unknown' },
      tier: { is: 'keeps-going', via: 'server' },
      home: { path: '/boards/spray/new', params: { wallUuid: 'wall', versionId: 'photo' } },
      notifyOnDone: 'failure-only',
    });
    expect(tasks.actionNames(ID)).toBe(actions);
  });

  it.each([
    ['queued', { is: 'queued' }],
    ['running', { is: 'running' }],
    ['ready', DONE],
    ['failed', FAILED],
  ] as const)('says %s as My Boards hears it', (stage, state) => {
    const { answer, only } = watching([sprayDetectionJobs]);
    answer(PROGRESS, progress('running'));
    answer(PROGRESS, progress(stage));
    expect(only()).toMatchObject({ id: ID, state });
  });

  it('is one row for both, by the newest answer, and gone once the wall is published', () => {
    const { answer, only, tasks } = watching([sprayDetectionJobs]);
    answer(DETECTION, detection('running'));
    answer(PROGRESS, progress('ready'));
    expect(tasks.ids()).toEqual([ID]);
    expect(only()?.state).toEqual(DONE);
    answer(PROGRESS, []);
    expect(tasks.ids()).toEqual([]);
  });

  it('has no row for a draft, and leaves the walls it was not asked about', () => {
    const { answer, tasks } = watching([sprayDetectionJobs]);
    answer(DETECTION, detection('running'));
    answer(['sprayImportProgress', ['other']], progress('draft', { wallUuid: 'other' }));
    expect(tasks.ids()).toEqual([ID]);
  });

  it('names the wall when a list of walls has it, and reopens a reset by the wall it replaces', () => {
    const { answer, only } = watching([sprayDetectionJobs]);
    answer(DETECTION, detection('running'));
    expect(only()?.title).toEqual({ namespace: 'common', key: 'longTasks.findingHolds' });
    answer(['myBoards', undefined], {
      myBoards: { boards: [{ uuid: 'wall', name: 'Garage', sprayImport: { resetOfWallUuid: 'old' } }] },
    });
    // The list alone is enough: the wizard says nothing new here.
    expect(only()).toMatchObject({
      title: { key: 'longTasks.findingHoldsOn', params: { wall: 'Garage' } },
      home: { params: { resetOf: 'old' } },
    });
  });

  it("tries again with the wizard's own request, and says when that fails", async () => {
    const { answer, only, tasks, queryClient } = watching([sprayDetectionJobs]);
    answer(DETECTION, detection('running'));
    answer(DETECTION, detection('failed'));
    retryDetection.mockRejectedValueOnce(new Error('no signal'));
    tasks.actions(ID).retry?.();
    expect(retryDetection).toHaveBeenCalledWith(queryClient, { id: 'job', wallUuid: 'wall', versionId: 'photo' });
    await vi.waitFor(() => expect(only()?.state).toEqual({ ...FAILED, reason: boards('sprayDetection.connection') }));
    expect(report).toHaveBeenCalledOnce();
  });
});
