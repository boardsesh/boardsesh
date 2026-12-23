'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import ArrowBackOutlined from '@mui/icons-material/ArrowBackOutlined';
import {
  deriveGymCardModel,
  enterAction,
  type ClusterMarker,
  type FinderGym,
  type LatLng,
} from '@boardsesh/gym-finder';
import type { GymClaimViewerState } from '@boardsesh/analytics';
import type { BoardVisibilityFlags } from '@boardsesh/board-config/visibility';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import { getPublicBackendHttpUrl } from '@/app/lib/backend-url';
import type { Locale } from '@/app/lib/i18n/config';
import { themeTokens } from '@/app/theme/theme-config';
import { cardClaimHref } from '../directory-card-model';
import { FACET_BASE_PATHS, type DirectoryFacet } from '../directory-facets';
import { useDistanceUnits } from '../use-distance-units';
import { gymFinderTranslate } from './finder-copy';
import FinderFrame, { type FinderFrameControls } from './finder-frame';
import { FinderMessageView, FinderRows, type FinderActionHandlers } from './finder-list';
import FinderMap, { type FinderMapHandle, type FinderMapLabels } from './finder-map';
import FinderPlaceCard from './finder-place-card';
import { FinderSearchField, FinderSuggestions } from './finder-search';
import { useEnterWait } from './use-enter-wait';
import { useFinderCamera } from './use-finder-camera';
import { useFinderList } from './use-finder-list';
import { useGymCard } from './use-gym-card';
import { useGymSnapshot, useOnline } from './use-gym-snapshot';
import { usePlaceSearch } from './use-place-search';

type FinderAppProps = {
  facet: DirectoryFacet;
  locale: Locale;
  viewerState: GymClaimViewerState;
  /** `?lat=&lng=` on the URL: distances count from there until you share your location. */
  searchedPlace: LatLng | null;
  /**
   * `?q=` on the URL ("Search all listings"): the server already rendered its
   * results as `children`. They show first, with the query in the field, until
   * the climber edits it.
   */
  serverQuery: string;
  title: string;
  lead: React.ReactNode;
  chips: React.ReactNode;
  /** The server-rendered sections (Newly listed gyms and friends), under the area list. */
  children: React.ReactNode;
  /** The board launch flags the page rendered with. Without them a gated board stays off the card. */
  boardVisibility?: BoardVisibilityFlags;
};

/**
 * The client half of the full-viewport gym map: the snapshot, the camera, the
 * list that follows it, search, and the place card. Everything here renders
 * after hydration; the server half (h1, chips, Newly listed) is the crawl.
 */
export default function FinderApp({
  facet,
  locale,
  viewerState,
  searchedPlace,
  serverQuery,
  title,
  lead,
  chips,
  children,
  boardVisibility,
}: FinderAppProps) {
  const { t } = useTranslation('gyms');
  const { t: finderT } = useTranslation('gymFinder');
  const translate = useMemo(() => gymFinderTranslate(finderT), [finderT]);
  const snapshot = useGymSnapshot();
  const online = useOnline();
  const units = useDistanceUnits(locale);
  const frameRef = useRef<FinderFrameControls>(null);
  const mapRef = useRef<FinderMapHandle>(null);
  const camera = useFinderCamera({ snapshot: snapshot.snapshot, searchedPlace, mapRef, frameRef });

  const [query, setQuery] = useState(serverQuery);
  const showingServerResults = serverQuery.length > 0 && query === serverQuery;
  // The snapshot search and the place lookup wait until the climber types.
  const liveQuery = showingServerResults ? '' : query;
  const [placeAttempt, setPlaceAttempt] = useState(0);
  const [postcodeHint, setPostcodeHint] = useState(false);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [hoveredSlug, setHoveredSlug] = useState<string | null>(null);
  const [spot, setSpot] = useState<FinderGym[] | null>(null);
  const [searchedOrigin, setSearchedOrigin] = useState<LatLng | null>(searchedPlace);
  const { places, status: placesStatus } = usePlaceSearch(liveQuery, online, placeAttempt);
  const backendOrigin = useMemo(() => getPublicBackendHttpUrl(), []);

  const list = useFinderList({
    snapshot: snapshot.snapshot,
    snapshotStatus: snapshot.status,
    online,
    facet,
    view: camera.view,
    origin: camera.userLocation ?? searchedOrigin,
    permission: camera.permission,
    query: liveQuery,
    places,
    placesStatus,
    units,
    locale,
    backendOrigin,
  });

  const selectedGym = selectedSlug ? (snapshot.snapshot?.bySlug.get(selectedSlug) ?? null) : null;
  const card = useGymCard(selectedGym ? selectedGym.slug : null, online, boardVisibility);

  const openGym = useCallback(
    (gym: FinderGym, { move }: { move: boolean }) => {
      setSelectedSlug(gym.slug);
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
      const gym = snapshot.snapshot?.bySlug.get(slug);
      if (gym) {
        openGym(gym, { move: true });
      }
    },
    [openGym, snapshot.snapshot],
  );

  const changeQuery = useCallback((next: string) => {
    setQuery(next);
    setPostcodeHint(false);
  }, []);

  // A new search closes the open card. The card outranks the suggestions, so
  // they would stay hidden and Enter would open one the visitor cannot see.
  // Focus covers a click or tab into the field; typing covers a field that
  // kept focus while Enter opened a card.
  const startSearch = useCallback(() => {
    setSelectedSlug(null);
    frameRef.current?.focusSearch();
  }, []);
  const typeQuery = useCallback(
    (next: string) => {
      changeQuery(next);
      if (next.trim()) {
        setSelectedSlug(null);
      }
    },
    [changeQuery],
  );

  const pickPlace = useCallback(
    (place: PlaceSuggestion) => {
      const target = { lat: place.latitude, lng: place.longitude };
      setSearchedOrigin(target);
      setSelectedSlug(null);
      setSpot(null);
      changeQuery('');
      camera.showPlace(target);
    },
    [camera, changeQuery],
  );

  const onEnter = useEnterWait({
    query: liveQuery,
    placesStatus,
    run: (status) => {
      const action = enterAction(list.suggestions, liveQuery, { placesStatus: status, online });
      if (action.kind === 'open') {
        if (action.suggestion.kind === 'gym') {
          changeQuery('');
          openGym(action.suggestion.gym, { move: true });
        } else {
          pickPlace(action.suggestion.place);
        }
      } else if (action.kind === 'postcode') {
        setPostcodeHint(true);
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

  const handlers: FinderActionHandlers = {
    retry: snapshot.retry,
    allowLocation: camera.allowLocation,
    goToNearest: () => (list.nearest ? openGym(list.nearest, { move: true }) : undefined),
    retrySearch: () => setPlaceAttempt((count) => count + 1),
    addGymHref: '/gyms/new',
    clearFiltersHref: FACET_BASE_PATHS.all,
    searchAllHref: `${FACET_BASE_PATHS.all}?q=${encodeURIComponent(query.trim())}`,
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

  const { state } = list;
  const searching = liveQuery.trim().length > 0;
  // A card, search rows or a spot's gyms take the panel over from the server sections.
  const coversServerSections = Boolean(selectedGym || searching || spot);
  const showPrompt = state.prompt && (state.prompt.key === 'locationAsk' || camera.locateTapped);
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
  } else if (searching) {
    if (postcodeHint) {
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
          onGym={(gym) => {
            changeQuery('');
            openGym(gym, { move: true });
          }}
          onPlace={pickPlace}
        />
      );
    } else {
      body = <FinderMessageView message={state} handlers={handlers} translate={translate} />;
    }
  } else if (spot) {
    body = (
      <Box>
        <Button startIcon={<ArrowBackOutlined />} onClick={() => setSpot(null)} sx={{ minHeight: 44, ml: -1 }}>
          {t('finder.back')}
        </Button>
        <Typography component="h2" variant="subtitle1" sx={{ fontWeight: themeTokens.typography.fontWeight.semibold }}>
          {t('finder.spot.title', { count: spot.length })}
        </Typography>
        <FinderRows
          rows={spot.map(list.rowFor)}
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
      title={title}
      lead={coversServerSections || showingServerResults ? null : lead}
      chips={chips}
      search={
        <FinderSearchField
          value={query}
          placeholder={finderT('search.placeholder')}
          clearLabel={t('finder.clearSearch')}
          onChange={typeQuery}
          onFocus={startSearch}
          onEnter={onEnter}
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
      <Box hidden={coversServerSections}>{children}</Box>
    </FinderFrame>
  );
}
