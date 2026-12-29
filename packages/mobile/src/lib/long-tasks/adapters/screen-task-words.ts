import type { Words } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';

/** The words of the work that lives in its screen (`screen-task.ts`). Null for words of another kind. */
export function screenTaskWords(
  t: TFunction<['common', 'settings', 'boards', 'video']>,
  { namespace, key, params }: Words,
): string | null {
  switch (`${namespace}:${key}`) {
    case 'common:longTasks.compareExport':
      return t('longTasks.compareExport');
    case 'common:longTasks.reelExport':
      return t('longTasks.reelExport');
    case 'common:longTasks.findingTries':
      return t('longTasks.findingTries');
    case 'common:longTasks.addingClips':
      return t('longTasks.addingClips');
    case 'common:longTasks.photoUpload':
      return t('longTasks.photoUpload');
    case 'video:turns.failed':
      return t('video:turns.failed');
    case 'video:turns.cooling':
      return t('video:turns.cooling');
    case 'boards:sprayWizard.upload.failed':
      return t('boards:sprayWizard.upload.failed');
    case 'settings:aurora.mobile.importFailed':
      return t('settings:aurora.mobile.importFailed');
    case 'settings:importLogbook.file.completeBody':
      return t('settings:importLogbook.file.completeBody', { count: Number(params?.count ?? 0) });
    case 'settings:importLogbook.file.partial':
      return t('settings:importLogbook.file.partial');
    case 'settings:aurora.import.steps.climbs':
      return t('settings:aurora.import.steps.climbs');
    case 'settings:aurora.import.steps.resolving':
      return t('settings:aurora.import.steps.resolving');
    case 'settings:aurora.import.steps.dedup':
      return t('settings:aurora.import.steps.dedup');
    case 'settings:aurora.import.steps.ascents':
      return t('settings:aurora.import.steps.ascents');
    case 'settings:aurora.import.steps.attempts':
      return t('settings:aurora.import.steps.attempts');
    case 'settings:aurora.import.steps.circuits':
      return t('settings:aurora.import.steps.circuits');
    default:
      return null;
  }
}
