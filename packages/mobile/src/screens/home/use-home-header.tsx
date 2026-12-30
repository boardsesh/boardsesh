import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HomeTopChrome, TOP_ISLAND_BAND } from '../../components/feed/HomeTopChrome';
import { HomeHeaderView } from '../../components/home/HomeHeaderView';
import { HomeNotices } from '../../components/home/HomeNotices';
import { HomeSections } from '../../components/home/HomeSections';
import { buildHomeScopeMenu } from '../../components/home/home-scope-menu';
import { useFullScreenGymMap, useOpenGymFinder } from '../../lib/gym-map/use-full-screen-gym-map';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import type { useHomeFeedScope } from './use-home-feed-scope';
import type { useHomeLayout } from './use-home-layout';

type HomeHeaderOptions = {
  nativeRootHeader: boolean;
  layout: ReturnType<typeof useHomeLayout>;
  scope: ReturnType<typeof useHomeFeedScope>;
  onInvite: (sessionId: string) => void;
  scrollEdgeBackdrop: Parameters<typeof HomeTopChrome>[0]['scrollEdge'];
};

/** Home's title bar and list header: the scope menu, search, notices and sections. */
export function useHomeHeader({ nativeRootHeader, layout, scope, onInvite, scrollEdgeBackdrop }: HomeHeaderOptions) {
  const { t } = useTranslation('feed');
  const { t: tCommon } = useTranslation('common');
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { feedVisible, scopeVisible, topSectionIds, homeEmpty, handleOpenCustomize } = layout;
  const {
    mode,
    homeBoard,
    ownedBoards,
    selectedBoard,
    betaBoard,
    liveBoardUuid,
    hasBeenFocused,
    scopeReady,
    handleSelectCrew,
    handleSelectBoard,
    handleSelectEveryone,
  } = scope;
  // UIKit owns its title inset. Other variants measure the floating chrome.
  const [chromeHeight, setChromeHeight] = useState(() => (nativeRootHeader ? 0 : insets.top + TOP_ISLAND_BAND));

  const handleOpenSearch = useCallback(() => {
    router.push('/users/search');
  }, [router]);

  const handleFindGym = useOpenGymFinder(router);

  // The scope menu (home-scope-menu.ts). The full-screen map puts "Find a gym near you" first.
  const findGymFirst = useFullScreenGymMap();
  const scopeMenu = useMemo(
    () =>
      buildHomeScopeMenu({
        visible: scopeVisible,
        labels: {
          home: tCommon('mobile.nav.home'),
          myCrew: t('mobile.home.scope.myCrew'),
          everyone: t('mobile.home.scope.everyone'),
          findGym: t('mobile.home.scope.findGym'),
        },
        mode,
        homeBoard,
        ownedBoards,
        selectedBoard,
        findGymFirst,
        onSelectCrew: handleSelectCrew,
        onSelectBoard: handleSelectBoard,
        onSelectEveryone: handleSelectEveryone,
        onFindGym: handleFindGym,
      }),
    [
      t,
      tCommon,
      scopeVisible,
      mode,
      homeBoard,
      ownedBoards,
      selectedBoard,
      findGymFirst,
      handleSelectCrew,
      handleSelectBoard,
      handleSelectEveryone,
      handleFindGym,
    ],
  );

  const sessionsHeading = mode === 'gym' ? t('mobile.home.sessionsTitle') : t('mobile.home.feedTitle');

  // No query data in these deps: every section subscribes to its own data, and a
  // dep that changed on every poll would rebuild the FlashList header each minute.
  // The layout changes only when the climber edits it.
  const header = useMemo(
    () => (
      <HomeHeaderView
        scope={
          nativeRootHeader && scopeVisible
            ? {
                title: scopeMenu.title,
                actions: scopeMenu.actions,
                onSelectIndex: scopeMenu.onSelectIndex,
                accessibilityHint: t('mobile.home.scope.hint'),
              }
            : undefined
        }
        notices={<HomeNotices />}
        sections={
          <HomeSections
            sectionIds={topSectionIds}
            cardsReady={hasBeenFocused}
            liveBoardUuid={liveBoardUuid}
            liveEnabled={scopeReady}
            betaBoard={betaBoard}
            onInvite={onInvite}
          />
        }
        showCustomize={!homeEmpty}
        onCustomize={handleOpenCustomize}
        heading={feedVisible ? sessionsHeading : undefined}
      />
    ),
    [
      nativeRootHeader,
      scopeVisible,
      scopeMenu,
      t,
      topSectionIds,
      hasBeenFocused,
      liveBoardUuid,
      scopeReady,
      betaBoard,
      onInvite,
      homeEmpty,
      handleOpenCustomize,
      feedVisible,
      sessionsHeading,
    ],
  );

  const chrome = (
    <HomeTopChrome
      showScopeMenu={scopeVisible}
      scopeTitle={scopeMenu.title}
      scopeActions={scopeMenu.actions}
      onSelectScopeIndex={scopeMenu.onSelectIndex}
      onOpenSearch={handleOpenSearch}
      searchAccessibilityLabel={t('mobile.home.searchAction')}
      scopeAccessibilityHint={t('mobile.home.scope.hint')}
      onHeightChange={setChromeHeight}
      scrollEdge={scrollEdgeBackdrop}
    />
  );

  return { header, chrome, chromeHeight };
}
