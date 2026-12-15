import { SHARED_EVENTS } from '@boardsesh/analytics';
import { createLocalCalendar } from '@boardsesh/profile-stats';
import { useCallback, useMemo } from 'react';
import { useHasBeenFocused } from '../../hooks/use-has-been-focused';
import { useToday } from '../../hooks/use-today';
import { track } from '../../lib/analytics';
import { nowMs } from '../../lib/clock';
import { HIDDEN_NOTICE, WAITING_NOTICE, type HomeNoticeDecision } from '../../lib/home-notices';
import { profileSummaryTimeZone } from '../../lib/profile-summary/use-profile-summary';
import { useYearRecapCard } from '../../lib/profile-summary/use-year-recap-card';
import { yearRecapCardYear, yearRecapPromoOf } from '../../lib/profile-summary/year-recap-promo';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlagsResolved, useProfileSummaryEnabled } from '../../providers/feature-flags-provider';
import { useSetting } from '../../settings';
import { useProfileViewer } from '../profile/use-profile-ownership';

export type HomeYearRecapNotice = {
  year: number;
  sends: number;
  climbingDays: number;
  /** Opens the year's story, the Profile card's route. */
  onPlay: (year: number) => void;
  /** Closes the year's card here and on the Profile. */
  onClose: (year: number) => void;
};

/**
 * Home's copy of the year recap card (#8682): the Profile card's model (`useYearRecapCard`) behind
 * Home's own gates. It asks nothing outside December and January, with `profile-summary` off or
 * unresolved (the player would close at once), signed out, switched off in Customize Home, or once
 * the year's card is closed on either surface. Inside them it is the one every-board year read the
 * Profile's card makes, from the same cache entry, and only after Home's first focus, so a launch
 * on Climbs costs nothing.
 *
 * Only a year with a story shows. A thin year shows nothing here: the Profile's card offers the
 * logbook import, and Home has its own import card. Offline the read pauses and nothing shows.
 */
export function useHomeYearRecapNotice(): HomeNoticeDecision<HomeYearRecapNotice> {
  const flagsResolved = useFeatureFlagsResolved();
  const flagOn = useProfileSummaryEnabled();
  const { isAuthenticated } = useAuth();
  const [shown] = useSetting('homeYearRecapCardShown');
  const focused = useHasBeenFocused();
  const viewer = useProfileViewer();
  // A new Date once a day (and on focus or foreground), so the window opens and closes on time.
  const day = useToday();
  const timeZone = profileSummaryTimeZone();
  // The Profile's calendar, so both copies ask for the same year and share its cache entry.
  const today = useMemo(() => createLocalCalendar(timeZone).dateOf(nowMs()), [timeZone, day]);
  const live = flagsResolved && flagOn && isAuthenticated && shown && yearRecapCardYear(today) !== null;
  const { result, loading, play, dismiss } = useYearRecapCard({
    userId: viewer.id,
    today,
    active: live,
    holdRead: !focused,
  });

  const onPlay = useCallback(
    (year: number) => {
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'yearRecap', target: 'play' });
      play(year);
    },
    [play],
  );
  const onClose = useCallback(
    (year: number) => {
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'yearRecap', target: 'close' });
      dismiss(year);
    },
    [dismiss],
  );
  // No import board: a thin year has no card on Home.
  const promo = useMemo(() => yearRecapPromoOf(result, null), [result]);
  // Until the account is known, its closed-cards record cannot be read: wait rather than guess.
  const waiting = live && (!viewer.known || loading);
  return useMemo<HomeNoticeDecision<HomeYearRecapNotice>>(() => {
    if (promo?.kind === 'play') {
      const { year, sends, climbingDays } = promo;
      return { status: 'show', notice: { year, sends, climbingDays, onPlay, onClose } };
    }
    return waiting ? WAITING_NOTICE : HIDDEN_NOTICE;
  }, [promo, waiting, onPlay, onClose]);
}
