import { memo, useCallback } from 'react';
import type { YearRecapPromo } from '../../lib/profile-summary/year-recap-promo';
import { ProfileInviteCard } from './ProfileInviteCard';
import { useProfileFormat } from './use-profile-format';

export type YearRecapCardProps = {
  promo: YearRecapPromo;
  onPlay: (year: number) => void;
  /** Opens the logbook import on the board the promo names. */
  onImport: () => void;
  onDismiss: (year: number) => void;
};

/**
 * December and January's card for the year that just ran: "Your 2026 on the wall" with its sends
 * and days and a way into the story, or, for a year too thin for one, a way to bring the logbook
 * over from the climber's other apps ("isn't here yet" when the year has no sends at all). Either
 * closes for the year.
 */
export const YearRecapCard = memo(function YearRecapCard({ promo, onPlay, onImport, onDismiss }: YearRecapCardProps) {
  const { t } = useProfileFormat();
  const { year } = promo;
  const dismiss = useCallback(() => onDismiss(year), [onDismiss, year]);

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
        onAction={onImport}
        dismissLabel={t('mobile.profileSummary.yearRecap.dismiss')}
        onDismiss={dismiss}
      />
    );
  }
  return (
    <YearRecapPlayCard
      year={year}
      sends={promo.sends}
      climbingDays={promo.climbingDays}
      onPlay={onPlay}
      onDismiss={onDismiss}
    />
  );
});

export type YearRecapPlayCardProps = {
  year: number;
  sends: number;
  climbingDays: number;
  onPlay: (year: number) => void;
  onDismiss: (year: number) => void;
};

/**
 * The card for a year with a story, the same on the Profile and on Home: its sends and days on one
 * short line, so Play fits beside it and the card stays two lines tall.
 */
export const YearRecapPlayCard = memo(function YearRecapPlayCard({
  year,
  sends,
  climbingDays,
  onPlay,
  onDismiss,
}: YearRecapPlayCardProps) {
  const { t, count } = useProfileFormat();
  const play = useCallback(() => onPlay(year), [onPlay, year]);
  const dismiss = useCallback(() => onDismiss(year), [onDismiss, year]);
  return (
    <ProfileInviteCard
      icon="calendar"
      title={t('mobile.profileSummary.yearRecap.promoTitle', { year })}
      body={[count('sends', sends), count('days', climbingDays)].join(' · ')}
      actionLabel={t('mobile.profileSummary.yearRecap.promoAction')}
      onAction={play}
      dismissLabel={t('mobile.profileSummary.yearRecap.dismiss')}
      onDismiss={dismiss}
    />
  );
});
