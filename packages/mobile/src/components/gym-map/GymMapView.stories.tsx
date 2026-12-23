import { useEffect, useMemo, useRef } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  buildGymNameIndex,
  deriveGymCardModel,
  deriveGymRowModel,
  gymsInBounds,
  GYM_FINDER_COPY,
  copy as copyRef,
  MAX_LISTED_IN_VIEW,
  rankSearchSuggestions,
  resolveFinderState,
  type FinderGym,
  type GymFinderFilter,
  type GymModelContext,
  type LatLng,
} from '@boardsesh/gym-finder';
import type { BoardName, PlaceSuggestion } from '@boardsesh/shared-schema';
import type { StoryModule } from '../../dev/stories/types';
import {
  STORY_EUSTON_BOARDS,
  STORY_EUSTON_DETAIL,
  STORY_EUSTON_WALL,
  STORY_GYMS,
  STORY_LONDON,
} from '../../dev/fixtures/gym-map';
import { useTheme } from '../../providers/theme-provider';
import { deviceDistanceUnits } from '../../lib/gym-finder-distance';
import { nativeMapPins } from '../../lib/gym-map/map-pins';
import { cameraCenterFor, gymsForList, mapMarkers, viewportForCamera } from '../../lib/gym-map/map-viewport';
import { useGymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import type { GymSearchRecent } from '../../lib/gym-map/gym-search-recents';
import { GYM_FINDER_DEFAULT_PINNED_CHIPS } from '../../lib/gym-map/gym-finder-pinned-chips';
import { GymFinderChipRow } from './GymFinderChipRow';
import { GymFinderFiltersSheet } from './GymFinderFiltersSheet';
import type { GymFinderFilterActions } from './use-gym-finder-filter';
import { GymMapCanvas } from './GymMapCanvas';
import { GymMapSameSpotHeader } from './GymMapSameSpotHeader';
import { GymMapSearch } from './GymMapSearch';
import { GymMapStatus, type GymMapActions } from './GymMapStatus';
import { GymMapView } from './GymMapView';
import type { GymMapPanelHandle } from './GymMapPanel';
import {
  GYM_MAP_PANEL_GEOMETRY,
  MAP_CONTROLS_HEIGHT,
  gymMapSuggestionsBottom,
  type GymPanelDetent,
} from './gym-map-panel-steps';
import { GymPlaceCardView } from './GymPlaceCardView';

const STORY_USER = { latitude: STORY_LONDON.lat, longitude: STORY_LONDON.lng };
const noop = () => {};
const NO_ACTIONS: GymMapActions = {
  retry: noop,
  allowLocation: noop,
  openSettings: noop,
  goToNearest: noop,
  addGym: noop,
  clearFilters: undefined,
  searchAllListings: undefined,
  retrySearch: undefined,
};
const EUSTON_USABLE = new Set(STORY_EUSTON_BOARDS.map((board) => board.uuid));
const NO_FILTER_ACTIONS: GymFinderFilterActions = {
  toggleBoardType: noop,
  toggleLayout: noop,
  toggleSize: noop,
  toggleAngle: noop,
  setIncludeUnconfirmed: noop,
  setMultiBoardType: noop,
  setShowHomeWalls: noop,
  reset: noop,
};
const STORY_INDEX = buildGymNameIndex(STORY_GYMS);
// What the town search really answers for "Euston": the town in New South
// Wales (the first Enter example in the gym finder spec), which the nearby
// gym outranks.
const EUSTON_TOWN: PlaceSuggestion = {
  id: 2167426,
  name: 'Euston',
  region: 'New South Wales',
  country: 'Australia',
  countryCode: 'AU',
  latitude: -34.58,
  longitude: 142.75,
};
const STORY_RECENTS: readonly GymSearchRecent[] = [
  { kind: 'gym', slug: 'arch-street-boulders', name: 'Arch Street Boulders' },
  { kind: 'place', label: 'Sheffield, England, United Kingdom', lat: 53.3811, lng: -1.4701 },
];

/** The search field as a story shows it: typed text, an open list, or a pick standing in it. */
type StorySearch = { text: string; listOpen?: boolean; picked?: boolean; places?: readonly PlaceSuggestion[] };

type GymMapStoryProps = {
  detent: GymPanelDetent;
  /** Where the camera aims: above the panel, as the live screen does. */
  target: LatLng;
  zoom: number;
  selected?: FinderGym;
  /** A tapped cluster's gyms that share one spot: the panel lists only them. */
  sameSpot?: readonly FinderGym[];
  search?: StorySearch;
  filter?: GymFinderFilter;
  pinned?: readonly BoardName[];
  filtersOpen?: boolean;
};

/** The live screen's frame and panel over fixture gyms, at one height. */
function GymMapStory({
  detent,
  target,
  zoom,
  selected,
  sameSpot,
  search = { text: '' },
  filter = {},
  pinned = GYM_FINDER_DEFAULT_PINNED_CHIPS,
  filtersOpen = false,
}: GymMapStoryProps) {
  const copy = useGymFinderCopy();
  const { colorScheme } = useTheme();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const panelRef = useRef<GymMapPanelHandle>(null);
  const mapSize = useMemo(
    () => ({ width: window.width, height: window.height - GYM_MAP_PANEL_GEOMETRY.lowVisible }),
    [window.width, window.height],
  );
  const coveredBottom =
    detent === 'low' ? 0 : window.height * GYM_MAP_PANEL_GEOMETRY.mediumFraction - GYM_MAP_PANEL_GEOMETRY.lowVisible;
  const center = cameraCenterFor(target, zoom, {
    top: insets.top + MAP_CONTROLS_HEIGHT,
    bottom: Math.max(0, coveredBottom),
  });
  const viewport = viewportForCamera(center, zoom, mapSize);
  const context = useMemo<GymModelContext>(
    () => ({ origin: STORY_LONDON, units: deviceDistanceUnits(), locale: copy.locale, backendOrigin: null }),
    [copy.locale],
  );
  const listed = gymsForList(STORY_GYMS, viewport, STORY_LONDON, filter);
  const query = search.picked ? '' : search.text.trim();
  const suggestions = query
    ? rankSearchSuggestions(query, STORY_INDEX, search.places ?? [], STORY_LONDON, { maxGyms: 3, maxPlaces: 3 })
    : [];
  const state = resolveFinderState({
    snapshotStatus: 'ready',
    online: true,
    cachedAt: '2026-12-22T12:00:00Z',
    permission: 'granted',
    zoom,
    inView: listed.length,
    matched: listed.length,
    query: '',
    placesStatus: 'idle',
    locale: copy.locale,
  });
  const listsArea = state.key === 'area' || state.key === 'truncated';
  const areaGyms = listsArea ? listed.slice(0, MAX_LISTED_IN_VIEW).map(({ gym }) => gym) : [];
  const rows = (sameSpot ?? areaGyms).map((gym) => deriveGymRowModel(gym, context));
  const pins = nativeMapPins(
    mapMarkers(STORY_GYMS, viewport, { selectedSlug: selected?.slug ?? null, coarsened: false, filter }),
    {
      scheme: colorScheme === 'light' ? 'lightMap' : 'darkMap',
      selectedSlug: selected?.slug ?? null,
      clusterTitle: (count) => copy.render(copyRef(GYM_FINDER_COPY.map.cluster, { count })),
    },
  );

  useEffect(() => {
    panelRef.current?.snapTo(detent);
  }, [detent]);

  return (
    <GymMapView
      copy={copy}
      map={
        <GymMapCanvas
          initialCamera={{ latitude: center.lat, longitude: center.lng, zoom }}
          mapWidth={mapSize.width}
          pins={pins}
          showsUserLocation
          userLocation={STORY_USER}
          onSettle={noop}
          onPinPress={noop}
          onUnavailable={noop}
        />
      }
      mapHeight={mapSize.height}
      locateIcon="location.fill"
      onClose={noop}
      onLocate={noop}
      panelRef={panelRef}
      search={
        <GymMapSearch
          text={search.text}
          query={query}
          picked={search.picked ?? false}
          listOpen={search.listOpen ?? false}
          isGeocoding={false}
          suggestions={suggestions}
          onChangeText={noop}
          onSubmit={noop}
          clear={noop}
          recents={STORY_RECENTS}
          yourGyms={[STORY_EUSTON_WALL]}
          units={context.units}
          copy={copy}
          suggestionsBottom={gymMapSuggestionsBottom(window.height, insets.top)}
          onPick={noop}
          onPickRecent={noop}
          onPickGym={noop}
          onNearMe={noop}
          onFocusChange={noop}
        />
      }
      chips={
        <GymFinderChipRow filter={filter} pinned={pinned} copy={copy} onOpenFilters={noop} onToggleBoardType={noop} />
      }
      status={
        sameSpot ? (
          <GymMapSameSpotHeader count={sameSpot.length} copy={copy} onClose={noop} />
        ) : (
          <GymMapStatus state={state} handlers={NO_ACTIONS} copy={copy} />
        )
      }
      rows={rows}
      onPressRow={noop}
      onPressInRow={noop}
      card={
        selected ? (
          <GymPlaceCardView
            model={deriveGymCardModel({
              gym: selected,
              context,
              detail: STORY_EUSTON_DETAIL,
              boards: STORY_EUSTON_BOARDS,
              boardsStatus: 'ready',
            })}
            copy={copy}
            usableBoards={EUSTON_USABLE}
            onClose={noop}
            onUse={noop}
            onSeeGym={noop}
            onClaim={noop}
          />
        ) : null
      }
    >
      <GymFinderFiltersSheet
        visible={filtersOpen}
        onClose={noop}
        filter={filter}
        actions={NO_FILTER_ACTIONS}
        gymsInView={gymsInBounds(STORY_GYMS, viewport.bounds)}
        pinned={pinned}
        onTogglePin={noop}
        copy={copy}
      />
    </GymMapView>
  );
}

const stories: StoryModule = {
  title: 'Gym map',
  stories: {
    half: {
      name: 'Half height over London (mock 1)',
      layout: 'fullscreen',
      render: () => <GymMapStory detent="medium" target={STORY_LONDON} zoom={11} />,
    },
    peek: {
      name: 'Peek over London',
      layout: 'fullscreen',
      render: () => <GymMapStory detent="low" target={STORY_LONDON} zoom={11} />,
    },
    full: {
      name: 'Full height list',
      layout: 'fullscreen',
      render: () => <GymMapStory detent="high" target={STORY_LONDON} zoom={11} />,
    },
    'place-card': {
      name: 'EustonWall place card (mock 3)',
      layout: 'fullscreen',
      render: () => (
        <GymMapStory
          detent="medium"
          target={{ lat: STORY_EUSTON_WALL.lat, lng: STORY_EUSTON_WALL.lng }}
          zoom={14}
          selected={STORY_EUSTON_WALL}
        />
      ),
    },
    'same-spot': {
      name: 'A same-spot cluster lists its gyms, zoomed out',
      layout: 'fullscreen',
      render: () => (
        <GymMapStory detent="medium" target={{ lat: 53.5, lng: -2.2 }} zoom={5} sameSpot={STORY_GYMS.slice(0, 2)} />
      ),
    },
    'zoomed-out': {
      name: 'Peek zoomed out past the list (mock 5)',
      layout: 'fullscreen',
      render: () => <GymMapStory detent="low" target={{ lat: 53.5, lng: -2.2 }} zoom={4} />,
    },
    country: {
      name: 'Peek at zoom 5',
      layout: 'fullscreen',
      render: () => <GymMapStory detent="low" target={{ lat: 53.5, lng: -2.2 }} zoom={5} />,
    },
    'search-euston': {
      name: '"Euston" typed: EustonWall is row 1, Enter opens it',
      layout: 'fullscreen',
      render: () => (
        <GymMapStory
          detent="high"
          target={STORY_LONDON}
          zoom={11}
          search={{ text: 'Euston', listOpen: true, places: [EUSTON_TOWN] }}
        />
      ),
    },
    'enter-euston': {
      name: 'After Enter on "Euston": EustonWall open',
      layout: 'fullscreen',
      render: () => (
        <GymMapStory
          detent="medium"
          target={{ lat: STORY_EUSTON_WALL.lat, lng: STORY_EUSTON_WALL.lng }}
          zoom={14}
          selected={STORY_EUSTON_WALL}
          search={{ text: 'EustonWall', picked: true }}
        />
      ),
    },
    'empty-focus': {
      name: 'Empty field focused: near me, recents, your gyms',
      layout: 'fullscreen',
      render: () => <GymMapStory detent="high" target={STORY_LONDON} zoom={11} search={{ text: '', listOpen: true }} />,
    },
    filters: {
      name: 'Filters with Kilter picked',
      layout: 'fullscreen',
      render: () => (
        <GymMapStory detent="medium" target={STORY_LONDON} zoom={11} filter={{ boardTypes: ['kilter'] }} filtersOpen />
      ),
    },
    'pinned-chips': {
      name: 'Chips with a long-tail type pinned and two filters on',
      layout: 'fullscreen',
      render: () => (
        <GymMapStory
          detent="medium"
          target={STORY_LONDON}
          zoom={11}
          pinned={['kilter', 'tension', 'moonboard', 'decoy']}
          filter={{ boardTypes: ['kilter'], multiBoardTypeOnly: true }}
        />
      ),
    },
  },
};

export default stories;
