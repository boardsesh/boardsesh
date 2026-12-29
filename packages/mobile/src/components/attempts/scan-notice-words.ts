import type { TFunction } from 'i18next';
import type { ScanEnd } from '../../lib/attempts/scan-run';
import type { ScanNoticeWords } from '../../notifications/scan-done-notice';

/** What the phone says once every video was checked, to a climber who is not in the app. */
export const scanNoticeWords = (t: TFunction<'video'>, { checked, likely }: ScanEnd): ScanNoticeWords => ({
  title: t('bulk.noticeChecked', { count: checked }),
  ...(likely > 0 ? { body: t('bulk.watchSends', { count: likely }) } : {}),
});
