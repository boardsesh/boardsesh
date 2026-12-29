import type { Words } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import { expect, it } from 'vitest';
import boards from '../../../../../../shared/i18n/locales/en-US/boards.json';
import common from '../../../../../../shared/i18n/locales/en-US/common.json';
import settings from '../../../../../../shared/i18n/locales/en-US/settings.json';
import { boardsWords, commonWords, serverJobWords, settingsWords } from '../server-job-words';

const catalogs = { common, settings, boards };
/** The English catalogues as they are: undefined for a key that isn't in them. */
const t = ((fullKey: string, params?: { count?: number }) => {
  const [namespace, key] = fullKey.includes(':') ? fullKey.split(':') : ['common', fullKey];
  const path = params?.count === undefined ? key : `${key}_${params.count === 1 ? 'one' : 'other'}`;
  return path
    ?.split('.')
    .reduce<unknown>((at, name) => (at ? Reflect.get(at, name) : undefined), Reflect.get(catalogs, namespace ?? ''));
}) as unknown as TFunction<['common', 'settings', 'boards']>;

const ALL: Words[] = [
  commonWords('longTasks.logbookImport', { board: 'Kilter' }),
  commonWords('longTasks.findingHoldsOn', { wall: 'Garage' }),
  commonWords('longTasks.findingHolds'),
  commonWords('longTasks.dataExport', { board: 'Kilter' }),
  settingsWords('importLogbook.status.queued'),
  settingsWords('importLogbook.status.copying'),
  settingsWords('importLogbook.status.done'),
  settingsWords('importLogbook.status.doneCount', { count: 2 }),
  settingsWords('importLogbook.status.signInAgain'),
  settingsWords('aurora.moonboard.logbookImport.ready.stopped'),
  settingsWords('aurora.moonboard.logbookImport.errors.failed'),
  settingsWords('aurora.moonboard.logbookImport.inProgress.retrying'),
  settingsWords('export.ready'),
  settingsWords('export.failed'),
  settingsWords('export.archiveInvalid'),
  settingsWords('export.tooLarge'),
  boardsWords('sprayImport.ready'),
  boardsWords('sprayDetection.queued'),
  boardsWords('sprayDetection.retrying'),
  boardsWords('sprayDetection.connection'),
  boardsWords('sprayDetection.failed'),
];

it.each(ALL)('has a sentence for $namespace:$key', (words) => {
  expect(serverJobWords(t, words)).toEqual(expect.any(String));
});

it('has none for a key it does not know', () => {
  expect(serverJobWords(t, commonWords('gone.key'))).toBeNull();
});
