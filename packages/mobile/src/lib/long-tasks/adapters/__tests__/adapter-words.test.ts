import { createInstance, type TFunction } from 'i18next';
import { expect, it } from 'vitest';
import catalog from '../../../../../../shared/i18n/locales/en-US/video.json';
import type { PostFailure } from '../../../video-post/video-post';
import { POST_FAILURES } from '../../../video-post/video-post';
import { importFailure } from '../../../attempts/import-failure';
import { intakeProblems } from '../../../attempts/import-job-state';
import { cloudDownloadWords, cloudWords } from '../cloud-download-words';
import { endingScanWords } from '../ending-scan-words';
import { importRunWords, leftOverWords, runWords } from '../import-run-words';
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

it('has the words of a whole import, in one or two sentences', () => {
  const says = (words: Parameters<typeof importRunWords>[1]) => importRunWords(t, words);
  for (const key of ['getting', 'bringing', 'matching', 'checking', 'working', 'stoppedNone']) {
    expect(says(runWords(key))).toEqual(expect.any(String));
  }
  for (const key of [
    'onClimbs',
    'needLookAlone',
    'leftOut',
    'question',
    'readyNeedLook',
    'readyQuestion',
    'readyLeftOut',
  ]) {
    expect(says(runWords(key, { count: 2 }))).toContain('{{count}}');
  }
  expect(says(runWords('stoppedAt', { done: 5, count: 12 }))).toMatch(/\{\{done\}\}.*\{\{count\}\}/);
  // Keys that have no plural form, though they have numbers.
  const plain = ((key: string, params: object) => `${String(read(key))} ${JSON.stringify(params)}`) as never;
  for (const key of ['bringingCount', 'cloudCount', 'checkingCount']) {
    expect(importRunWords(plain, runWords(key, { done: 3, total: 12 }))).toMatch(
      /\{\{done\}\}.*\{\{total\}\}.* \{"done":3/,
    );
  }
  expect(leftOverWords(0, 'needLook', 3)).toEqual(runWords('needLookAlone', { count: 3 }));
  expect(says(importWords('title', 2))).toBeNull();
});

it.each(['en-US', 'es', 'fr', 'de', 'it', 'zh-CN'])(
  'needs nothing but the key and its params in %s',
  async (language) => {
    const video = (await import(`../../../../../../shared/i18n/locales/${language}/video.json`)).default as object;
    const real = createInstance();
    await real.init({ lng: language, resources: { [language]: { video } }, defaultNS: 'video' });
    for (const left of ['needLook', 'question', 'leftOut'] as const) {
      for (const [ready, count] of [
        [0, 1],
        [0, 3],
        [1, 1],
        [1, 3],
        [9, 1],
        [9, 3],
      ]) {
        const { namespace, key, params } = leftOverWords(ready, left, count);
        const said = real.t(`${namespace}:${key}`, params ?? {});
        expect(said).not.toContain('{{');
        expect(said).not.toContain('bulk.run');
        expect(importRunWords(real.getFixedT(language, 'video') as never, { namespace, key, params })).toBe(said);
      }
    }
    const { key, params } = leftOverWords(9, 'needLook', 3);
    expect(real.t(key, params ?? {})).toMatch(/9.*3/);
  },
);
