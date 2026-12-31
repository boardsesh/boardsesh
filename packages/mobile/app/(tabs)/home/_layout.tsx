import { useNativeRootHeader } from '../../../src/hooks/use-native-root-header';
import { NativeTabletContent } from '../../../src/components/navigation/NativeTabletContent';
import { HIDDEN_HEADER_TITLE_STYLE } from '../../../src/components/chrome/hidden-header-title';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useStackScreenOptions } from '../../../src/hooks/use-stack-screen-options';
import { NativeTabContentInsetProbe } from '../../../src/components/navigation/NativeTabContentInsetProbe';
import { BoardArtVisibilityProvider } from '../../../src/providers/board-art-visibility-provider';

export default function HomeLayout() {
  const { t } = useTranslation('common');
  const { t: tNotifications } = useTranslation('notifications');
  const { t: tFeed } = useTranslation('feed');
  const screenOptions = useStackScreenOptions();
  const nativeRootHeader = useNativeRootHeader();
  return (
    <BoardArtVisibilityProvider tab="home">
      <NativeTabContentInsetProbe />
      <NativeTabletContent>
        <Stack screenOptions={screenOptions}>
          {/* The tab already names the screen, so the header draws no title, large or
          inline. `title` stays for the back button's long-press menu. HomeTopChrome
          adds the account, find-climbers and notifications actions when mounted. */}
          <Stack.Screen
            name="index"
            options={{
              title: t('mobile.nav.home'),
              headerShown: nativeRootHeader,
              headerLargeTitle: false,
              headerTitleStyle: nativeRootHeader ? HIDDEN_HEADER_TITLE_STYLE : undefined,
              headerTransparent: nativeRootHeader,
            }}
          />
          {/* Session detail keeps the native tab bar by living in this stack, while
          pushed-route accessory/queue chrome unmounts. It sets its own header
          title from the loaded session. */}
          <Stack.Screen name="session/[sessionId]" options={{ headerShown: true }} />
          {/* Notifications live in this stack too (reached from the bell in the Home
          chrome), so Back lands on the feed instead of the You screen. The
          Profile tab registers the same screen under its own stack. */}
          <Stack.Screen name="notifications" options={{ headerShown: true, title: tNotifications('title') }} />
          {/* See all for the New benchmarks shelf. The screen retitles itself to
          the boards' own word once its shelves load. */}
          <Stack.Screen
            name="new-benchmarks"
            options={{ headerShown: true, title: tFeed('mobile.home.sections.newBenchmarks.titleBenchmarks') }}
          />
          <Stack.Screen name="settings" options={{ headerShown: false }} />
        </Stack>
      </NativeTabletContent>
    </BoardArtVisibilityProvider>
  );
}
