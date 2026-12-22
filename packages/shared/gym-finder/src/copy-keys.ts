/**
 * The `gymFinder` i18n namespace, as keys. This package never returns English:
 * models hand back a {@link CopyRef} (key + params) and each client translates it
 * with its own catalog. Slice 2b writes the six catalogs from this list; the
 * en-US copy each key takes (verdict §3, §4.2, §2.3) is in the comment beside it.
 *
 * Keys marked "plural" take `count` and need i18next plural forms
 * (`_one`/`_other`, plus whatever the locale's rules add).
 *
 * Brand and product names ("Kilter", "Original 12×12") never go through a key:
 * they arrive as plain text segments.
 */
import type { DistanceCopyKey, FormattedDistance } from './distance';

export const GYM_FINDER_COPY = {
  row: {
    runByGym: 'row.runByGym', // "Run by the gym"
    homeWall: 'row.homeWall', // "Home wall"
    moreBoards: 'row.moreBoards', // plural: "+{{count}} more boards"
  },
  board: {
    adjustable: 'board.adjustable', // "adjustable"
    fixedAt: 'board.fixedAt', // "fixed at {{angle}}°"
    fixed: 'board.fixed', // "fixed angle"
    notConfirmed: 'board.notConfirmed', // "setup not confirmed"
    count: 'board.count', // plural: "{{count}} boards" (only ever 2 or more)
  },
  card: {
    runByGym: 'card.runByGym', // "Run by the gym"
    climberListed: 'card.climberListed', // "Added by a climber"
    unclaimed: 'card.unclaimed', // "Not claimed yet"
    boards: 'card.boards', // "Boards ({{count}})"
    sourceListing: 'card.sourceListing', // "From the gym's public board listing"
    sourceOwner: 'card.sourceOwner', // "Set up on Boardsesh"
    sourceNotConfirmed: 'card.sourceNotConfirmed', // "Setup not confirmed"
    approximate: 'card.approximate', // "Location is approximate"
    boardsNeedConnection: 'card.boardsNeedConnection', // "Board list needs a connection"
    website: 'card.website', // "Website"
    claim: 'card.claim', // "Run this gym? Claim it"
    close: 'card.close', // accessibility label of the card's ✕: "Close"
  },
  action: {
    directions: 'action.directions', // "Directions"
    seeGym: 'action.seeGym', // "See gym"
    use: 'action.use', // "Use"
    retry: 'action.retry', // "Try again"
    allow: 'action.allow', // "Allow"
    openSettings: 'action.openSettings', // "Open Settings"
    goThere: 'action.goThere', // "Go there"
    addGym: 'action.addGym', // "Add your gym"
    clearFilters: 'action.clearFilters', // "Clear filters"
    searchAllListings: 'action.searchAllListings', // "Search all listings"
  },
  distance: {
    m: 'distance.m', // "{{value}} m"
    km: 'distance.km', // "{{value}} km"
    mi: 'distance.mi', // "{{value}} mi"
    underM: 'distance.underM', // "Under {{value}} m"
    underMi: 'distance.underMi', // "Under {{value}} mi"
    aboutKm: 'distance.aboutKm', // "About {{value}} km"
    aboutMi: 'distance.aboutMi', // "About {{value}} mi"
  },
  state: {
    loading: 'state.loading', // screen reader: "Loading gyms"
    errorTitle: 'state.errorTitle', // "Couldn't load gyms"
    errorBody: 'state.errorBody', // "Check your connection and try again."
    errorCached: 'state.errorCached', // "Couldn't refresh · Try again"
    offlineCached: 'state.offlineCached', // "Offline · gyms as of {{time}}"
    offlineTitle: 'state.offlineTitle', // "No signal"
    offlineBody: 'state.offlineBody', // "Gyms load when you're back online."
    locationAskTitle: 'state.locationAskTitle', // "See gyms near you"
    locationAskBody: 'state.locationAskBody', // "Sorts gyms by distance. Search works without it."
    locationDeniedTitle: 'state.locationDeniedTitle', // "Location is off for Boardsesh"
    locationDeniedBody: 'state.locationDeniedBody', // "Search a town, or turn it on in Settings."
    zoomedOutTitle: 'state.zoomedOutTitle', // plural: "{{count}} gyms on the map"
    zoomedOutBody: 'state.zoomedOutBody', // "Zoom in or search a town to see them listed."
    area: 'state.area', // plural: "{{count}} gyms in this area"
    emptyAreaTitle: 'state.emptyAreaTitle', // "No gyms in this area"
    emptyAreaClosest: 'state.emptyAreaClosest', // "Closest: {{name}}, {{distance}}"
    filteredEmptyTitle: 'state.filteredEmptyTitle', // "No gyms here match your filters"
    filteredEmptyBody: 'state.filteredEmptyBody', // plural: "{{count}} without filters"
    noMatch: 'state.noMatch', // "No gym or town called "{{query}}""
    allListings: 'state.allListings', // over every listing for a search: "All listings: “{{query}}”"
    allListingsEmpty: 'state.allListingsEmpty', // none there either: "Nothing listed as “{{query}}”"
    allListingsTruncated: 'state.allListingsTruncated', // the server matched more than it sent: "Showing {{shown}} of {{total}}. …"
    townsOffline: 'state.townsOffline', // "No gym called "{{query}}" here. Searching towns needs a connection."
    townsFailed: 'state.townsFailed', // "No gym called "{{query}}". Couldn't search towns."
    truncated: 'state.truncated', // "Showing the {{shown}} closest of {{total}}. Zoom in to see the rest."
    sameSpot: 'state.sameSpot', // plural: a tapped cluster whose gyms share one spot, "{{count}} gyms share this spot"
  },
  search: {
    placeholder: 'search.placeholder', // "Search gyms or towns"
    nearMe: 'search.nearMe', // "Gyms near me"
    recent: 'search.recent', // "Recent"
    yourGyms: 'search.yourGyms', // "Your gyms"
    postcodeOnWeb: 'search.postcodeOnWeb', // "Postcodes work in the app. Try the town name."
  },
  filters: {
    title: 'filters.title', // "Filters"
    titleWithCount: 'filters.titleWithCount', // the Filters chip with filters on: "Filters · {{count}}"
    subtitle: 'filters.subtitle', // plural: "{{count}} gyms"
    reset: 'filters.reset', // "Reset"
    board: 'filters.board', // "Board"
    setup: 'filters.setup', // "{{brand}} setup"
    layout: 'filters.layout', // "Layout"
    size: 'filters.size', // "Size"
    angle: 'filters.angle', // "Angle"
    adjustable: 'filters.adjustable', // "Adjustable"
    fixed: 'filters.fixed', // "Fixed"
    confirmedCaption: 'filters.confirmedCaption', // "Counts only boards with a confirmed setup: {{confirmed}} of {{total}} {{brand}} gyms here."
    includeUnconfirmed: 'filters.includeUnconfirmed', // "Include gyms that haven't confirmed their setup"
    moonboardNotice: 'filters.moonboardNotice', // "MoonBoard gyms don't list their set or angle yet."
    more: 'filters.more', // "More"
    multiBoardType: 'filters.multiBoardType', // "Two or more board types"
    showHomeWalls: 'filters.showHomeWalls', // "Show home walls"
    homeWallCount: 'filters.homeWallCount', // plural: under "Show home walls", "{{count}} home walls"
  },
  map: {
    close: 'map.close', // accessibility label of the map's ✕: "Close map"
    locate: 'map.locate', // accessibility label of ⌖: "Show my location"
    expand: 'map.expand', // the picker's map card button that opens the full-screen map: "Open the full map"
    panel: 'map.panel', // the panel handle, an adjustable control: "Panel"
    panelLow: 'map.panelLow', // its value at the lowest height: "lowered"
    panelHalf: 'map.panelHalf', // "half height"
    panelFull: 'map.panelFull', // "full height"
    cluster: 'map.cluster', // plural: a cluster pin's label, "{{count}} gyms"
  },
} as const;

type LeafValues<Tree> = Tree extends string ? Tree : { [Key in keyof Tree]: LeafValues<Tree[Key]> }[keyof Tree];

/** Every key in the `gymFinder` namespace. */
export type GymFinderCopyKey = LeafValues<typeof GYM_FINDER_COPY>;

function collectKeys(tree: object): GymFinderCopyKey[] {
  return Object.values(tree).flatMap((value: unknown) =>
    typeof value === 'string' ? [value as GymFinderCopyKey] : collectKeys(value as object),
  );
}

/** Flat list for catalog completeness tests. */
export const GYM_FINDER_COPY_KEYS: readonly GymFinderCopyKey[] = collectKeys(GYM_FINDER_COPY);

/** Keys that take `count` and need plural forms in every catalog. */
export const GYM_FINDER_PLURAL_KEYS: readonly GymFinderCopyKey[] = [
  GYM_FINDER_COPY.row.moreBoards,
  GYM_FINDER_COPY.board.count,
  GYM_FINDER_COPY.state.zoomedOutTitle,
  GYM_FINDER_COPY.state.area,
  GYM_FINDER_COPY.state.filteredEmptyBody,
  GYM_FINDER_COPY.state.sameSpot,
  GYM_FINDER_COPY.filters.subtitle,
  GYM_FINDER_COPY.filters.homeWallCount,
  GYM_FINDER_COPY.map.cluster,
];

/** A translatable piece of copy. A param may itself be copy (a distance inside a sentence). */
export interface CopyRef {
  key: GymFinderCopyKey;
  params?: Readonly<Record<string, CopyParam>>;
}

export type CopyParam = string | number | CopyRef;

/** One piece of a line: copy to translate, or text that is never translated (a gym name, a brand). */
export type CopySegment = CopyRef | { text: string };

/** Between segments of one line: "Kilter Original 12×12 · adjustable". */
export const COPY_SEPARATOR = ' · ';

/** The client's translator, e.g. i18next's `t` bound to the `gymFinder` namespace. */
export type Translate = (key: GymFinderCopyKey, params?: Record<string, string | number>) => string;

export function copy(key: GymFinderCopyKey, params?: Record<string, CopyParam>): CopyRef {
  return params ? { key, params } : { key };
}

/** Translate a ref, translating nested refs in its params first. */
export function renderCopy(ref: CopyRef, translate: Translate): string {
  if (!ref.params) {
    return translate(ref.key);
  }
  const params: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(ref.params)) {
    params[name] = typeof value === 'object' ? renderCopy(value, translate) : value;
  }
  return translate(ref.key, params);
}

/** Translate and join a line's segments with {@link COPY_SEPARATOR}. */
export function renderSegments(segments: readonly CopySegment[], translate: Translate): string {
  return segments
    .map((segment) => ('text' in segment ? segment.text : renderCopy(segment, translate)))
    .join(COPY_SEPARATOR);
}

const DISTANCE_KEYS: Readonly<Record<DistanceCopyKey, GymFinderCopyKey>> = GYM_FINDER_COPY.distance;

/** `formatDistance`'s result as copy: "2.3 km", "Under 100 m", "About 3 km". */
export function distanceCopy(distance: FormattedDistance): CopyRef {
  return { key: DISTANCE_KEYS[distance.key], params: { value: distance.value } };
}
