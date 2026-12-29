import type { Words } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';

// The words of the tasks the server works on: which key says what, and the key as a sentence. Apart from the titles the
// keys are the ones their own screens use, so both say the same.

const wordsIn =
  (namespace: string) =>
  (key: string, params?: Words['params']): Words => ({ namespace, key, ...(params && { params }) });

export const commonWords = wordsIn('common');
export const settingsWords = wordsIn('settings');
export const boardsWords = wordsIn('boards');
export const videoWords = wordsIn('video');

/** Null for words of another kind of task, or of an older version of the app. */
export function serverJobWords(
  t: TFunction<['common', 'settings', 'boards']>,
  { namespace, key, params }: Words,
): string | null {
  switch (`${namespace}:${key}`) {
    case 'common:longTasks.logbookImport':
      return t('longTasks.logbookImport', { board: String(params?.board ?? '') });
    case 'common:longTasks.findingHoldsOn':
      return t('longTasks.findingHoldsOn', { wall: String(params?.wall ?? '') });
    case 'common:longTasks.findingHolds':
      return t('longTasks.findingHolds');
    case 'common:longTasks.dataExport':
      return t('longTasks.dataExport', { board: String(params?.board ?? '') });
    case 'settings:importLogbook.status.queued':
      return t('settings:importLogbook.status.queued');
    case 'settings:importLogbook.status.copying':
      return t('settings:importLogbook.status.copying');
    case 'settings:importLogbook.status.done':
      return t('settings:importLogbook.status.done');
    case 'settings:importLogbook.status.doneCount':
      return t('settings:importLogbook.status.doneCount', { count: Number(params?.count ?? 0) });
    case 'settings:importLogbook.status.signInAgain':
      return t('settings:importLogbook.status.signInAgain');
    case 'settings:aurora.moonboard.logbookImport.ready.stopped':
      return t('settings:aurora.moonboard.logbookImport.ready.stopped');
    case 'settings:aurora.moonboard.logbookImport.errors.failed':
      return t('settings:aurora.moonboard.logbookImport.errors.failed');
    case 'settings:aurora.moonboard.logbookImport.inProgress.retrying':
      return t('settings:aurora.moonboard.logbookImport.inProgress.retrying');
    case 'settings:export.ready':
      return t('settings:export.ready');
    case 'settings:export.failed':
      return t('settings:export.failed');
    case 'settings:export.archiveInvalid':
      return t('settings:export.archiveInvalid');
    case 'settings:export.tooLarge':
      return t('settings:export.tooLarge');
    case 'boards:sprayImport.ready':
      return t('boards:sprayImport.ready');
    case 'boards:sprayDetection.queued':
      return t('boards:sprayDetection.queued');
    case 'boards:sprayDetection.retrying':
      return t('boards:sprayDetection.retrying');
    case 'boards:sprayDetection.connection':
      return t('boards:sprayDetection.connection');
    case 'boards:sprayDetection.failed':
      return t('boards:sprayDetection.failed');
    default:
      return null;
  }
}
