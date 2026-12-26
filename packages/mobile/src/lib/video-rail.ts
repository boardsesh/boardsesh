import { visibleSectionIds, type SectionLayout, type SectionLayoutSpec } from './section-layout';
import { createSectionLayoutStore, settingsLayoutStorage, useSectionLayout } from './section-layout-store';

/** The buttons beside a video posted here, from the top. ✕ and ⋯ are not among them: ⋯ is how a hidden one is reached. */
export const RAIL_BUTTON_IDS = ['like', 'comments', 'compare', 'climbLater', 'climb'] as const;
export type RailButtonId = (typeof RAIL_BUTTON_IDS)[number];
export type RailLayout = SectionLayout<RailButtonId>;

export const RAIL_BUTTONS: SectionLayoutSpec<RailButtonId> = {
  ids: RAIL_BUTTON_IDS,
  defaults: {
    order: RAIL_BUTTON_IDS,
    visible: { like: true, comments: true, compare: true, climbLater: true, climb: true },
  },
};

export const videoRailStore = createSectionLayoutStore({
  spec: RAIL_BUTTONS,
  ...settingsLayoutStorage('videoRailButtonsV1'),
});

export const useRailLayout = (): RailLayout => useSectionLayout(videoRailStore);

/** The buttons this climber can have on some video at all. The others are on none, whatever they chose. */
export type OfferedRailButtons = { comments: boolean; compare: boolean; climbLater: boolean };
export const isRailButtonOffered = (id: RailButtonId, { comments, compare, climbLater }: OfferedRailButtons): boolean =>
  (id !== 'comments' || comments) && (id !== 'compare' || compare) && (id !== 'climbLater' || climbLater);

/**
 * They hid every button they can have. It goes by their choice and never by the video, so that the names, which
 * get the room, stand still from one video to the next.
 */
export const isRailHidden = (layout: RailLayout, offered: OfferedRailButtons): boolean =>
  visibleSectionIds(layout, (id) => isRailButtonOffered(id, offered)).length === 0;
