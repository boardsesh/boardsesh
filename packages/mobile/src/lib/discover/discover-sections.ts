import { isSameSectionLayout, type SectionLayout, type SectionLayoutSpec } from '../section-layout';
import { createSectionLayoutStore, settingsLayoutStorage, useSectionLayout } from '../section-layout-store';

// The shelves the Discover hub shows, and in what order (#6726, #8387). Every
// shelf can be hidden, For you and the community shelves included, and a hidden
// shelf does no fetch work: the hub never starts its query.
//
// Saved leads, then your own playlists, For you, climbers you follow, then the
// community shelves named after the board ("Popular on Kilter Original").
// Nothing is locked last: the hub has no endless feed.

export const DISCOVER_SECTION_IDS = ['saved', 'mine', 'forYou', 'following', 'popular', 'new'] as const;
export type DiscoverSectionId = (typeof DISCOVER_SECTION_IDS)[number];

export const DISCOVER_SECTIONS: SectionLayoutSpec<DiscoverSectionId> = {
  ids: DISCOVER_SECTION_IDS,
  defaults: {
    order: DISCOVER_SECTION_IDS,
    visible: {
      saved: true,
      mine: true,
      forYou: true,
      following: true,
      popular: true,
      new: true,
    },
  },
};

export function isDefaultDiscoverLayout(layout: SectionLayout<DiscoverSectionId>): boolean {
  return isSameSectionLayout(layout, DISCOVER_SECTIONS.defaults);
}

export const discoverSectionsStore = createSectionLayoutStore({
  spec: DISCOVER_SECTIONS,
  ...settingsLayoutStorage('discoverSectionsV1'),
});

export function useDiscoverSectionLayout(): SectionLayout<DiscoverSectionId> {
  return useSectionLayout(discoverSectionsStore);
}
