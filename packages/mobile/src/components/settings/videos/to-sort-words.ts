import type { SettingsTranslate } from '../root/settings-pages';

/** What waits for the climber, in the words of the import. */
export const toSortWords = (t: SettingsTranslate, count: number) => t('video:bulk.run.needLookAlone', { count });
