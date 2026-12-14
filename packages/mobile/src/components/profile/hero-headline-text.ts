import type { TFunction } from 'i18next';
import type { HeroTemplateKey } from './hero-headline';

/**
 * The translated hero sentence for a template key, with its values filled in. One literal key per
 * case, so the catalog scan sees each of them (a computed key hides it from the orphan check).
 */
export function headlineTemplate(key: HeroTemplateKey, t: TFunction, values: Record<string, string>): string {
  switch (key) {
    case 'hero.self.month':
      return t('mobile.profileSummary.hero.self.month', values);
    case 'hero.self.year':
      return t('mobile.profileSummary.hero.self.year', values);
    case 'hero.self.allTime':
      return t('mobile.profileSummary.hero.self.allTime', values);
    case 'hero.self.soFar':
      return t('mobile.profileSummary.hero.self.soFar', values);
    case 'hero.self.none':
      return t('mobile.profileSummary.hero.self.none', values);
    case 'hero.other.month':
      return t('mobile.profileSummary.hero.other.month', values);
    case 'hero.other.year':
      return t('mobile.profileSummary.hero.other.year', values);
    case 'hero.other.allTime':
      return t('mobile.profileSummary.hero.other.allTime', values);
    case 'hero.other.soFar':
      return t('mobile.profileSummary.hero.other.soFar', values);
    case 'hero.other.none':
      return t('mobile.profileSummary.hero.other.none', values);
  }
}
