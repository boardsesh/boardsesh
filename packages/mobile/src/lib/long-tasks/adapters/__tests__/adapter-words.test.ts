import type { TFunction } from 'i18next';
import { expect, it } from 'vitest';
import catalog from '../../../../../../shared/i18n/locales/en-US/video.json';
import type { PostFailure } from '../../../video-post/video-post';
import { POST_FAILURES } from '../../../video-post/video-post';
import { importFailure } from '../../../attempts/import-failure';
import { intakeProblems } from '../../../attempts/import-job-state';
import { cloudDownloadWords, cloudWords } from '../cloud-download-words';
import { endingScanWords } from '../ending-scan-words';
import { importFailedWords, importWords, videoImportWords } from '../video-import-words';
import { failedWords, videoPostWords, videoWords } from '../video-post-words';

const read = (path: string): unknown =>
  path.split('.').reduce<unknown>((at, name) => (at ? Reflect.get(at, name) : undefined), catalog);
/** The English catalogue as it is: undefined for a key that isn't in it. */
const t = ((key: string, params?: { count: number }) =>
  read(params ? `${key}_${params.count === 1 ? 'one' : 'other'}` : key)) as unknown as TFunction<'video'>;

it.each(POST_FAILURES)('has a sentence for %s', (reason: PostFailure) => {
  const words = failedWords([{ kind: 'failed', reason, canTryAgain: true }]);
  expect(videoPostWords(t, words)).toEqual(expect.any(String));
});

it.each([true, false])('has a sentence for one that never got into the queue (try again: %s)', (canTryAgain) => {
  const words = failedWords([{ kind: 'failed', reason: 'not-queued', words: 'not kept', canTryAgain }]);
  expect(JSON.stringify(words)).not.toContain('not kept');
  expect(videoPostWords(t, words)).toEqual(expect.any(String));
});

it('has the other words of both tasks, and none for a key it does not know', () => {
  for (const key of ['postingNow.title', 'postingNow.toast', 'postingNow.failed', 'storage.removeTitle']) {
    expect(videoPostWords(t, videoWords(key, { count: 2 }))).toContain('{{count}}');
  }
  expect(videoPostWords(t, videoWords('sent.preparingAway'))).toEqual(expect.any(String));
  expect(endingScanWords(t, videoWords('bulk.cardTitle'))).toEqual(expect.any(String));
  for (const key of ['bulk.noticeChecked', 'bulk.watchSends']) {
    expect(endingScanWords(t, videoWords(key, { count: 2 }))).toContain('{{count}}');
  }
  expect(videoPostWords(t, videoWords('gone.key'))).toBeNull();
  expect(endingScanWords(t, videoWords('gone.key'))).toBeNull();
});

it.each([...intakeProblems, 'damaged' as const])('has a sentence for an import that ended with %s', (problem) => {
  const failure = importFailure([{ problem }, { problem }]);
  expect(failure && videoImportWords(t, importFailedWords(failure))).toEqual(expect.any(String));
});

it('has the other words of an import and of iCloud', () => {
  for (const key of ['title', 'imported', 'repeats']) {
    expect(videoImportWords(t, importWords(key, 2))).toContain('{{count}}');
  }
  for (const key of ['waiting', 'copying']) {
    expect(videoImportWords(t, importWords(key))).toEqual(expect.any(String));
  }
  for (const key of ['started', 'failed', 'finished']) {
    expect(cloudDownloadWords(t, cloudWords(key, 2))).toContain('{{count}}');
  }
  for (const key of ['gettingSome', 'full']) {
    expect(cloudDownloadWords(t, cloudWords(key))).toEqual(expect.any(String));
  }
  expect(videoImportWords(t, cloudWords('full'))).toBeNull();
  expect(cloudDownloadWords(t, importWords('full'))).toBeNull();
});
