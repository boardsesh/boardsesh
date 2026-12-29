import type { ScopeDownloadProgress } from '@boardsesh/offline-sync';
import type { Words } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import type { DownloadNoticeWords } from '../../../notifications/download-done-notice';
import { boardsWords, commonWords } from './server-job-words';

// The words of a board on its way to the phone. Apart from the title they are the ones the pill and My Boards use, so
// all of them say the same.

/** Null for a board nobody can name. */
export const downloadTitle = (board: string | null): Words =>
  board === null ? commonWords('longTasks.boardDownloadUnnamed') : commonWords('longTasks.boardDownload', { board });

const PHASE_KEYS: Readonly<Record<ScopeDownloadProgress['phase'], string>> = {
  preparing: 'mobile.offline.bootstrapPreparing',
  downloading: 'mobile.offline.bootstrapping',
  unpacking: 'mobile.offline.bootstrapImporting',
  grades: 'mobile.offline.bootstrapGrades',
  finishing: 'mobile.offline.finalizing',
};
export const phaseWords = (phase: ScopeDownloadProgress['phase']): Words => boardsWords(PHASE_KEYS[phase]);

export const WAITING_WORDS = boardsWords('mobile.offline.pill.waiting');
export const WIFI_WORDS = boardsWords('mobile.offline.waitingForWifi');
export const FAILED_WORDS = boardsWords('mobile.offline.pill.failed');
export const DONE_WORDS = boardsWords('mobile.offline.available');

/** What the phone says once a board is on it, to a climber who is not in the app. */
export const downloadNoticeWords = (t: TFunction<'common'>, board: string | null): DownloadNoticeWords => ({
  title: t('longTasks.boardDownloaded'),
  ...(board === null ? {} : { body: t('longTasks.boardDownloadedNamed', { board }) }),
});

/** Null for words of another kind of task, or of an older version of the app. */
export function boardDownloadWords(
  t: TFunction<['video', 'common', 'boards']>,
  { namespace, key, params }: Words,
): string | null {
  switch (`${namespace}:${key}`) {
    case 'common:longTasks.boardDownload':
      return t('common:longTasks.boardDownload', { board: String(params?.board ?? '') });
    case 'common:longTasks.boardDownloadUnnamed':
      return t('common:longTasks.boardDownloadUnnamed');
    case 'boards:mobile.offline.bootstrapPreparing':
      return t('boards:mobile.offline.bootstrapPreparing');
    case 'boards:mobile.offline.bootstrapping':
      return t('boards:mobile.offline.bootstrapping');
    case 'boards:mobile.offline.bootstrapImporting':
      return t('boards:mobile.offline.bootstrapImporting');
    case 'boards:mobile.offline.bootstrapGrades':
      return t('boards:mobile.offline.bootstrapGrades');
    case 'boards:mobile.offline.finalizing':
      return t('boards:mobile.offline.finalizing');
    case 'boards:mobile.offline.pill.waiting':
      return t('boards:mobile.offline.pill.waiting');
    case 'boards:mobile.offline.waitingForWifi':
      return t('boards:mobile.offline.waitingForWifi');
    case 'boards:mobile.offline.pill.failed':
      return t('boards:mobile.offline.pill.failed');
    case 'boards:mobile.offline.available':
      return t('boards:mobile.offline.available');
    default:
      return null;
  }
}
