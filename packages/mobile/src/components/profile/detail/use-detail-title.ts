import { useTranslation } from 'react-i18next';
import type { ProfileDetailKind } from '../../../lib/profile-summary/detail-route';

/** The header title of a detail screen: the same word as its card's title on the Profile. */
export function useDetailTitle(kind: ProfileDetailKind | null): string {
  const { t } = useTranslation('you');
  switch (kind) {
    case 'grades':
      return t('mobile.profileSummary.grades.title');
    case 'climbing-days':
      return t('mobile.profileSummary.days.title');
    case 'months':
      return t('mobile.profileSummary.months.title');
    case 'top-sends':
      return t('mobile.profileSummary.topSends.title');
    case null:
      return t('mobile.profile.title');
  }
}
