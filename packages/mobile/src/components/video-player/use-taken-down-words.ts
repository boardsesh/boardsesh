import { useTranslation } from 'react-i18next';
import { deleteDay } from '../../lib/climb-videos/delete-day';
import type { TakenDown } from '../../lib/climb-videos/shown-video';
import type { ClimbVideoRemovedReason } from '../../lib/video-post/climb-video-requests';

export type TakenDownWords = {
  title: string;
  /** Why. Never who said so, and never which report while we are still checking. */
  why: string;
  /** What happens to it now. */
  next: string;
  canAsk: boolean;
};

/** Everything its climber is told about a video that is off the climb. */
export function useTakenDownWords({ because, until, appeal }: TakenDown): TakenDownWords {
  const { t, i18n } = useTranslation('video');
  const reasons: Record<Exclude<ClimbVideoRemovedReason, 'CHECKING'>, string> = {
    DID_NOT_AGREE: t('takenDown.didNotAgree'),
    ABUSE: t('takenDown.abuse'),
    CHILD_OR_PRIVATE: t('takenDown.childOrPrivate'),
    NOT_THEIRS: t('takenDown.notTheirs'),
    NOT_THE_CLIMB: t('takenDown.notTheClimb'),
    OTHER: t('takenDown.other'),
    WALL_OWNER: t('takenDown.wallOwner'),
  };
  if (because === 'CHECKING') {
    return {
      title: t('takenDown.checkingTitle'),
      why: t('takenDown.checking'),
      next: t('takenDown.onlyYou'),
      canAsk: false,
    };
  }
  const day = until === null ? null : deleteDay(until, i18n.language, Date.now());
  const next = () => {
    if (appeal === 'WAITING') {
      return t('takenDown.waiting');
    }
    const left = day === null ? t('takenDown.deletingSoon') : t('takenDown.until', { day });
    return appeal === 'DECLINED' ? `${t('takenDown.declined')} ${left}` : left;
  };
  // A server that is newer than this app can have a reason of its own.
  return {
    title: t('takenDown.title'),
    why: reasons[because] ?? reasons.OTHER,
    next: next(),
    canAsk: appeal === 'AVAILABLE',
  };
}
