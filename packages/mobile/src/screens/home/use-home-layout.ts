import { useCallback, useMemo, useState } from 'react';
import { useMountedOnFirstOpen } from '../../hooks/use-mounted-on-first-open';
import { useHomeSectionLayout, visibleTopHomeSections } from '../../lib/home-sections';

export type HomeSectionLayout = ReturnType<typeof useHomeSectionLayout>;

/** Which parts of Home show, and whether the Customize sheet is up. */
export function useHomeLayout() {
  // Which sections the climber shows, and in what order (Customize Home). Read
  // synchronously, so a hidden section never mounts and its queries never start.
  const sectionLayout = useHomeSectionLayout();
  const feedVisible = sectionLayout.visible.feed;
  const topSectionIds = useMemo(() => visibleTopHomeSections(sectionLayout), [sectionLayout]);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const mountCustomizeSheet = useMountedOnFirstOpen(customizeOpen);
  const handleOpenCustomize = useCallback(() => setCustomizeOpen(true), []);
  const handleCloseCustomize = useCallback(() => setCustomizeOpen(false), []);

  return {
    sectionLayout,
    feedVisible,
    topSectionIds,
    customizeOpen,
    mountCustomizeSheet,
    handleOpenCustomize,
    handleCloseCustomize,
  };
}
