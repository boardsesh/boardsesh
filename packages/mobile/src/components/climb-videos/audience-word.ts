import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import type { TFunction } from 'i18next';

/** Who can watch a video, when that is not everyone. Only ever known, and said, to its own climber. */
export function audienceWord(audience: PrivacyAudience | null, t: TFunction<'video'>): string | null {
  switch (audience) {
    case 'only_me':
      return t('log.onlyYou');
    case 'followers':
      return t('log.followers');
    default:
      return null;
  }
}
