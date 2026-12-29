// What the work that lives in its screen says to the registry, kind by kind.
import type { TFunction } from 'i18next';
import { describe, expect, it, vi } from 'vitest';
import type { Words } from '@boardsesh/long-tasks';
import boards from '../../../../../../shared/i18n/locales/en-US/boards.json';
import common from '../../../../../../shared/i18n/locales/en-US/common.json';
import settings from '../../../../../../shared/i18n/locales/en-US/settings.json';
import video from '../../../../../../shared/i18n/locales/en-US/video.json';
import type { ScreenTask } from '../../screen-task';
import { LOCAL_NATURE } from '../../background/local-nature';
import { compareExportTask } from '../compare-export';
import { fileImportTask, type FileImport, type ImportStep } from '../file-logbook-import';
import { turnBatchTask, turnCopyTask, turnScanTask, type TurnScanWork } from '../find-tries';
import { reelExportTask } from '../reel-export';
import { screenTaskWords } from '../screen-task-words';
import { serverJobWords } from '../server-job-words';
import { photoUploadTask, type PhotoUpload } from '../spray-photo-upload';

const catalogs = { boards, common, settings, video };
const t = ((key: string, params?: { count?: number }) => {
  const [namespace, path] = key.includes(':') ? key.split(':') : ['common', key];
  const numbered = params?.count === 1 ? '_one' : '_other';
  const plural = params?.count === undefined ? '' : numbered;
  return `${path}${plural}`
    .split('.')
    .reduce<unknown>((at, name) => (at ? Reflect.get(at, name) : undefined), catalogs[namespace as 'common']);
}) as unknown as TFunction<['common', 'settings', 'boards', 'video']>;
const says = (words: Words) => serverJobWords(t as never, words) ?? screenTaskWords(t, words);

/** Every sentence of it is in the catalogue. */
const spoken = ({ title, subtitle, state }: ScreenTask) => {
  const all = [title, subtitle, state.is === 'failed' && state.reason, state.is === 'done' && state.result];
  return all.flatMap((words) => (words ? [says(words)] : []));
};
const offers = ({ actions }: ScreenTask) => Object.keys(actions ?? {});
const act = vi.fn();

describe('the video of a comparison', () => {
  const made = { owner: 'alex', id: 'pair', go: 2, percent: 64, isMade: false, stop: act };

  it('is one percent with Stop while it is made', () => {
    const task = compareExportTask(made);
    expect(task).toMatchObject({
      kind: 'compare-export',
      run: 'pair:2',
      owner: 'alex',
      progress: { type: 'fraction', fraction: 0.64 },
      state: { is: 'running' },
      home: { path: '/compare', params: { id: 'pair' } },
    });
    expect([offers(task), spoken(task)]).toEqual([['stop'], ['Making your video']]);
  });

  it('is done with nothing to stop once the file is there', () => {
    const task = compareExportTask({ ...made, percent: 100, isMade: true });
    expect([task.state, offers(task)]).toEqual([{ is: 'done' }, []]);
  });
});

describe('the copy for Instagram', () => {
  it('is one percent with Stop, and no tap, because its page opens in several places', () => {
    const task = reelExportTask({ run: '1', percent: 42, isMade: false, stop: act });
    expect(task).toMatchObject({ progress: { type: 'fraction', fraction: 0.42 }, home: { path: '' } });
    expect([offers(task), spoken(task)]).toEqual([['stop'], ['Making your Instagram video']]);
    expect(reelExportTask({ run: '1', percent: 100, isMade: true, stop: act }).state).toEqual({ is: 'done' });
  });
});

describe('finding tries', () => {
  const scan = (now: TurnScanWork['now']) =>
    turnScanTask({ owner: 'alex', clipId: 'long', now, stop: act, retry: act });

  it.each([
    ['reading', 'running', ['stop']],
    ['read', 'done', []],
    ['failed', 'failed', ['retry']],
    ['cooling', 'failed', ['retry']],
  ] as const)('is %s: %s, with %j', (now, state, actions) => {
    const task = scan(now);
    expect([task.run, task.state.is, offers(task)]).toEqual(['long', state, actions]);
    // The model says nothing on its way.
    expect(task.progress).toEqual({ type: 'unknown' });
    expect(spoken(task).every((words) => typeof words === 'string')).toBe(true);
  });

  it('counts the clips that are added, and offers no "Stop check" for that', () => {
    const task = turnCopyTask({ owner: 'alex', clipId: 'long', added: 1, total: 3 });
    expect(task).toMatchObject({ run: 'long:clips', progress: { type: 'units', done: 1, total: 3 } });
    expect([task.state.is, offers(task), spoken(task)]).toEqual(['running', [], ['Adding your clips']]);
    expect(turnCopyTask({ owner: 'alex', clipId: 'long', added: 3, total: 3 }).state.is).toBe('done');
  });

  it('counts the videos of a pass over several, and is there only while there is something to say', () => {
    const pass = { owner: 'alex', isCooling: false, stop: act, start: act };
    const running = turnBatchTask({ ...pass, progress: { checked: 1, total: 4 } });
    expect(running).toMatchObject({ progress: { done: 1, total: 4 }, state: { is: 'running' } });
    expect(running && offers(running)).toEqual(['stop']);
    const hot = turnBatchTask({ ...pass, progress: null, isCooling: true });
    expect(hot && [hot.state.is, offers(hot)]).toEqual(['failed', ['retry']]);
    expect(turnBatchTask({ ...pass, progress: null })).toBeNull();
  });
});

describe('an export file into the logbook', () => {
  const task = (now: FileImport['now']) => fileImportTask({ brand: 'kilter', path: '/import-logbook', now });
  const steps: ImportStep[] = ['climbs', 'resolving', 'dedup', 'ascents', 'attempts', 'circuits'];

  it.each(steps)('says the step %s, without a number', (step) => {
    const now = task({ is: 'importing', step });
    expect(now.progress).toEqual({ type: 'unknown' });
    expect([spoken(now).length, spoken(now).every((words) => typeof words === 'string')]).toEqual([2, true]);
    // Nothing can stop it.
    expect(offers(now)).toEqual([]);
  });

  it('says how much came over, or that it was only a part', () => {
    expect(spoken(task({ is: 'complete', imported: 3, partial: false }))[1]).toContain('{{count}} items');
    expect(spoken(task({ is: 'complete', imported: 3, partial: true }))[1]).toContain('Some of it');
  });

  it('has no Try again after it failed: the file has to be picked again', () => {
    const failed = task({ is: 'failed' });
    expect(failed.state).toMatchObject({ is: 'failed', isRetryable: false });
    expect([offers(failed), typeof spoken(failed)[1]]).toEqual([[], 'string']);
  });
});

describe('the photo of a Spraywall', () => {
  const photo: PhotoUpload = { wallUuid: null, resetOfWallUuid: null, progress: null, now: 'running', retry: act };

  it('has a percent only where the phone has one, and no Stop', () => {
    expect(photoUploadTask(photo).progress).toEqual({ type: 'unknown' });
    const sending = photoUploadTask({ ...photo, progress: 0.4 });
    expect([sending.progress, offers(sending)]).toEqual([{ type: 'fraction', fraction: 0.4 }, []]);
    expect(spoken(sending)).toEqual(['Uploading your Spraywall photo']);
    expect(photoUploadTask({ ...photo, now: 'sent', progress: 1 }).state).toEqual({ is: 'done' });
  });

  it('offers Try again unless the no stays a no', () => {
    expect(offers(photoUploadTask({ ...photo, now: 'failed' }))).toEqual(['retry']);
    const final = photoUploadTask({ ...photo, now: 'failed', retry: null });
    expect([offers(final), final.state]).toMatchObject([[], { isRetryable: false }]);
    expect(typeof spoken(final)[1]).toBe('string');
  });

  it('leads to the wizard, on the wall that is there', () => {
    expect(photoUploadTask(photo).home).toEqual({ path: '/boards/spray/new', params: {} });
    expect(photoUploadTask({ ...photo, wallUuid: 'wall' }).home.params).toEqual({ wallUuid: 'wall' });
    expect(photoUploadTask({ ...photo, wallUuid: 'new', resetOfWallUuid: 'old' }).home.params).toEqual({
      resetOf: 'old',
    });
  });
});

it('knows which of them read or write video', () => {
  expect(LOCAL_NATURE).toEqual({ 'compare-export': 'media', 'reel-export': 'media', 'find-tries': 'media' });
});
