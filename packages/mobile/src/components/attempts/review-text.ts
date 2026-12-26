import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReviewClip } from '../../lib/attempts/review';
import type { ReviewGroup } from '../../lib/attempts/review-groups';
import type { AttemptProject } from '../../lib/attempts/types';
import { nowMs } from '../../lib/clock';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';

/** Clock times, days and climbs in words, the same on every screen of the review. */
export function useReviewText() {
  const { t, i18n } = useTranslation('video');
  const { language } = i18n;
  return useMemo(() => {
    const clock = getCachedDateTimeFormat(language, { hour: 'numeric', minute: '2-digit' });
    const date = getCachedDateTimeFormat(language, { weekday: 'long', day: 'numeric', month: 'long' });
    const today = new Date(nowMs());
    const isThisYear = (at: number) => new Date(at).getFullYear() === today.getFullYear();
    const isToday = (at: number) => new Date(at).toDateString() === today.toDateString();
    const dateInYear = getCachedDateTimeFormat(language, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const short = getCachedDateTimeFormat(language, { day: 'numeric', month: 'short' });
    const shortInYear = getCachedDateTimeFormat(language, { day: 'numeric', month: 'short', year: 'numeric' });
    const join = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ');
    const timeOf = ({ filmedMs }: Pick<ReviewClip, 'filmedMs'>) =>
      filmedMs === null ? t('bulk.unknown') : clock.format(filmedMs);
    /** Empty today, when the time says enough. */
    const dateOf = ({ filmedMs }: Pick<ReviewClip, 'filmedMs'>) => {
      if (filmedMs === null || isToday(filmedMs)) {
        return undefined;
      }
      return (isThisYear(filmedMs) ? short : shortInYear).format(filmedMs);
    };
    const evidence = ({ loggedAt, litAt }: Pick<ReviewGroup, 'loggedAt' | 'litAt'>) => {
      if (loggedAt) {
        return t('bulk.logged', { time: clock.format(loggedAt) });
      }
      return litAt ? t('bulk.wall', { time: clock.format(litAt) }) : undefined;
    };
    return {
      join,
      timeOf,
      dateOf,
      isToday,
      /** The time, and the date unless it was today. */
      whenOf: (clip: Pick<ReviewClip, 'filmedMs'>) => join(dateOf(clip), timeOf(clip)),
      evidence,
      clock: (at: number) => clock.format(at),
      day: (at: number | null) => (at === null ? t('bulk.unknown') : (isThisYear(at) ? date : dateInYear).format(at)),
      angleOf: ({ angle, isMirror }: AttemptProject) =>
        join(t('compare.angle', { angle }), isMirror && t('attempts.mirror')),
      boardOf: ({ boardName, layoutId, angle, isMirror }: AttemptProject) =>
        join(
          t('share.board', { board: getLayoutDisplayName(boardName, layoutId), angle }),
          isMirror && t('attempts.mirror'),
        ),
      /** When a few videos were filmed, for a pile without a climb. */
      span: (clips: readonly Pick<ReviewClip, 'filmedMs'>[]) => {
        const first = clips[0];
        const last = clips.at(-1);
        const [from, until] = [first && timeOf(first), last && timeOf(last)];
        return from === until ? from : `${from} – ${until}`;
      },
    };
  }, [language, t]);
}
