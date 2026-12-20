import type { TFunction } from 'i18next';
import type { HeroCaptionKey, HeroTemplateKey } from './hero-headline';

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
    case 'hero.self.none':
      return t('mobile.profileSummary.hero.self.none', values);
    case 'hero.other.month':
      return t('mobile.profileSummary.hero.other.month', values);
    case 'hero.other.year':
      return t('mobile.profileSummary.hero.other.year', values);
    case 'hero.other.allTime':
      return t('mobile.profileSummary.hero.other.allTime', values);
    case 'hero.other.none':
      return t('mobile.profileSummary.hero.other.none', values);
  }
}

/** The caption over a fallen-back page's sentence; `values.period` is the month or year with no send. */
export function headlineCaption(key: HeroCaptionKey, t: TFunction, values: Record<string, string>): string {
  switch (key) {
    case 'hero.self.emptyPeriod':
      return t('mobile.profileSummary.hero.self.emptyPeriod', values);
    case 'hero.self.emptyPastPeriod':
      return t('mobile.profileSummary.hero.self.emptyPastPeriod', values);
    case 'hero.other.emptyPeriod':
      return t('mobile.profileSummary.hero.other.emptyPeriod', values);
    case 'hero.other.emptyPastPeriod':
      return t('mobile.profileSummary.hero.other.emptyPastPeriod', values);
  }
}
