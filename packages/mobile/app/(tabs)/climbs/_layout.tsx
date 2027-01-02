import { useNativeRootHeader } from '../../../src/hooks/use-native-root-header';
import { NativeTabletContent } from '../../../src/components/navigation/NativeTabletContent';
import { HIDDEN_HEADER_TITLE_STYLE } from '../../../src/components/chrome/hidden-header-title';
import { HomeBoardSwitcher } from '../../../src/components/home/board-switcher/HomeBoardSwitcher';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useStackScreenOptions } from '../../../src/hooks/use-stack-screen-options';
import { usePopToTopOnTabBlur } from '../../../src/hooks/use-pop-to-top-on-tab-blur';
import { NativeTabContentInsetProbe } from '../../../src/components/navigation/NativeTabContentInsetProbe';
import { BoardArtVisibilityProvider } from '../../../src/providers/board-art-visibility-provider';

export default function ClimbsLayout() {
  const { t } = useTranslation('common');
  const screenOptions = useStackScreenOptions();
  const nativeRootHeader = useNativeRootHeader();
  usePopToTopOnTabBlur('climbs');

  return (
    <BoardArtVisibilityProvider tab="climbs">
      <NativeTabContentInsetProbe />
      {/* "Which board?", for a climber who opens Climbs at a gym where several fit. */}
      <HomeBoardSwitcher host="climbs" />
      <NativeTabletContent>
        <Stack screenOptions={screenOptions}>
          <Stack.Screen
            name="index"
            options={{
              // The tab already names the screen, so the header draws no title, large or
              // inline, in any state (NativeRootHeader `titleHidden`). `title` stays for
              // the back button's long-press menu. Set here too so nothing flashes
              // before the chrome mounts. Material keeps its own app bar.
              title: t('mobile.nav.climbs'),
              headerShown: nativeRootHeader,
              headerLargeTitle: false,
              headerTitleStyle: nativeRootHeader ? HIDDEN_HEADER_TITLE_STYLE : undefined,
              headerTransparent: nativeRootHeader,
            }}
          />
          {/* Session detail lives in this stack too, so a Logbook opened here pushes it
          without jumping tabs. It sets its own header title from the loaded session. */}
          <Stack.Screen name="session/[sessionId]" options={{ headerShown: true }} />
          <Stack.Screen
            name="[climbUuid]"
            options={{
              // The climb page is now a thin redirector: it loads the climb by uuid,
              // opens it in the play drawer, then pops. It only ever flashes a
              // spinner, so it has no header.
              headerShown: false,
            }}
          />
          <Stack.Screen
            name="create"
            options={{
              // The old New climb path, kept only to redirect to the root-stack
              // `/create-climb` route (app/create-climb.tsx). No header and no
              // animation: it is never seen.
              headerShown: false,
              animation: 'none',
            }}
          />
          <Stack.Screen
            name="holds"
            options={{
              // Full-screen interactive board for the hold-type filter (a pushed route,
              // not a modal, so the board's pan/pinch never competes with a modal's
              // pan). The native stack header carries the title + back chevron; "Clear
              // all" is a headerRight (set per-screen). Opaque, not the app's glass push
              // header, so the board lays out below the bar (mirrors users/[userId]).
              title: t('mobile.nav.holdFilter'),
              headerTransparent: false,
            }}
          />
          <Stack.Screen
            name="zone"
            options={{
              // Full-screen interactive board for the board-region (zone) filter. Same
              // as the hold filter: native header (title + back chevron), opaque so the
              // board sits below the bar, headerRight "Clear all" set per-screen.
              title: t('mobile.nav.zoneFilter'),
              headerTransparent: false,
            }}
          />
          <Stack.Screen
            name="setters"
            options={{
              // Setter search/multi-select for the climb filter. A pushed route (not a
              // stacked sheet) because native sheets can't stack above the filter sheet.
              // Native header (title + back chevron), opaque so the search bar sits below
              // the bar; headerRight "Clear all" set per-screen. The screen's pinned
              // "Show N climbs" footer applies; back keeps the picks as a sheet draft.
              title: t('mobile.nav.setters'),
              headerTransparent: false,
            }}
          />
          {/* Settings › Climbs & grades › Quick filters, also pushed on this stack
              so the filter sheet can open it over the list. The settings
              page's own header: the stack defaults and its title. */}
          <Stack.Screen name="quick-filters" options={{ title: t('mobile.settings.quickFilters.title') }} />
          <Stack.Screen name="settings" options={{ headerShown: false }} />
        </Stack>
      </NativeTabletContent>
    </BoardArtVisibilityProvider>
  );
}
