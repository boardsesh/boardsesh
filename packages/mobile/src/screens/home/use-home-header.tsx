import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HomeTopChrome, TOP_ISLAND_BAND } from '../../components/feed/HomeTopChrome';
import { HomeArrivalCard } from '../../components/gym-arrival/HomeArrivalCard';
import { HomeHeaderView } from '../../components/home/HomeHeaderView';
import { HomeNotices } from '../../components/home/HomeNotices';
import { HomeSections } from '../../components/home/HomeSections';
import type { useHomeBetaBoard } from './use-home-beta-board';
import type { useHomeLayout } from './use-home-layout';

type HomeHeaderOptions = {
  nativeRootHeader: boolean;
  layout: ReturnType<typeof useHomeLayout>;
  board: ReturnType<typeof useHomeBetaBoard>;
  onFindClimbers: () => void;
  scrollEdgeBackdrop: Parameters<typeof HomeTopChrome>[0]['scrollEdge'];
};

/** Home's top bar and list header: find climbers, notices and sections. */
export function useHomeHeader({
  nativeRootHeader,
  layout,
  board,
  onFindClimbers,
  scrollEdgeBackdrop,
}: HomeHeaderOptions) {
  const { t } = useTranslation('feed');
  const insets = useSafeAreaInsets();
  const { feedVisible, topSectionIds, handleOpenCustomize } = layout;
  const { betaBoard, hasBeenFocused, boardReady } = board;
  // UIKit owns its bar inset. Other variants measure the floating chrome.
  const [chromeHeight, setChromeHeight] = useState(() => (nativeRootHeader ? 0 : insets.top + TOP_ISLAND_BAND));
  const heading = feedVisible ? t('mobile.home.feedTitle') : undefined;

  // No query data in these deps: every section subscribes to its own data, and a
  // dep that changed on every poll would rebuild the FlashList header each minute.
  // The layout changes only when the climber edits it.
  const header = useMemo(
    () => (
      <HomeHeaderView
        arrival={<HomeArrivalCard />}
        notices={<HomeNotices />}
        sections={
          <HomeSections
            sectionIds={topSectionIds}
            cardsReady={hasBeenFocused}
            boardReady={boardReady}
            betaBoard={betaBoard}
          />
        }
        onCustomize={handleOpenCustomize}
        heading={heading}
        isPlaced={hasBeenFocused}
      />
    ),
    [topSectionIds, hasBeenFocused, boardReady, betaBoard, handleOpenCustomize, heading],
  );

  const chrome = (
    <HomeTopChrome
      onOpenSearch={onFindClimbers}
      searchAccessibilityLabel={t('mobile.home.searchAction')}
      onHeightChange={setChromeHeight}
      scrollEdge={scrollEdgeBackdrop}
    />
  );

  return { header, chrome, chromeHeight };
}
