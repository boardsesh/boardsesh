import {
  buildTopSends,
  buildYearTopSends,
  climbKeyOf,
  createLocalCalendar,
  filterByBoard,
  filterByPeriod,
  prepareTicks,
  yearOf,
  type ProfileSummary,
  type ProfileTickFact,
  type ProfileTopSend,
} from '@boardsesh/profile-stats';

export type FeaturedSends = {
  topSends: ProfileTopSend[];
  recapTopSend: ProfileTopSend | null;
  /** The year recap's top climbs; empty without a ready year recap. */
  yearTopSends: ProfileTopSend[];
};

/**
 * The top-sends shelf, the recap's top climb and the year recap's top climbs,
 * leaving out climbs the community hid (`board_climbs.is_hidden`).
 *
 * A hidden climb still counts: totals, the pyramid and the recap tiles include
 * it, as the profile stats and the logbook do. It is never put forward, the
 * rule `docs/product/climb-moderation.md` sets for a profile recap card, and
 * the recap pages here are that card's source. The shelf follows the same rule
 * so its first entry and the recap's top climb cannot disagree.
 *
 * Re-runs the `buildTopSends` calls of `buildProfileSummary` over the same
 * resolved scope, board filter and recap sources, minus the hidden climbs.
 */
export function featuredSends(
  summary: ProfileSummary,
  facts: readonly ProfileTickFact[],
  hiddenClimbKeys: ReadonlySet<string>,
): FeaturedSends {
  const recapTopSend = summary.recap?.topSend ?? null;
  const yearRecap = summary.yearRecap?.status === 'ready' ? summary.yearRecap.recap : null;
  const yearTopSends = yearRecap?.topSends ?? [];
  const headlinesHidden = [...summary.topSends, ...(recapTopSend ? [recapTopSend] : []), ...yearTopSends].some((send) =>
    hiddenClimbKeys.has(climbKeyOf(send)),
  );
  if (!headlinesHidden) {
    return { topSends: summary.topSends, recapTopSend, yearTopSends };
  }

  const { scope, recap } = summary;
  const featurable = facts.filter((fact) => !hiddenClimbKeys.has(climbKeyOf(fact)));
  const boardTicks = filterByBoard(
    prepareTicks(featurable, createLocalCalendar(scope.timeZone)),
    scope.boardType,
    scope.layoutId,
  );
  let featuredRecapTopSend: ProfileTopSend | null = null;
  if (recap) {
    const recapTicks = recap.kind === 'full' ? boardTicks.filter((tick) => tick.month === recap.month) : boardTicks;
    featuredRecapTopSend = buildTopSends(recapTicks, 1)[0] ?? null;
  }
  return {
    topSends: buildTopSends(filterByPeriod(boardTicks, scope)),
    recapTopSend: featuredRecapTopSend,
    yearTopSends: yearRecap
      ? buildYearTopSends(boardTicks.filter((tick) => yearOf(tick.month) === yearRecap.year))
      : [],
  };
}
