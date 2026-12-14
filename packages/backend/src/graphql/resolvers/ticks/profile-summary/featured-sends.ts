import {
  buildTopSends,
  climbKeyOf,
  createLocalCalendar,
  filterByBoard,
  filterByPeriod,
  prepareTicks,
  type ProfileSummary,
  type ProfileTickFact,
  type ProfileTopSend,
} from '@boardsesh/profile-stats';

export type FeaturedSends = {
  topSends: ProfileTopSend[];
  recapTopSend: ProfileTopSend | null;
};

/**
 * The top-sends shelf and the recap's top climb, leaving out climbs the
 * community hid (`board_climbs.is_hidden`).
 *
 * A hidden climb still counts: totals, the pyramid and the recap tiles include
 * it, as the profile stats and the logbook do. It is never put forward, the
 * rule `docs/product/climb-moderation.md` sets for a profile recap card, and
 * the recap pages here are that card's source. The shelf follows the same rule
 * so its first entry and the recap's top climb cannot disagree.
 *
 * Re-runs the two `buildTopSends` calls of `buildProfileSummary` over the same
 * resolved scope, board filter and recap source, minus the hidden climbs.
 */
export function featuredSends(
  summary: ProfileSummary,
  facts: readonly ProfileTickFact[],
  hiddenClimbKeys: ReadonlySet<string>,
): FeaturedSends {
  const recapTopSend = summary.recap?.topSend ?? null;
  const headlinesHidden = [...summary.topSends, ...(recapTopSend ? [recapTopSend] : [])].some((send) =>
    hiddenClimbKeys.has(climbKeyOf(send)),
  );
  if (!headlinesHidden) {
    return { topSends: summary.topSends, recapTopSend };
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
  return { topSends: buildTopSends(filterByPeriod(boardTicks, scope)), recapTopSend: featuredRecapTopSend };
}
