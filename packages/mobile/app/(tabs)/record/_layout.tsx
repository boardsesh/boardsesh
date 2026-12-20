import { useNativeRootHeader } from '../../../src/hooks/use-native-root-header';
import { NativeTabletContent } from '../../../src/components/navigation/NativeTabletContent';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useStackScreenOptions } from '../../../src/hooks/use-stack-screen-options';
import { NativeTabContentInsetProbe } from '../../../src/components/navigation/NativeTabContentInsetProbe';
import { BoardArtVisibilityProvider } from '../../../src/providers/board-art-visibility-provider';

/**
 * The Record tab renders the session screen inline (its `index` route). The
 * Stack also hosts `/record/summary` (which fires after `endSession()`) as a
 * modal, and gives future deep links / nested routes a place to land.
 */
export default function RecordLayout() {
  const { t } = useTranslation('session');
  const screenOptions = useStackScreenOptions();
  const nativeRootHeader = useNativeRootHeader();

  return (
    <BoardArtVisibilityProvider tab="record">
      <NativeTabContentInsetProbe />
      <NativeTabletContent>
        <Stack screenOptions={screenOptions}>
          <Stack.Screen
            name="index"
            options={{
              title: t('mobile.session.headerStart'),
              headerShown: nativeRootHeader,
              headerLargeTitle: nativeRootHeader,
              headerTransparent: nativeRootHeader,
            }}
          />
          <Stack.Screen
            name="summary"
            options={{
              title: t('summary.dialogTitle'),
              presentation: 'modal',
            }}
          />
          {/* Session detail lives in this stack too, so a Logbook opened here pushes it
          without jumping tabs. It sets its own header title from the loaded session. */}
          <Stack.Screen name="session/[sessionId]" options={{ headerShown: true }} />
          <Stack.Screen name="settings" options={{ headerShown: false }} />
        </Stack>
      </NativeTabletContent>
    </BoardArtVisibilityProvider>
  );
}
