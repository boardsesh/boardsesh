import { importSettingOnce } from '../settings/import-once';
import { getSetting } from '../settings/hooks';
import { migrateHomeSectionsV1 } from './home-sections-migration';
import {
  hasOptionalSectionOn,
  isSameSectionLayout,
  type SectionLayout,
  type SectionLayoutSpec,
} from './section-layout';
import { createSectionLayoutStore, settingsLayoutStorage, useSectionLayout } from './section-layout-store';

// The sections Home shows, and in what order (Home v3, #9611). From the top: your
// crew now, Jump back in, new beta for your projects, Fresh beta, This week, the
// week on your board, your gym, your projects, Climb later, New benchmarks, At
// your level, then the feed. Session starts hidden: Jump back in holds the way to
// start one.
//
// Jump back in is pinned: it can't be hidden, and only the crew row can sit above
// it, so the way back to climbing is always on the first screen.
//
// A climber who customised Home keeps their layout: a stored record holds every
// section's switch and place, so a new default order or switch reaches only
// climbers on the defaults (stored as `null`). A section added in a later release
// takes its default place and switch, also for a climber who customised Home. It
// stays off for a climber who switched everything off (#9252).
//
// Fresh beta starts shown where the server says there is a feed of videos for the
// climber's board (docs/product/video-feed.md). Whoever set its switch keeps it.
//
// The feed stays last: it scrolls forever, so nothing could sit under it.

export const HOME_SECTION_IDS = [
  'rings',
  'jumpBackIn',
  'projectBeta',
  'beta',
  'week',
  'boardWeek',
  'gym',
  'projects',
  'climbLater',
  'newBenchmarks',
  'playlists',
  'session',
  'feed',
] as const;
export type HomeSectionId = (typeof HOME_SECTION_IDS)[number];
/** The sections drawn above the feed; the feed is the list itself. */
export type HomeTopSectionId = Exclude<HomeSectionId, 'feed'>;

/**
 * Sections that have their place and draw nothing yet. Customize Home leaves
 * their rows out. The PR that builds one takes it out of here.
 */
export const HOME_SECTIONS_NOT_BUILT: ReadonlySet<HomeSectionId> = new Set(['projectBeta', 'boardWeek', 'gym']);

export function isHomeSectionBuilt(sectionId: HomeSectionId): boolean {
  return !HOME_SECTIONS_NOT_BUILT.has(sectionId);
}

/**
 * A Customize Home row: a section, or one of Home's notices. A notice is not a
 * section: it sits above them (`lib/home-notices.ts`, one at a time) and only
 * shows for a while, so it has a switch and no place to move to. The logbook
 * import shows while an import copies or has just landed; the year recap in
 * December and January.
 */
export type HomeNoticeRowId = 'logbookImport' | 'yearRecap';
export type HomeCustomizeRowId = HomeSectionId | HomeNoticeRowId;

function isTopSection(sectionId: HomeSectionId): sectionId is HomeTopSectionId {
  return sectionId !== 'feed';
}

export const HOME_SECTIONS: SectionLayoutSpec<HomeSectionId> = {
  ids: HOME_SECTION_IDS,
  defaults: {
    order: HOME_SECTION_IDS,
    visible: {
      rings: true,
      jumpBackIn: true,
      projectBeta: true,
      beta: false,
      week: true,
      boardWeek: true,
      gym: true,
      projects: true,
      climbLater: true,
      newBenchmarks: true,
      playlists: true,
      session: false,
      feed: true,
    },
  },
  lockedLast: 'feed',
  pinned: ['jumpBackIn'],
  mayPrecedePinned: ['rings'],
};

/** What "Focused" shows: the way back to climbing, new beta for your projects, your week and the feed. */
const FOCUSED_VISIBILITY: Readonly<Record<HomeSectionId, boolean>> = {
  rings: false,
  jumpBackIn: true,
  projectBeta: true,
  beta: false,
  week: true,
  boardWeek: false,
  gym: false,
  projects: false,
  climbLater: false,
  newBenchmarks: false,
  playlists: false,
  session: false,
  feed: true,
};

/** The Focused preset, keeping the climber's order. */
export function focusedHomeLayout(current: SectionLayout<HomeSectionId>): SectionLayout<HomeSectionId> {
  return { order: current.order, visible: FOCUSED_VISIBILITY };
}

export function isFocusedHomeLayout(layout: SectionLayout<HomeSectionId>): boolean {
  return isSameSectionLayout(layout, focusedHomeLayout(layout));
}

export function isDefaultHomeLayout(layout: SectionLayout<HomeSectionId>): boolean {
  return isSameSectionLayout(layout, homeSectionsStore.getDefaults());
}

/** Which preset a layout matches, for the value beside Settings › Home. */
export type HomeLayoutPreset = 'default' | 'focused' | 'custom';

export function homeLayoutPreset(layout: SectionLayout<HomeSectionId>): HomeLayoutPreset {
  if (isDefaultHomeLayout(layout)) {
    return 'default';
  }
  return isFocusedHomeLayout(layout) ? 'focused' : 'custom';
}

/** The sections above the feed that are switched on, in order. */
export function visibleTopHomeSections(layout: SectionLayout<HomeSectionId>): HomeTopSectionId[] {
  return layout.order.filter(isTopSection).filter((sectionId) => layout.visible[sectionId]);
}

/** Whether the climber switched off everything above the feed that has a switch. */
export function isHomeEmptied(layout: SectionLayout<HomeSectionId>): boolean {
  return !hasOptionalSectionOn(HOME_SECTIONS, layout.visible);
}

export const homeSectionsStore = createSectionLayoutStore({
  ...settingsLayoutStorage('homeSectionsV2'),
  spec: HOME_SECTIONS,
  changingDefaults: ['beta'],
  notBuilt: [...HOME_SECTIONS_NOT_BUILT],
  read: importSettingOnce('homeSectionsV2', () => migrateHomeSectionsV1(HOME_SECTIONS, getSetting('homeSectionsV1'))),
});

export function useHomeSectionLayout(): SectionLayout<HomeSectionId> {
  return useSectionLayout(homeSectionsStore);
}

/** Whether Fresh beta shows for a climber who never touched its switch. Not kept: every account and launch asks again. */
export function showFreshBetaByDefault(isShown: boolean): void {
  homeSectionsStore.setDefaultVisible('beta', isShown);
}
