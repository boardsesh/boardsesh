import type { TFunction } from 'i18next';
import { VideoLibraryError } from '../../../modules/video-intake/src/library-contract';
import type { Attempt } from '../../lib/attempts/types';

/** Why a video in the climber's photos didn't open, for a screen with only a line for it. */
export function linkedProblem(
  failure: unknown,
  t: TFunction<'video'>,
  { link }: Partial<Pick<Attempt, 'link'>> = {},
): string | null {
  if (!(failure instanceof VideoLibraryError)) {
    return null;
  }
  switch (failure.code) {
    case 'gone':
      return link === 'unmatched' ? t('linked.find') : t('linked.gone');
    case 'access':
      return t('linked.photosOff');
    case 'offline':
      return t('linked.offline');
    case 'full':
      return t('linked.full');
    default:
      return null;
  }
}
