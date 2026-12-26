import type { TFunction } from 'i18next';
import { Platform } from 'react-native';
import {
  VideoLibraryError,
  type LibraryAccess,
  type LibraryErrorCode,
  type NoLinkReason,
} from '../../../modules/video-intake/src/library-contract';
import { troubleOf } from '../../lib/attempts/cant-play';
import type { Repaired } from '../../lib/attempts/links';
import type { Attempt } from '../../lib/attempts/types';

type Known = Partial<Pick<Attempt, 'link'>>;

export const troubleHere = (code: LibraryErrorCode, link: Known['link'], access: LibraryAccess) =>
  troubleOf(code, link, access, Platform.OS === 'android');

/** Why a video in the climber's photos didn't open, for a screen with only a line for it. */
export function linkedProblem(
  failure: unknown,
  t: TFunction<'video'>,
  access: LibraryAccess | null,
  { link }: Known = {},
): string | null {
  if (!(failure instanceof VideoLibraryError)) {
    return null;
  }
  switch (troubleHere(failure.code, link, access ?? 'all')) {
    case 'ask':
      return t('linked.ask');
    case 'settings':
      return t('linked.photosOff');
    case 'blocked':
      return t('linked.photosBlocked');
    case 'choose':
      return t('linked.needsAccess');
    case 'find':
      return t('linked.find');
    case 'gone':
      return t('linked.gone');
    case 'offline':
      return t('linked.offline');
    case 'full':
      return t('linked.full');
    default:
      return null;
  }
}

/** Why a video that was picked for one we have didn't become it. */
export function repairProblem(repaired: Exclude<Repaired, 'done'>, t: TFunction<'video'>): string {
  switch (repaired) {
    case 'taken':
      return t('linked.taken');
    case 'cloud':
      return t('linked.notOnPhone');
    case 'room':
      return t('linked.room');
    case 'unsupported':
      return t('linked.unsupported');
    case 'access':
      return t('linked.needsAccess');
    default:
      return t('linked.notFound');
  }
}

/** The same for many that were picked at once. */
export function findProblem(reason: NoLinkReason, t: TFunction<'video'>): string {
  switch (reason) {
    case 'cloud':
      return t('linked.manyNotOnPhone');
    case 'room':
      return t('linked.room');
    case 'unsupported':
      return t('linked.manyUnsupported');
    default:
      return t('linked.manyNeedAccess');
  }
}
