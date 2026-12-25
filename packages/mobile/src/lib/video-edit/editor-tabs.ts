import { isSameSectionLayout, type SectionLayout, type SectionLayoutSpec } from '../section-layout';
import { createSectionLayoutStore, settingsLayoutStorage, useSectionLayout } from '../section-layout-store';

export const EDITOR_TAB_IDS = ['trim', 'stickers', 'text', 'layout', 'cover'] as const;
export type EditorTab = (typeof EDITOR_TAB_IDS)[number];

export const EDITOR_TABS: SectionLayoutSpec<EditorTab> = {
  ids: EDITOR_TAB_IDS,
  defaults: {
    order: EDITOR_TAB_IDS,
    visible: { trim: true, stickers: true, text: true, layout: true, cover: true },
  },
};

/** These only change the copy for Instagram, and need a build that can draw on a video. */
const NEEDS_DRAWING: readonly EditorTab[] = ['stickers', 'text', 'layout'];
export const isOnlyForInstagram = (tab: EditorTab) => NEEDS_DRAWING.includes(tab);

/** The tabs this climber sees in this build, in their order. Empty when they hid every one of them. */
export const shownTabs = ({ order, visible }: SectionLayout<EditorTab>, canDraw: boolean): EditorTab[] =>
  order.filter((tab) => visible[tab] && (canDraw || !isOnlyForInstagram(tab)));

export const isDefaultEditorTabs = (layout: SectionLayout<EditorTab>) =>
  isSameSectionLayout(layout, EDITOR_TABS.defaults);

export const editorTabsStore = createSectionLayoutStore({
  spec: EDITOR_TABS,
  ...settingsLayoutStorage('videoEditorTabsV1'),
});

export const useEditorTabs = (): SectionLayout<EditorTab> => useSectionLayout(editorTabsStore);
