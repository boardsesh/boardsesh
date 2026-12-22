import type { TFunction } from 'i18next';
import type { Translate } from '@boardsesh/gym-finder';

/**
 * The `gymFinder` catalog as the shared model's translator. `@boardsesh/gym-finder`
 * hands back copy refs (`row.runByGym`, `state.area` with a count) and never
 * English, so web and app render the same model with their own catalogs.
 *
 * Every key is `section.entry` (`copy-keys.test.ts` pins that), so the template
 * literal below is one statically readable `*.*` pattern for the orphan checker.
 */
export function gymFinderTranslate(t: TFunction<'gymFinder'>): Translate {
  return (key, params) => {
    const [section, entry] = key.split('.');
    return t(`${section}.${entry}`, params);
  };
}
