import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { renderCopy, renderSegments, type CopyRef, type CopySegment, type Translate } from '@boardsesh/gym-finder';

/**
 * The `gymFinder` catalog for the gym map. The shared model never returns
 * English: it hands back keys with params (`CopyRef`), and this renders them
 * with the device's catalog. `t` goes to `renderCopy` as a value, so no key is
 * built from a variable here.
 */
export type GymFinderCopy = {
  render: (ref: CopyRef) => string;
  renderLine: (segments: readonly CopySegment[]) => string;
  /** The device's language tag, for the distance and time formatters. */
  locale: string;
};

export function useGymFinderCopy(): GymFinderCopy {
  const { t: translateFinder, i18n } = useTranslation('gymFinder');
  const locale = i18n.language;
  return useMemo(() => {
    const translate: Translate = translateFinder;
    return {
      render: (ref: CopyRef) => renderCopy(ref, translate),
      renderLine: (segments: readonly CopySegment[]) => renderSegments(segments, translate),
      locale,
    };
  }, [translateFinder, locale]);
}

// Every key below is read through `renderCopy` with a key from
// `GYM_FINDER_COPY` (@boardsesh/gym-finder), which the orphan check can't follow.
// i18n-keep gymFinder.row.runByGym
// i18n-keep gymFinder.row.homeWall
// i18n-keep gymFinder.row.moreBoards_one
// i18n-keep gymFinder.row.moreBoards_other
// i18n-keep gymFinder.board.adjustable
// i18n-keep gymFinder.board.fixedAt
// i18n-keep gymFinder.board.fixed
// i18n-keep gymFinder.board.notConfirmed
// i18n-keep gymFinder.board.count_one
// i18n-keep gymFinder.board.count_other
// i18n-keep gymFinder.card.runByGym
// i18n-keep gymFinder.card.climberListed
// i18n-keep gymFinder.card.unclaimed
// i18n-keep gymFinder.card.boards
// i18n-keep gymFinder.card.sourceListing
// i18n-keep gymFinder.card.sourceOwner
// i18n-keep gymFinder.card.sourceNotConfirmed
// i18n-keep gymFinder.card.approximate
// i18n-keep gymFinder.card.boardsNeedConnection
// i18n-keep gymFinder.card.website
// i18n-keep gymFinder.card.claim
// i18n-keep gymFinder.card.close
// i18n-keep gymFinder.action.directions
// i18n-keep gymFinder.action.seeGym
// i18n-keep gymFinder.action.use
// i18n-keep gymFinder.action.retry
// i18n-keep gymFinder.action.allow
// i18n-keep gymFinder.action.openSettings
// i18n-keep gymFinder.action.goThere
// i18n-keep gymFinder.action.addGym
// i18n-keep gymFinder.action.clearFilters
// i18n-keep gymFinder.action.searchAllListings
// i18n-keep gymFinder.distance.m
// i18n-keep gymFinder.distance.km
// i18n-keep gymFinder.distance.mi
// i18n-keep gymFinder.distance.underM
// i18n-keep gymFinder.distance.underMi
// i18n-keep gymFinder.distance.aboutKm
// i18n-keep gymFinder.distance.aboutMi
// i18n-keep gymFinder.state.loading
// i18n-keep gymFinder.state.errorTitle
// i18n-keep gymFinder.state.errorBody
// i18n-keep gymFinder.state.errorCached
// i18n-keep gymFinder.state.offlineCached
// i18n-keep gymFinder.state.offlineTitle
// i18n-keep gymFinder.state.offlineBody
// i18n-keep gymFinder.state.locationAskTitle
// i18n-keep gymFinder.state.locationAskBody
// i18n-keep gymFinder.state.locationDeniedTitle
// i18n-keep gymFinder.state.locationDeniedBody
// i18n-keep gymFinder.state.zoomedOutTitle_one
// i18n-keep gymFinder.state.zoomedOutTitle_other
// i18n-keep gymFinder.state.zoomedOutBody
// i18n-keep gymFinder.state.area_one
// i18n-keep gymFinder.state.area_other
// i18n-keep gymFinder.state.emptyAreaTitle
// i18n-keep gymFinder.state.emptyAreaClosest
// i18n-keep gymFinder.state.truncated
// i18n-keep gymFinder.state.sameSpot_one
// i18n-keep gymFinder.state.sameSpot_other
// i18n-keep gymFinder.state.filteredEmptyTitle
// i18n-keep gymFinder.state.filteredEmptyBody_one
// i18n-keep gymFinder.state.filteredEmptyBody_other
// i18n-keep gymFinder.state.noMatch
// i18n-keep gymFinder.state.allListings
// i18n-keep gymFinder.state.allListingsEmpty
// i18n-keep gymFinder.state.allListingsTruncated
// i18n-keep gymFinder.state.townsOffline
// i18n-keep gymFinder.state.townsFailed
// i18n-keep gymFinder.search.placeholder
// i18n-keep gymFinder.search.nearMe
// i18n-keep gymFinder.search.recent
// i18n-keep gymFinder.search.yourGyms
// i18n-keep gymFinder.search.postcodeOnWeb
// i18n-keep gymFinder.map.close
// i18n-keep gymFinder.map.locate
// i18n-keep gymFinder.map.expand
// i18n-keep gymFinder.map.panel
// i18n-keep gymFinder.map.panelLow
// i18n-keep gymFinder.map.panelHalf
// i18n-keep gymFinder.map.panelFull
// i18n-keep gymFinder.map.cluster_one
// i18n-keep gymFinder.map.cluster_other
// i18n-keep gymFinder.filters.title
// i18n-keep gymFinder.filters.titleWithCount
// i18n-keep gymFinder.filters.subtitle_one
// i18n-keep gymFinder.filters.subtitle_other
// i18n-keep gymFinder.filters.reset
// i18n-keep gymFinder.filters.board
// i18n-keep gymFinder.filters.setup
// i18n-keep gymFinder.filters.layout
// i18n-keep gymFinder.filters.size
// i18n-keep gymFinder.filters.angle
// i18n-keep gymFinder.filters.adjustable
// i18n-keep gymFinder.filters.fixed
// i18n-keep gymFinder.filters.confirmedCaption
// i18n-keep gymFinder.filters.includeUnconfirmed
// i18n-keep gymFinder.filters.moonboardNotice
// i18n-keep gymFinder.filters.more
// i18n-keep gymFinder.filters.multiBoardType
// i18n-keep gymFinder.filters.showHomeWalls
// i18n-keep gymFinder.filters.homeWallCount_one
// i18n-keep gymFinder.filters.homeWallCount_other
