import { useNativeRootHeader } from '../../../src/hooks/use-native-root-header';
import { NativeTabletContent } from '../../../src/components/navigation/NativeTabletContent';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useStackScreenOptions } from '../../../src/hooks/use-stack-screen-options';
import { usePopToTopOnTabBlur } from '../../../src/hooks/use-pop-to-top-on-tab-blur';
import { NativeTabContentInsetProbe } from '../../../src/components/navigation/NativeTabContentInsetProbe';
import { BoardArtVisibilityProvider } from '../../../src/providers/board-art-visibility-provider';

const pushedListOptions = { headerShown: true, headerTransparent: false, headerBlurEffect: undefined } as const;

/** The You stack keeps profile drilling and direct Settings under its tab bar. */
export default function ProfileLayout() {
  const { t } = useTranslation('common');
  const { t: tYou } = useTranslation('you');
  const screenOptions = useStackScreenOptions();
  const nativeRootHeader = useNativeRootHeader();
  usePopToTopOnTabBlur('profile');

  return (
    <BoardArtVisibilityProvider tab="profile">
      <NativeTabContentInsetProbe />
      <NativeTabletContent>
        <Stack screenOptions={screenOptions}>
          {/* UIKit owns the native root title even before profile chrome mounts. */}
          <Stack.Screen
            name="index"
            options={{
              headerShown: nativeRootHeader,
              headerLargeTitle: nativeRootHeader,
              headerTransparent: nativeRootHeader,
              title: t('mobile.nav.profile'),
            }}
          />
          {/* Session detail keeps the native tab bar by living in this stack, while
          pushed-route accessory/queue chrome unmounts. It sets its own header
          title from the loaded session. */}
          <Stack.Screen name="session/[sessionId]" options={{ headerShown: true }} />
          {/* The one-scroll Profile's See all screens. Opaque, like a pushed profile, so the
          lists' own controls lay out below the bar instead of scrolling under it. */}
          <Stack.Screen name="logbook" options={{ ...pushedListOptions, title: tYou('tabs.logbook') }} />
          <Stack.Screen name="sessions" options={{ ...pushedListOptions, title: tYou('tabs.sessions') }} />
          <Stack.Screen name="settings" options={{ headerShown: false }} />
        </Stack>
      </NativeTabletContent>
    </BoardArtVisibilityProvider>
  );
}
