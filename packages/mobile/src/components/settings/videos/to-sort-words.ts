import { isImportWizardOn } from '../../../lib/attempts/import-pipeline/flag';
import type { SettingsTranslate } from '../root/settings-pages';

/** What waits for the climber, in the words of the import that they have. */
export const toSortWords = (t: SettingsTranslate, count: number) =>
  isImportWizardOn() ? t('video:bulk.run.needLookAlone', { count }) : t('video:yours.toSort', { count });
