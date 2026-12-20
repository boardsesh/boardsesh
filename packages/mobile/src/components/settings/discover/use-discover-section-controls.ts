import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DISCOVER_SECTIONS,
  discoverSectionsStore,
  isDefaultDiscoverLayout,
  useDiscoverSectionLayout,
  type DiscoverSectionId,
} from '../../../lib/discover/discover-sections';
import { canMoveSection, type SectionMoveDirection } from '../../../lib/section-layout';
import { hapticSelection } from '../../../lib/haptics';
import { trackSettingChanged } from '../../../lib/settings-analytics';
import type { SectionLayoutRowModel } from '../../section-layout/SectionLayoutList';

// Every Discover edit reports `Setting Changed` under this page. Values are
// shelf ids or preset names, never labels.
const ANALYTICS_PAGE = 'discoverScreen';

/** Rows and actions for Settings › Discover, over the same store the hub reads. */
export function useDiscoverSectionControls() {
  const { t } = useTranslation('common');
  const layout = useDiscoverSectionLayout();
  // `t` changes only with the locale.
  const rows = useMemo<SectionLayoutRowModel<DiscoverSectionId>[]>(() => {
    const labels: Record<DiscoverSectionId, string> = {
      yourPlaylists: t('mobile.settings.discoverSections.sections.yourPlaylists'),
      pick: t('mobile.settings.discoverSections.sections.pick'),
      moreFromBoardsesh: t('mobile.settings.discoverSections.sections.moreFromBoardsesh'),
      newBenchmarks: t('mobile.settings.discoverSections.sections.newBenchmarks'),
      popular: t('mobile.settings.discoverSections.sections.popular'),
      setters: t('mobile.settings.discoverSections.sections.setters'),
      new: t('mobile.settings.discoverSections.sections.new'),
      following: t('mobile.settings.discoverSections.sections.following'),
    };
    const descriptions: Record<DiscoverSectionId, string> = {
      yourPlaylists: t('mobile.settings.discoverSections.descriptions.yourPlaylists'),
      pick: t('mobile.settings.discoverSections.descriptions.pick'),
      moreFromBoardsesh: t('mobile.settings.discoverSections.descriptions.moreFromBoardsesh'),
      newBenchmarks: t('mobile.settings.discoverSections.descriptions.newBenchmarks'),
      popular: t('mobile.settings.discoverSections.descriptions.popular'),
      setters: t('mobile.settings.discoverSections.descriptions.setters'),
      new: t('mobile.settings.discoverSections.descriptions.new'),
      following: t('mobile.settings.discoverSections.descriptions.following'),
    };
    return layout.order.map((id) => ({
      id,
      label: labels[id],
      description: descriptions[id],
      visible: layout.visible[id],
      movable: true,
    }));
  }, [layout, t]);

  const onVisibleChange = useCallback((sectionId: DiscoverSectionId, visible: boolean) => {
    trackSettingChanged(ANALYTICS_PAGE, sectionId, visible);
    discoverSectionsStore.setVisible(sectionId, visible);
  }, []);
  // False when the shelf cannot go that way, so the list neither buzzes nor
  // announces a move that did not happen.
  const onMove = useCallback((sectionId: DiscoverSectionId, direction: SectionMoveDirection): boolean => {
    if (!canMoveSection(DISCOVER_SECTIONS, discoverSectionsStore.getLayout(), sectionId, direction)) {
      return false;
    }
    trackSettingChanged(ANALYTICS_PAGE, direction === -1 ? 'moveUp' : 'moveDown', sectionId);
    discoverSectionsStore.move(sectionId, direction);
    return true;
  }, []);

  const canRestoreDefaults = !isDefaultDiscoverLayout(layout);
  const restoreDefaults = useCallback(() => {
    if (!canRestoreDefaults) {
      return;
    }
    hapticSelection();
    trackSettingChanged(ANALYTICS_PAGE, 'preset', 'default');
    discoverSectionsStore.restoreDefaults();
  }, [canRestoreDefaults]);

  return { rows, onVisibleChange, onMove, restoreDefaults, canRestoreDefaults };
}
