// Mobile port of web's `packages/web/app/lib/smart-playlists.ts`. Same presets,
// slugs, icons, and i18n keys; colours are inlined as the hex values from the
// web theme tokens (mobile has no MUI `themeTokens`). Used by the Discover
// library screen to render the "Your Picks" smart-playlist grid and by the
// smart-playlist detail screen to resolve a type's presentation.

import type { SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';

export type SmartPlaylistSlug =
  | 'created-climbs'
  | 'five-stars'
  | 'most-repeated'
  | 'projects'
  | 'climb-later'
  | 'crowd-favorites'
  | 'hidden-gems'
  | 'at-your-level'
  | 'trending'
  | 'fresh';

export type SmartPlaylistPresentation = {
  type: SmartPlaylistType;
  slug: SmartPlaylistSlug;
  /** Emoji rendered centered on the preview square. */
  icon: string;
  /** Tile background tint (hex, mirrors the web theme token). */
  color: string;
  /** i18n key under the `playlists` namespace for the card / page title. */
  titleI18nKey: string;
  /** i18n key for a one-line description shown on the detail page header. */
  descriptionI18nKey: string;
};

export const SMART_PLAYLISTS: SmartPlaylistPresentation[] = [
  {
    type: 'CREATED_CLIMBS',
    slug: 'created-climbs',
    icon: '🛠️',
    color: '#9C27B0',
    titleI18nKey: 'library.smart.createdClimbs.title',
    descriptionI18nKey: 'library.smart.createdClimbs.description',
  },
  {
    type: 'RECOMMENDED_CROWD_FAVORITES',
    slug: 'crowd-favorites',
    icon: '🔥',
    color: '#d65a4f',
    titleI18nKey: 'library.smart.crowdFavorites.title',
    descriptionI18nKey: 'library.smart.crowdFavorites.description',
  },
  {
    type: 'RECOMMENDED_HIDDEN_GEMS',
    slug: 'hidden-gems',
    icon: '💎',
    color: '#9C27B0',
    titleI18nKey: 'library.smart.hiddenGems.title',
    descriptionI18nKey: 'library.smart.hiddenGems.description',
  },
  {
    type: 'RECOMMENDED_AT_LEVEL',
    slug: 'at-your-level',
    icon: '📈',
    color: '#5fb27a',
    titleI18nKey: 'library.smart.atYourLevel.title',
    descriptionI18nKey: 'library.smart.atYourLevel.description',
  },
  {
    type: 'RECOMMENDED_TRENDING',
    slug: 'trending',
    icon: '🚀',
    color: '#d65a4f',
    titleI18nKey: 'library.smart.trending.title',
    descriptionI18nKey: 'library.smart.trending.description',
  },
  {
    type: 'RECOMMENDED_FRESH',
    slug: 'fresh',
    icon: '🌱',
    color: '#FBBF24',
    titleI18nKey: 'library.smart.fresh.title',
    descriptionI18nKey: 'library.smart.fresh.description',
  },
  {
    type: 'FIVE_STARS',
    slug: 'five-stars',
    icon: '⭐',
    color: '#FBBF24', // themeTokens.colors.amber
    titleI18nKey: 'library.smart.fiveStars.title',
    descriptionI18nKey: 'library.smart.fiveStars.description',
  },
  {
    type: 'MOST_REPEATED',
    slug: 'most-repeated',
    icon: '🔁',
    color: '#9C27B0', // themeTokens.colors.purple
    titleI18nKey: 'library.smart.mostRepeated.title',
    descriptionI18nKey: 'library.smart.mostRepeated.description',
  },
  {
    type: 'PROJECTS',
    slug: 'projects',
    icon: '🎯',
    color: '#2563EB', // blue — distinct from the amber/purple/pink presets
    titleI18nKey: 'library.smart.projects.title',
    descriptionI18nKey: 'library.smart.projects.description',
  },
  {
    type: 'CLIMB_LATER',
    slug: 'climb-later',
    icon: '🔖',
    color: '#5B22F2', // brand violet, as the save button
    titleI18nKey: 'library.smart.climbLater.title',
    descriptionI18nKey: 'library.smart.climbLater.description',
  },
];

const BY_TYPE = new Map<SmartPlaylistType, SmartPlaylistPresentation>(
  SMART_PLAYLISTS.map((preset) => [preset.type, preset]),
);

/**
 * Where a smart-playlist open came from, for `Smart Playlist Opened`. The
 * screen event keeps `[type]` verbatim, so without this a Climb later open
 * cannot be told from any other smart list, or its entry point named.
 */
export type SmartPlaylistOpenSource = (typeof OPEN_SOURCES)[number];

/**
 * `climbs_menu` is the Climbs list's own ⋯, `climb_menu` one climb's menu.
 * `climb_menu`, `video`, `player`, `feed`, `session` and `logbook` are "See list" after a save there, and
 * `climbs_shelf` is the shelf above the Climbs list: all for Climb later (#6002), as is `intro`,
 * the one-time sheet that says favorites became it.
 */
const OPEN_SOURCES = [
  'discover',
  'home',
  'climbs_menu',
  'climbs_shelf',
  'climb_menu',
  'player',
  'video',
  'feed',
  'session',
  'logbook',
  'intro',
  'other',
] as const;

/** A deep link or an old caller carries no source: that reads as `other`. */
export function parseSmartPlaylistOpenSource(raw: unknown): SmartPlaylistOpenSource {
  return OPEN_SOURCES.find((source) => source === raw) ?? 'other';
}

/** The board a recommendation is for, where the caller has one in mind. */
export type SmartPlaylistBoard = { boardUuid: string; sizeId: number; angle: number };

/** The smart-playlist detail route, tagged with the surface that opened it. */
export function smartPlaylistHref(
  type: SmartPlaylistType,
  source: SmartPlaylistOpenSource,
  board?: SmartPlaylistBoard,
) {
  return { pathname: '/(tabs)/discover/smart/[type]', params: { type, source, ...board } } as const;
}

/**
 * My climbs (CREATED_CLIMBS) opened on one side. Route params, for any caller
 * that links here (the Climbs ⋯ "My drafts" row, the creator's close toast):
 * - `segment`: `drafts` or `published`. Without it the page opens on Published,
 *   or on Drafts for a climber who has published nothing.
 * - `highlight`: a climb uuid whose row the page marks as selected, so a
 *   just-saved draft is easy to spot (drafts list last edited first, so it is
 *   the top row anyway).
 */
export function myClimbsHref(segment: 'published' | 'drafts', source: SmartPlaylistOpenSource, highlight?: string) {
  return {
    pathname: '/(tabs)/discover/smart/[type]',
    params: { type: 'CREATED_CLIMBS', source, segment, ...(highlight ? { highlight } : {}) },
  } as const;
}

/**
 * A smart list's cover key (`@boardsesh/playlist-covers` picks a grey list's
 * colour by it): one per type, so Climb later looks the same on every card and
 * on its own page.
 */
export function smartPlaylistCoverId(type: SmartPlaylistType): string {
  return `smart:${type}`;
}

/**
 * Resolve a smart-playlist type to its presentation, or null when unknown.
 * LIKED_CLIMBS, the old hearts, became Climb later (#6002), so a link to it from
 * before opens that list: the page reads the type off what this returns. The list
 * called Liked Climbs now is FIVE_STARS, and an old link must not open it.
 */
export function smartPlaylistByType(type: string): SmartPlaylistPresentation | null {
  return BY_TYPE.get(type === 'LIKED_CLIMBS' ? 'CLIMB_LATER' : (type as SmartPlaylistType)) ?? null;
}

/**
 * The smart lists computed from a climber's own logbook and saves. No page shows
 * LIKED_CLIMBS any more, but the server still has it. Only these take a sort
 * and filters, and only these list their setters (#6651): the RECOMMENDED_*
 * lists are already ranked for the climber, and the server rejects a view on one.
 */
export const LOGBOOK_SMART_TYPES = [
  'LIKED_CLIMBS',
  'CLIMB_LATER',
  'FIVE_STARS',
  'PROJECTS',
  'MOST_REPEATED',
] as const satisfies readonly SmartPlaylistType[];
export type LogbookSmartType = (typeof LOGBOOK_SMART_TYPES)[number];

export function isLogbookSmartType(type: string): type is LogbookSmartType {
  return (LOGBOOK_SMART_TYPES as readonly string[]).includes(type);
}
