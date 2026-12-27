import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';

vi.mock('../../../lib/connectivity/metered', () => ({ isMeteredNow: async () => true }));

import type { Archive } from '../../../lib/attempts/use-archive';
import { LogNotSaved } from '../../../lib/video-post/log-not-saved';
import { choice } from '../../../lib/video-post/__tests__/approved-send';
import { phone, setup } from '../../../lib/video-post/__tests__/send-batch-harness';
import { fakeStorage } from '../../../lib/video-post/__tests__/fake-storage';
import { createPostJobs } from '../../../lib/video-post/post-jobs';
import type { SendToPost } from '../../../lib/video-post/send-batch';
import type { LogAudience } from '../audience';
import { sendJobs } from '../send-jobs';
import type { BatchLog } from '../use-batch-logs';
import { reactI18next } from './english';

const t = reactI18next.useTranslation('video').t as unknown as TFunction<'video'>;
/** The log as the server has it now. */
const logs = new Map<string, Partial<BatchLog> | null>();
const askLogs = vi.fn(async (about: readonly SendToPost[], _signal: AbortSignal) => {
  const said = about.flatMap(({ attempt: { id } }) => {
    const log = logs.get(id);
    return log === null ? [] : [[id, { audience: 'public', needsReview: false, ...log } as BatchLog] as const];
  });
  return new Map(said);
});
const mayFetch = vi.fn(async () => true);

/** Hands them over the way Post does. Nothing of the screen is left after that. */
function post(archive: Archive, sends: readonly SendToPost[], waitForWifi = false) {
  let made = 0;
  const jobs = createPostJobs({
    makeId: () => `post-${(made += 1)}`,
    report: vi.fn(),
    storage: fakeStorage(),
    isQueued: () => false,
    dropUncopied: () => {},
    session: () => 1,
  });
  jobs.add(sendJobs({ archive, sends, generation: 1, fetchPermission: () => mayFetch, waitForWifi, askLogs, t }));
  const left = () =>
    jobs
      .views()
      .map(({ climb, status }) => [climb.uuid, status.kind === 'failed' && 'words' in status && status.words]);
  const isDone = () =>
    vi.waitFor(() => expect(jobs.views().filter(({ status }) => status.kind === 'preparing')).toEqual([]));
  return { jobs, left, isDone };
}

beforeEach(() => {
  logs.clear();
  askLogs.mockClear();
  mayFetch.mockClear();
  phone.queue.mockReset();
  phone.queue.mockImplementation(async ({ id }: { id: string }) => id);
});
afterEach(() => void vi.restoreAllMocks());

describe('sends they said yes to', () => {
  it('all get into the queue on their own, under the ids they were shown with', async () => {
    const { batch, letGo } = setup();
    const { left, isDone } = post(batch.archive, batch.selected);
    expect(left()).toEqual([
      ['climb-a', false],
      ['climb-b', false],
    ]);
    await isDone();
    expect(left()).toEqual([]);
    expect(phone.queue.mock.calls.map(([sent]) => [sent.id, sent.climb.uuid, sent.waitForWifi])).toEqual([
      ['post-1', 'climb-a', false],
      ['post-2', 'climb-b', false],
    ]);
    // Its file is held for as long as each is at work, and once more while it is cut.
    expect(letGo).toHaveBeenCalledTimes(4);
    // One look through all they posted, for both.
    expect(phone.posts).toHaveBeenCalledTimes(1);
  });

  it('stay on the list with the reason when one can’t, and the others go up', async () => {
    const { batch, rows } = setup();
    rows.delete('a');
    const { left, isDone } = post(batch.archive, batch.selected);
    await isDone();
    expect(left()).toEqual([['climb-a', t('sendBatch.skipped')]]);
    expect(phone.queue).toHaveBeenCalledTimes(1);
  });

  it('are not posted on a log that is gone, and that can’t be tried again', async () => {
    const { batch } = setup();
    logs.set('a', { needsReview: true });
    logs.set('b', null);
    const { jobs, left, isDone } = post(batch.archive, batch.selected);
    await isDone();
    const words = t('sendBatch.logChanged');
    expect(left()).toEqual([
      ['climb-a', words],
      ['climb-b', words],
    ]);
    expect(jobs.tryAgain('post-1')).toBeNull();
    expect(phone.queue).not.toHaveBeenCalled();
  });

  it.each<[LogAudience, LogAudience, boolean]>([
    ['public', 'unknown', true],
    ['only_me', 'only_me', true],
    ['followers', 'only_me', true],
    ['followers', 'public', false],
    ['only_me', 'followers', false],
    ['followers', 'unknown', false],
    ['unknown', 'public', false],
  ])('approved for %s and now on a log for %s: posted %s', async (approved, now, isPosted) => {
    const { batch } = setup();
    logs.set('a', { audience: now });
    const { isDone } = post(batch.archive, [choice('a', { audience: approved })]);
    await isDone();
    expect(phone.queue).toHaveBeenCalledTimes(isPosted ? 1 : 0);
  });

  it('can go again after there was no signal, and after their log was not saved, in its own words', async () => {
    const { batch } = setup();
    phone.posts.mockRejectedValueOnce(new Error('offline'));
    const settle = vi.fn().mockRejectedValueOnce(new LogNotSaved('No signal for the log.'));
    const [first, second] = [choice('a'), choice('b', { uuid: null, settle })];
    const { jobs, left, isDone } = post(batch.archive, [first, second]);
    await isDone();
    expect(left()).toEqual([
      ['climb-a', t('sendBatch.offline')],
      ['climb-b', 'No signal for the log.'],
    ]);
    settle.mockResolvedValue({ uuid: 'log-b', audience: 'public', target: second.log.target });
    jobs.tryAgain('post-1');
    jobs.tryAgain('post-2');
    await isDone();
    expect(left()).toEqual([]);
  });

  it('let go of the files here when one fails, and hold them again for another try', async () => {
    const { batch, letGo } = setup();
    phone.queue.mockRejectedValueOnce(new Error('disk'));
    const { jobs, left, isDone } = post(batch.archive, [choice('a')]);
    await isDone();
    expect([left().length, letGo.mock.calls.length]).toEqual([1, 2]);
    jobs.tryAgain('post-1');
    await isDone();
    expect([left().length, letGo.mock.calls.length, phone.posts.mock.calls.length]).toEqual([0, 4, 2]);
  });

  it('are logged once, however often the video has to be tried', async () => {
    const { batch } = setup();
    const { target } = choice('a').log;
    const settle = vi.fn(async () => ({ uuid: 'log-a', audience: 'public' as const, target }));
    phone.queue.mockRejectedValueOnce(new Error('disk'));
    const { jobs, left, isDone } = post(batch.archive, [choice('a', { uuid: null, settle })], true);
    await isDone();
    expect(left()).toHaveLength(1);
    jobs.tryAgain('post-1');
    await isDone();
    expect(left()).toEqual([]);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(phone.queue.mock.calls.map(([sent]) => [sent.logUuid, sent.waitForWifi])).toEqual([
      ['log-a', true],
      ['log-a', true],
    ]);
  });
});
