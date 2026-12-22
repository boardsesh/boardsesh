'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import ArrowBackOutlined from '@mui/icons-material/ArrowBackOutlined';
import { isBoardTypeVisible, type BoardVisibilityFlags } from '@boardsesh/board-config/visibility';
import {
  FINDER_BOARD_TYPES,
  GYM_FINDER_COPY,
  activeFinderFilterCount,
  applyFinderFilter,
  copy,
  deriveGymCardModel,
  enterAction,
  renderCopy,
  type ClusterMarker,
  type FinderGym,
  type GymFinderFilter,
  type LatLng,
} from '@boardsesh/gym-finder';
import type { GymClaimViewerState } from '@boardsesh/analytics';
import { placeSuggestionLabel } from '@boardsesh/gym-filters';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import { getPublicBackendHttpUrl } from '@/app/lib/backend-url';
import { useLocaleRouter } from '@/app/lib/i18n/use-locale-router';
import type { GymFinderRecent } from '@/app/lib/gym-finder-recents-db';
import type { Locale } from '@/app/lib/i18n/config';
import { themeTokens } from '@/app/theme/theme-config';
import { cardClaimHref } from '../directory-card-model';
import { FACET_BASE_PATHS, type DirectoryFacet } from '../directory-facets';
import { useDistanceUnits } from '../use-distance-units';
import FinderChips, { FINDER_CHIP_FACETS } from './finder-chips';
import { gymFinderTranslate } from './finder-copy';
import FinderEmptyFocus from './finder-empty-focus';
import FinderFilters from './finder-filters';
import FinderFrame, { type FinderFrameControls } from './finder-frame';
import { FinderMessageView, FinderRows, type FinderActionHandlers } from './finder-list';
import FinderMap, { type FinderMapHandle, type FinderMapLabels } from './finder-map';
import FinderPlaceCard from './finder-place-card';
import { FinderSearchField, FinderSuggestions } from './finder-search';
import { useEnterWait } from './use-enter-wait';
import { useFinderCamera } from './use-finder-camera';
import { sameFinderFilter, useFinderFilter, useFinderUrlFacet } from './use-finder-filter';
import { useFinderList } from './use-finder-list';
import { useFinderSearch } from './use-finder-search';
import { useFinderSource } from './use-finder-source';
import { useGymCard } from './use-gym-card';
import { useGymSnapshot, useOnline } from './use-gym-snapshot';
import { recordSearchRecent, useSearchRecents } from './use-search-recents';

type FinderAppProps = {
  facet: DirectoryFacet;
  locale: Locale;
  viewerState: GymClaimViewerState;
  /** `?lat=&lng=` on the URL: distances count from there until you share your location. */
  searchedPlace: LatLng | null;
  /** `?q=` on the URL ("Search all listings"): the server already rendered its results as `children`. */
  serverQuery: string;
  /** The filter the URL asks for (`/gyms/kilter`, `?boardType=`): the first render matches the server's. */
  initialFilter: GymFinderFilter;
  /** Each facet's h1 and lead. The page's own until the filter changes, then the filter's. */
  titles: Readonly<Record<DirectoryFacet, string>>;
  leads: Readonly<Record<DirectoryFacet, string>>;
  /** Names the chip row for screen readers: "Board". */
  chipsLabel: string;
  /**
   * Board types this visitor may see, as the server resolved them for this
   * page: the pins, the More menu, the Filters view and the place card (where a
   * gated board stays off) show no others.
   */
  visibilityFlags: BoardVisibilityFlags;
  /** The server-rendered sections (Newly listed gyms and friends), under the area list. */
  children: React.ReactNode;
};

/**
 * The client half of the full-viewport gym map: the gyms, the camera, the list
 * that follows it, the filter, search and the place card. Everything here that
 * depends on the visitor (location, own gyms, recents) loads after hydration;
 * the server half (h1, chips, Newly listed) is the crawl.
 */
export default function FinderApp({
  facet,
  locale,
  viewerState,
  searchedPlace,
  serverQuery,
  initialFilter,
  titles,
  leads,
  chipsLabel,
  visibilityFlags,
  children,
}: FinderAppProps) {
  const { t } = useTranslation('gyms');
  const { t: finderT } = useTranslation('gymFinder');
  const translate = useMemo(() => gymFinderTranslate(finderT), [finderT]);
  const snapshot = useGymSnapshot();
  const online = useOnline();
  const units = useDistanceUnits(locale);
  const frameRef = useRef<FinderFrameControls>(null);
  const mapRef = useRef<FinderMapHandle>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const filtersChipRef = useRef<HTMLDivElement>(null);
  const camera = useFinderCamera({ snapshot: snapshot.snapshot, searchedPlace, mapRef, frameRef });
  const source = useFinderSource({ snapshot, view: camera.view, online, visibilityFlags });
  const { filter, actions: filterActions, changed: filterChanged } = useFinderFilter(initialFilter);
  // The h1, the lead and the address bar follow the filter while it is a facet page.
  const urlFacet = useFinderUrlFacet({ facet, filter, changed: filterChanged, locale });
  // The server's sections (Newly listed and friends) describe the page it rendered; after a switch they wait for the next load.
  const serverSectionsCurrent = urlFacet === facet;
  // The server's `?q=` rows hold for the filter it read them with; any other filter searches the map's gyms.
  const serverResultsCurrent = serverSectionsCurrent && sameFinderFilter(filter, initialFilter);
  const search = useFinderSearch({ serverQuery, serverResultsCurrent, online });
  const recents = useSearchRecents();

  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [hoveredSlug, setHoveredSlug] = useState<string | null>(null);
  const [spot, setSpot] = useState<FinderGym[] | null>(null);
  // A spot lists only the gyms the filter still pins, as the map does; a filter that leaves none closes it.
  const spotGyms = useMemo(() => (spot ? applyFinderFilter(spot, filter) : null), [spot, filter]);
  if (spotGyms?.length === 0) {
    setSpot(null);
  }
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchedOrigin, setSearchedOrigin] = useState<LatLng | null>(searchedPlace);
  const backendOrigin = useMemo(() => getPublicBackendHttpUrl(), []);
  const isVisibleType = useCallback(
    (boardType: string) => isBoardTypeVisible(boardType, visibilityFlags),
    [visibilityFlags],
  );
  const moreTypes = useMemo(
    () =>
      FINDER_BOARD_TYPES.filter(
        (boardType) => !FINDER_CHIP_FACETS.some((chip) => chip === boardType) && isVisibleType(boardType),
      ),
    [isVisibleType],
  );

  const list = useFinderList({
    gyms: source.gyms,
    status: source.status,
    cachedAt: source.cachedAt,
    fallbackTotal: source.fallbackTotal,
    fallbackZoomedOut: source.fallbackZoomedOut,
    online,
    filter,
    selectedSlug,
    view: camera.view,
    origin: camera.userLocation ?? searchedOrigin,
    permission: camera.permission,
    query: search.liveQuery,
    places: search.places,
    placesStatus: search.placesStatus,
    units,
    locale,
    backendOrigin,
  });

  const selectedGym = selectedSlug ? (source.gyms?.bySlug.get(selectedSlug) ?? null) : null;
  const card = useGymCard(selectedGym ? selectedGym.slug : null, online, visibilityFlags);
  const { changeQuery, setFocused } = search;

  const router = useLocaleRouter();
  // A pick ends the search but leaves the caret where it was: Enter keeps the
  // field, a click has already moved focus to the row.
  const closeSearch = useCallback(() => setFocused(false), [setFocused]);

  const openGym = useCallback(
    (gym: FinderGym, { move }: { move: boolean }) => {
      setSelectedSlug(gym.slug);
      setFiltersOpen(false);
      frameRef.current?.expand();
      // Raise only: a row tapped at full keeps the sheet at full.
      frameRef.current?.raiseToHalf();
      frameRef.current?.scrollBodyTop();
      if (move) {
        camera.showGym(gym);
      } else {
        camera.claimView();
      }
    },
    [camera],
  );

  const openSlug = useCallback(
    (slug: string) => {
      const gym = source.gyms?.bySlug.get(slug);
      if (gym) {
        openGym(gym, { move: true });
      }
    },
    [openGym, source.gyms],
  );

  /** A gym picked from search: kept in Recent, and the card opens. */
  const pickGym = useCallback(
    (gym: FinderGym) => {
      void recordSearchRecent({ kind: 'gym', slug: gym.slug, name: gym.name });
      changeQuery('');
      closeSearch();
      openGym(gym, { move: true });
    },
    [changeQuery, closeSearch, openGym],
  );

  const goToPlace = useCallback(
    (label: string, target: LatLng) => {
      void recordSearchRecent({ kind: 'place', label, lat: target.lat, lng: target.lng });
      setSearchedOrigin(target);
      setSelectedSlug(null);
      setSpot(null);
      changeQuery('');
      closeSearch();
      camera.showPlace(target);
    },
    [camera, changeQuery, closeSearch],
  );
  const pickPlace = useCallback(
    (place: PlaceSuggestion) => goToPlace(placeSuggestionLabel(place), { lat: place.latitude, lng: place.longitude }),
    [goToPlace],
  );

  const pickRecent = (recent: GymFinderRecent) => {
    if (recent.kind === 'place') {
      goToPlace(recent.label, { lat: recent.lat, lng: recent.lng });
      return;
    }
    const gym = source.gyms?.bySlug.get(recent.slug);
    if (gym) {
      pickGym(gym);
    } else {
      // Not on the map now (unlisted since, or the fallback's 50 do not reach it): its page says why.
      router.push(`/gym/${encodeURIComponent(recent.slug)}`);
    }
  };

  // A new search closes the open card and the Filters view: they outrank the
  // suggestions, so Enter would open a row the visitor cannot see.
  const startSearch = useCallback(() => {
    setSelectedSlug(null);
    setFiltersOpen(false);
    setFocused(true);
    frameRef.current?.focusSearch();
  }, [setFocused]);
  const typeQuery = useCallback(
    (next: string) => {
      changeQuery(next);
      if (next.trim()) {
        setSelectedSlug(null);
        setFiltersOpen(false);
      }
    },
    [changeQuery],
  );

  // Enter during the town lookup waits for it (6b's `useEnterWait`), then opens row 1.
  const onEnter = useEnterWait({
    query: search.liveQuery,
    placesStatus: search.placesStatus,
    run: (status) => {
      const action = enterAction(list.suggestions, search.liveQuery, { placesStatus: status, online });
      if (action.kind === 'open') {
        if (action.suggestion.kind === 'gym') {
          pickGym(action.suggestion.gym);
        } else {
          pickPlace(action.suggestion.place);
        }
      } else if (action.kind === 'postcode') {
        search.showPostcodeHint();
      }
      return action;
    },
  });

  const onClusterSelect = useCallback(
    (cluster: ClusterMarker<FinderGym>) => {
      const members = camera.expandCluster(cluster);
      if (members) {
        setSelectedSlug(null);
        setSpot(members);
        frameRef.current?.expand();
        frameRef.current?.raiseToHalf();
      }
    },
    [camera],
  );

  const openFilters = () => {
    setSelectedSlug(null);
    setSpot(null);
    closeSearch();
    setFiltersOpen((open) => !open);
    frameRef.current?.expand();
    frameRef.current?.raiseToHalf();
    frameRef.current?.scrollBodyTop();
  };

  const handlers: FinderActionHandlers = {
    retry: source.retry,
    allowLocation: camera.allowLocation,
    goToNearest: () => (list.nearest ? openGym(list.nearest, { move: true }) : undefined),
    retrySearch: search.retryPlaces,
    clearFilters: filterActions.reset,
    addGymHref: '/gyms/new',
    searchAllHref: `${FACET_BASE_PATHS.all}?q=${encodeURIComponent(search.query.trim())}`,
  };

  const mapLabels: FinderMapLabels = useMemo(
    () => ({
      region: t('finder.map.region'),
      zoomIn: t('finder.map.zoomIn'),
      zoomOut: t('finder.map.zoomOut'),
      locate: t('finder.map.locate'),
      cluster: (count: number) => t('finder.map.cluster', { count }),
    }),
    [t],
  );

  /** These rows keep focus in the field on press; letting go after drops a phone's keyboard. */
  const afterEmptyFocus = (action: () => void) => () => {
    searchRef.current?.blur();
    action();
  };

  const { state } = list;
  const { searching, emptyFocus, showingServerResults } = search;
  // A card, the filters, search rows or a spot's gyms take the panel over from the server sections.
  const coversServerSections = Boolean(selectedGym || filtersOpen || searching || emptyFocus || spotGyms);
  const showPrompt = state.prompt && (state.prompt.key === 'locationAsk' || camera.locateTapped);
  const activeFilters = activeFinderFilterCount(filter);
  let body: React.ReactNode;
  if (selectedGym) {
    body = (
      <FinderPlaceCard
        model={deriveGymCardModel({
          gym: selectedGym,
          context: { origin: camera.userLocation ?? searchedOrigin, units, locale, backendOrigin },
          detail: card.detail,
          boards: card.boards,
          boardsStatus: card.boardsStatus,
        })}
        translate={translate}
        claimHref={cardClaimHref(selectedGym.slug, viewerState, locale)}
        closeLabel={t('finder.closeCard')}
        onClose={() => setSelectedSlug(null)}
      />
    );
  } else if (filtersOpen) {
    body = (
      <FinderFilters
        filter={filter}
        actions={filterActions}
        gymsInView={list.gymsInView}
        isVisibleType={isVisibleType}
        translate={translate}
        locale={locale}
        closeLabel={t('finder.closeFilters')}
        onClose={() => {
          setFiltersOpen(false);
          filtersChipRef.current?.focus();
        }}
      />
    );
  } else if (searching) {
    if (search.postcodeHint) {
      body = (
        <Typography variant="body2" color="text.secondary" role="status" sx={{ py: 1.5 }}>
          {finderT('search.postcodeOnWeb')}
        </Typography>
      );
    } else if (list.suggestions.length > 0) {
      body = (
        <FinderSuggestions
          suggestions={list.suggestions}
          rowFor={list.rowFor}
          translate={translate}
          onGym={pickGym}
          onPlace={pickPlace}
        />
      );
    } else {
      body = <FinderMessageView message={state} handlers={handlers} translate={translate} />;
    }
  } else if (emptyFocus) {
    body = (
      <FinderEmptyFocus
        recents={recents}
        yourGyms={list.yourGyms}
        translate={translate}
        onNearMe={afterEmptyFocus(camera.locate)}
        onRecent={(recent) => afterEmptyFocus(() => pickRecent(recent))()}
        onGym={(gym) => afterEmptyFocus(() => pickGym(gym))()}
      />
    );
  } else if (spotGyms) {
    body = (
      <Box>
        <Button startIcon={<ArrowBackOutlined />} onClick={() => setSpot(null)} sx={{ minHeight: 44, ml: -1 }}>
          {t('finder.back')}
        </Button>
        <Typography component="h2" variant="subtitle1" sx={{ fontWeight: themeTokens.typography.fontWeight.semibold }}>
          {t('finder.spot.title', { count: spotGyms.length })}
        </Typography>
        <FinderRows
          rows={spotGyms.map(list.rowFor)}
          translate={translate}
          selectedSlug={selectedSlug}
          onOpen={(slug) => openSlug(slug)}
          onHover={setHoveredSlug}
        />
      </Box>
    );
  } else if (showingServerResults) {
    body = null;
  } else {
    body = (
      <Box component="section" aria-label={state.title ? undefined : t('finder.map.region')}>
        {state.notice && <FinderMessageView message={state.notice} handlers={handlers} translate={translate} dense />}
        {showPrompt && state.prompt && (
          <FinderMessageView message={state.prompt} handlers={handlers} translate={translate} dense />
        )}
        <FinderMessageView message={state} handlers={handlers} translate={translate} />
        <FinderRows
          rows={list.rows}
          translate={translate}
          selectedSlug={selectedSlug}
          onOpen={openSlug}
          onHover={setHoveredSlug}
        />
      </Box>
    );
  }

  return (
    <FinderFrame
      controlsRef={frameRef}
      title={titles[urlFacet]}
      lead={
        coversServerSections || showingServerResults ? null : (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {leads[urlFacet]}
          </Typography>
        )
      }
      chips={
        <FinderChips
          label={chipsLabel}
          boardTypes={filter.boardTypes ?? []}
          moreTypes={moreTypes}
          filtersLabel={renderCopy(
            activeFilters > 0
              ? copy(GYM_FINDER_COPY.filters.titleWithCount, { count: activeFilters })
              : copy(GYM_FINDER_COPY.filters.title),
            translate,
          )}
          activeFilterCount={activeFilters}
          filtersOpen={filtersOpen}
          moreLabel={finderT('filters.more')}
          onOpenFilters={openFilters}
          onToggleBoardType={filterActions.toggleBoardType}
          filtersChipRef={filtersChipRef}
        />
      }
      search={
        <FinderSearchField
          value={search.query}
          placeholder={finderT('search.placeholder')}
          clearLabel={t('finder.clearSearch')}
          onChange={typeQuery}
          onFocus={startSearch}
          onBlur={(stayedInPanel) => (stayedInPanel ? undefined : setFocused(false))}
          onEnter={onEnter}
          inputRef={searchRef}
        />
      }
      map={
        <FinderMap
          handleRef={mapRef}
          pins={list.pins}
          selectedSlug={selectedSlug}
          hoveredSlug={hoveredSlug}
          userLocation={camera.userLocation}
          locationDenied={camera.permission === 'denied'}
          initialCamera={camera.initialCamera}
          labels={mapLabels}
          onViewSettled={camera.onViewSettled}
          onUserMoveStart={camera.claimView}
          onPinSelect={(gym) => openGym(gym, { move: false })}
          onClusterSelect={onClusterSelect}
          onLocate={camera.locate}
        />
      }
      list={body}
    >
      <Box hidden={coversServerSections || !serverSectionsCurrent}>{children}</Box>
    </FinderFrame>
  );
}
