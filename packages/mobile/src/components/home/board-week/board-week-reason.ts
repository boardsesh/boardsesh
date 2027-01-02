import type { TFunction } from 'i18next';
import type { WeekOnBoardClimbResult, WeekOnBoardListResult } from '@boardsesh/graphql/operations/week-on-board';

type Reason = WeekOnBoardClimbResult['reason'];
type Step = WeekOnBoardListResult['step'];
type Translate = TFunction<'feed'>;

/** All a card's one line has room for, and all VoiceOver reads out before the rest become a number. */
const NAMES = { drawn: 1, spoken: 3 } as const;

/**
 * How often the climb was climbed. `countKind` says what was counted: our climbers, or ascents from
 * every app, which one climber can be several of. Trending counts over the list's step, New counts
 * everything since the climb was set.
 */
function countWords({ isNew, countKind, count, isSetterFollowed }: Reason, step: Step, t: Translate): string {
  const isAscents = countKind === 'ASCENTS';
  if (isNew) {
    if (count === 0 && isSetterFollowed) {
      return t('mobile.home.sections.boardWeek.newFromFollowed');
    }
    return isAscents
      ? t('mobile.home.sections.boardWeek.ascents', { count })
      : t('mobile.home.sections.boardWeek.climbers', { count });
  }
  if (step === 'WEEK_AT_LEVEL') {
    return isAscents
      ? t('mobile.home.sections.boardWeek.ascentsWeek', { count })
      : t('mobile.home.sections.boardWeek.climbersWeek', { count });
  }
  return isAscents
    ? t('mobile.home.sections.boardWeek.ascentsMonth', { count })
    : t('mobile.home.sections.boardWeek.climbersMonth', { count });
}

/**
 * Who the climber follows that logged it, a send or a try: the server does not say which, and `sends` counts
 * everybody's, so the words hold for both. The first by name, the rest in a number.
 */
function followedWords(
  { followedClimberCount, followedClimbers }: Reason,
  namesShown: number,
  t: Translate,
): string | null {
  if (followedClimberCount <= 0) {
    return null;
  }
  const names = followedClimbers
    .map(({ displayName }) => displayName?.trim())
    .filter((name): name is string => !!name)
    .slice(0, namesShown);
  if (names.length === 0) {
    return t('mobile.home.sections.boardWeek.followedUnnamed', { count: followedClimberCount });
  }
  const others = followedClimberCount - names.length;
  const listed = others > 0 ? `${names.join(', ')} +${others}` : names.join(', ');
  return t('mobile.home.sections.boardWeek.followedLogged', { count: followedClimberCount, names: listed });
}

/**
 * Why a climb is on the list. `spoken` is all of it: the count over which days, the usual count, and who logged it.
 * `drawn` is the one line a card has room for: "Sam +1 logged it" when they follow somebody who did, else
 * "7 climbers".
 */
export function boardWeekReason(reason: Reason, step: Step, t: Translate): { drawn: string; spoken: string[] } {
  const usual = reason.usualCount == null ? 0 : Math.round(reason.usualCount);
  const counts = [
    countWords(reason, step, t),
    !reason.isNew && usual > 0 ? t('mobile.home.sections.boardWeek.usual', { usual }) : null,
    // A new climb with no ascents already says so in its count.
    reason.isNew && reason.isSetterFollowed && reason.count > 0
      ? t('mobile.home.sections.boardWeek.setterFollowed')
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const followed = followedWords(reason, NAMES.spoken, t);
  const climbed = reason.countKind === 'ASCENTS' ? 'ascents' : 'climbers';
  // The section is called This week, so only a count over longer says over how long.
  const total =
    !reason.isNew && step === 'WEEK_AT_LEVEL'
      ? t(`mobile.home.sections.boardWeek.${climbed}`, { count: reason.count })
      : countWords(reason, step, t);
  return {
    drawn: followedWords(reason, NAMES.drawn, t) ?? total,
    spoken: followed ? [counts, followed] : [counts],
  };
}

export function boardWeekTagLabel(tag: Reason['tag'], t: Translate): string | null {
  switch (tag) {
    case 'YOUR_PROJECT':
      return t('mobile.home.sections.boardWeek.tags.yourProject');
    case 'IN_YOUR_RANGE':
      return t('mobile.home.sections.boardWeek.tags.inRange');
    case 'A_STEP_UP':
      return t('mobile.home.sections.boardWeek.tags.stepUp');
    case 'AT_YOUR_BEST':
      return t('mobile.home.sections.boardWeek.tags.atBest');
    default:
      // No tag, or one a newer server added.
      return null;
  }
}
