import { memo, useCallback } from 'react';
import type { YearRecapPromo } from '../../lib/profile-summary/year-recap-promo';
import { ProfileInviteCard } from './ProfileInviteCard';
import { useProfileFormat } from './use-profile-format';

export type YearRecapCardProps = {
  promo: YearRecapPromo;
  onPlay: (year: number) => void;
  onImport: (boardType: string) => void;
  onDismiss: (year: number) => void;
};

/**
 * December and January's card for the year that just ran: "Your 2026 on the wall" with its sends
 * and days and a way into the story, or, for a year too thin for one, a way to bring the logbook
 * over from the climber's other apps ("isn't here yet" when the year has no sends at all). Either
 * closes for the year.
 */
export const YearRecapCard = memo(function YearRecapCard({ promo, onPlay, onImport, onDismiss }: YearRecapCardProps) {
  const { t, count } = useProfileFormat();
  const { year } = promo;
  const dismiss = useCallback(() => onDismiss(year), [onDismiss, year]);
  const play = useCallback(() => onPlay(year), [onPlay, year]);
  const boardType = promo.kind === 'import' ? promo.boardType : null;
  const bringOver = useCallback(() => {
    if (boardType) {
      onImport(boardType);
    }
  }, [onImport, boardType]);

  if (promo.kind === 'import') {
    return (
      <ProfileInviteCard
        icon="tray.arrow.down"
        title={
          promo.sends === 0
            ? t('mobile.profileSummary.yearRecap.emptyTitle', { year })
            : t('mobile.profileSummary.yearRecap.thinTitle', { year })
        }
        body={t('mobile.profileSummary.yearRecap.thinBody')}
        actionLabel={t('mobile.profileSummary.yearRecap.importAction')}
        onAction={bringOver}
        dismissLabel={t('mobile.profileSummary.yearRecap.dismiss')}
        onDismiss={dismiss}
      />
    );
  }
  return (
    <ProfileInviteCard
      icon="calendar"
      title={t('mobile.profileSummary.yearRecap.promoTitle', { year })}
      body={t('mobile.profileSummary.yearRecap.promoBody', {
        sends: count('sends', promo.sends),
        days: count('days', promo.climbingDays),
      })}
      actionLabel={t('mobile.profileSummary.yearRecap.promoAction')}
      onAction={play}
      dismissLabel={t('mobile.profileSummary.yearRecap.dismiss')}
      onDismiss={dismiss}
    />
  );
});
