import { isSameSectionLayout, type SectionLayout, type SectionLayoutSpec } from './section-layout';
import { createSectionLayoutStore, settingsLayoutStorage, useSectionLayout } from './section-layout-store';

// The sections the one-scroll Profile shows under its hero, and in what order
// (#8682). Built on the same store as Home (#6289): a climber who never edits
// follows a later release's defaults, and a section added later takes its
// default place without moving the climber's own order around it.
//
// Only sections the screen can draw are listed. Playlists and beta videos
// reuse the old Progress tab's shelves; Benchmarks loads its own query and
// hides when the scope's boards have no list or no benchmark send. The three
// that load on their own sit last by default, under the sections the summary
// draws at once, so a late answer never pushes a drawn section down.
// Projects, climbs set, boards and angles
// have no Profile card yet; each joins this list in the release that draws it,
// so nobody can switch on a row that shows nothing.
//
// The import hint is not here: it is not a section a climber arranges. It sits
// first when it applies and goes away with its own close button.

export const PROFILE_SECTION_IDS = [
  'topSends',
  'grades',
  'climbingDays',
  'months',
  'sessions',
  'logbook',
  'benchmarks',
  'playlists',
  'betaVideos',
] as const;
export type ProfileSectionId = (typeof PROFILE_SECTION_IDS)[number];

export const PROFILE_SECTIONS: SectionLayoutSpec<ProfileSectionId> = {
  ids: PROFILE_SECTION_IDS,
  defaults: {
    order: PROFILE_SECTION_IDS,
    visible: {
      topSends: true,
      grades: true,
      benchmarks: true,
      climbingDays: true,
      months: true,
      sessions: true,
      logbook: true,
      playlists: true,
      betaVideos: true,
    },
  },
};

/** The switched-on sections, in order. A hidden section mounts nothing. */
export function visibleProfileSections(layout: SectionLayout<ProfileSectionId>): ProfileSectionId[] {
  return layout.order.filter((sectionId) => layout.visible[sectionId]);
}

export function isDefaultProfileLayout(layout: SectionLayout<ProfileSectionId>): boolean {
  return isSameSectionLayout(layout, PROFILE_SECTIONS.defaults);
}

/** What one edit did, for `Profile Sections Edited`: how many sections are hidden now, and whether the order moved. */
export type ProfileSectionsEdit = { hiddenCount: number; reordered: boolean };

export function describeProfileSectionsEdit(
  before: SectionLayout<ProfileSectionId>,
  after: SectionLayout<ProfileSectionId>,
): ProfileSectionsEdit {
  const hiddenCount = after.order.filter((sectionId) => !after.visible[sectionId]).length;
  const reordered = before.order.some((sectionId, index) => after.order[index] !== sectionId);
  return { hiddenCount, reordered };
}

export const profileSectionsStore = createSectionLayoutStore({
  spec: PROFILE_SECTIONS,
  ...settingsLayoutStorage('profileSectionsV1'),
});

export function useProfileSectionLayout(): SectionLayout<ProfileSectionId> {
  return useSectionLayout(profileSectionsStore);
}
