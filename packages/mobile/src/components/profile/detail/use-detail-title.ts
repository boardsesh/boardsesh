import { useTranslation } from 'react-i18next';
import type { ProfileDetailKind } from '../../../lib/profile-summary/detail-route';
import { benchmarkTermOfBoard } from '../benchmarks/use-benchmark-text';

/**
 * The header title of a detail screen: the same word as its card's title on the Profile. Benchmarks
 * takes the board's word ("Verified" on Kilter) from `boardType`, the setup the card showed; the
 * screen retitles itself when another setup is picked.
 */
export function useDetailTitle(kind: ProfileDetailKind | null, boardType: string | null = null): string {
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
    case 'benchmarks':
      return benchmarkTermOfBoard(boardType) === 'verified'
        ? t('mobile.profileSummary.benchmarks.titleVerified')
        : t('mobile.profileSummary.benchmarks.titleBenchmark');
    case null:
      return t('mobile.profile.title');
  }
}
