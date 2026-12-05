import { isSameSectionLayout, type SectionLayout, type SectionLayoutSpec } from '../section-layout';
import { createSectionLayoutStore, settingsLayoutStorage, useSectionLayout } from '../section-layout-store';

// The shelves the Discover hub shows, and in what order (#6726, #8387). Every
// shelf can be hidden, For you and the community shelves included, and a hidden
// shelf does no fetch work: the hub never starts its query.
//
// Saved leads, then your own playlists, For you, the playlists Boardsesh builds
// for the board, climbers you follow, then the community shelves named after the
// board ("Popular on Kilter Original"). Made by Boardsesh sits beside For you:
// both are lists the app builds, so the climber-made shelves stay together
// below them. Nothing is locked last: the hub has no endless feed.

export const DISCOVER_SECTION_IDS = [
  'saved',
  'mine',
  'forYou',
  'madeByBoardsesh',
  'following',
  'popular',
  'new',
] as const;
export type DiscoverSectionId = (typeof DISCOVER_SECTION_IDS)[number];

export const DISCOVER_SECTIONS: SectionLayoutSpec<DiscoverSectionId> = {
  ids: DISCOVER_SECTION_IDS,
  defaults: {
    order: DISCOVER_SECTION_IDS,
    visible: {
      saved: true,
      mine: true,
      forYou: true,
      madeByBoardsesh: true,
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
