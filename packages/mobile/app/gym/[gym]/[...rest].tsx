import { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator } from '../../../src/components/ActivityIndicator';
import { gymSubpageWebUrl } from '../../../src/components/gym-page/gym-link-route';
import { useLaunchHoldReleased } from '../../../src/lib/launch-hold';
import { openExternalUrl } from '../../../src/lib/open-url';

/** Where the link leaves the climber once the browser closes. */
const HOME_TAB = '/(tabs)/home' as const;

/**
 * `/gym/{slug}/…` — www's gym print sheet (`/poster`) and staff console
 * (`/manage`), which are web pages by design and never the app's gym page.
 *
 * The association file keeps them in the browser, but a phone refetches it
 * only about once a week, so a link can still open the app. This opens the same
 * page in the in-app browser (never `Linking`, which could route it straight
 * back here) and puts Home underneath it, like `app/poster/[...rest].tsx`.
 */
export default function GymSubpageLinkRoute() {
  const params = useLocalSearchParams();
  const router = useRouter();
  // The browser is a native presentation above the launch update placeholder;
  // a cold-start update could otherwise reload under it (#6006).
  const launchHoldReleased = useLaunchHoldReleased();
  const pageUrl = useMemo(() => gymSubpageWebUrl(params), [params]);
  const openedUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!launchHoldReleased || openedUrlRef.current === pageUrl) {
      return;
    }
    openedUrlRef.current = pageUrl;
    // Browser first: Android does not reliably present it after a replace has
    // started moving the stack.
    void openExternalUrl(pageUrl, 'gym-subpage-link-fallback');
    router.replace(HOME_TAB);
  }, [launchHoldReleased, pageUrl, router]);

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <ActivityIndicator size="large" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
