import { isSameSectionLayout, type SectionLayout, type SectionLayoutSpec } from './section-layout';
import { createSectionLayoutStore, settingsLayoutStorage, useSectionLayout } from './section-layout-store';

// The sections Home shows, and in what order (#6289). The default is the Home
// redesign's (#7688): This week (#7690), Session, Climbing now, Back to your
// projects (#7691, which draws nothing for a climber with no project), Climb
// later (#6002, which draws nothing until a climb is saved), New benchmarks
// (which draws nothing until a board gets one), At your level, then the feed.
// Your board and Fresh beta (the beta shelf Home had until #5518)
// start hidden, and "Focused" is one tap away.
//
// Climbing now stays its own rail until the Session card can lead with a live
// session and Join (#7689, waiting on the button pair in #7695).
//
// A climber who customised Home keeps their layout: a stored record holds every
// section's switch and place, so a new default order or switch reaches only
// climbers on the defaults (stored as `null`). A section added in a later release takes its default place and switch, also
// for a climber who customised Home: their own order and switches stay as they
// were around it. Climb later stays off for a climber who switched everything off.
//
// Fresh beta starts shown where the server says there is a feed of videos for the
// climber's board (docs/product/video-feed.md). Whoever set its switch keeps it.
//
// The feed stays last: it scrolls forever, so nothing could sit under it.

export const HOME_SECTION_IDS = [
  'week',
  'session',
  'climbingNow',
  'projects',
  'climbLater',
  'newBenchmarks',
  'playlists',
  'board',
  'beta',
  'feed',
] as const;
export type HomeSectionId = (typeof HOME_SECTION_IDS)[number];
/** The sections drawn above the feed; the feed is the list itself. */
export type HomeTopSectionId = Exclude<HomeSectionId, 'feed'>;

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
      week: true,
      session: true,
      climbingNow: true,
      projects: true,
      climbLater: true,
      newBenchmarks: true,
      playlists: true,
      board: false,
      beta: false,
      feed: true,
    },
  },
  lockedLast: 'feed',
};

/** What "Focused" shows: your week, your projects, saved climbs, new benchmarks and the three cards, without the feed and Climbing now. */
const FOCUSED_VISIBILITY: Readonly<Record<HomeSectionId, boolean>> = {
  week: true,
  projects: true,
  climbLater: true,
  newBenchmarks: true,
  board: true,
  session: true,
  playlists: true,
  climbingNow: false,
  beta: false,
  feed: false,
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

/**
 * A climber who switched every section off has an empty Home, which says so.
 * Climb later draws nothing until a climb is saved, so switched on by default it
 * would leave that Home blank: it stays off for them.
 */
function withClimbLaterOffOnEmptyHome(stored: unknown): unknown {
  if (typeof stored !== 'object' || stored === null || !('visible' in stored)) {
    return stored;
  }
  const { visible } = stored;
  if (typeof visible !== 'object' || visible === null || 'climbLater' in visible) {
    return stored;
  }
  const switches = Object.values(visible);
  return switches.length > 0 && switches.every((isOn) => isOn === false)
    ? { ...stored, visible: { ...visible, climbLater: false } }
    : stored;
}

const homeSectionsStorage = settingsLayoutStorage('homeSectionsV1');

export const homeSectionsStore = createSectionLayoutStore({
  spec: HOME_SECTIONS,
  changingDefaults: ['beta'],
  read: () => withClimbLaterOffOnEmptyHome(homeSectionsStorage.read()),
  write: homeSectionsStorage.write,
});

export function useHomeSectionLayout(): SectionLayout<HomeSectionId> {
  return useSectionLayout(homeSectionsStore);
}

/** Whether Fresh beta shows for a climber who never touched its switch. Not kept: every account and launch asks again. */
export function showFreshBetaByDefault(isShown: boolean): void {
  homeSectionsStore.setDefaultVisible('beta', isShown);
}
