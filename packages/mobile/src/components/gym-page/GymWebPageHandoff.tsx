import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { WEB_BASE_URL } from '../../lib/env';
import { useLaunchHoldReleased } from '../../lib/launch-hold';
import { openValidatedUrl } from '../../lib/open-external-link';
import { openExternalUrl } from '../../lib/open-url';
import { ActivityIndicator } from '../ActivityIndicator';

/** Where the link leaves the climber once the browser closes. */
const HOME_TAB = '/(tabs)/home' as const;

/**
 * Which browser gets the page.
 *
 * - `system-browser`: Safari or the default browser, through `Linking`. For the
 *   pages below a gym (the print sheet, the staff console). Staff are signed in
 *   there, not in the in-app browser, and it is how the gym page's own staff
 *   tools open the console. Neither the iOS association file nor the Android
 *   link filter (`modules/android-app-config`) claim these paths, so the phone
 *   cannot hand the URL straight back to the app.
 * - `in-app-browser`: for a gym page the app cannot show (a slug spelled like a
 *   static screen). Its path can be claimed, and `Linking` could then route it
 *   straight back here.
 */
export type GymWebPageOpener = 'system-browser' | 'in-app-browser';

function isWebPageUrl(url: string): boolean {
  return url.startsWith(`${WEB_BASE_URL}/`);
}

/**
 * Hands a www gym URL the app has no screen for to a browser, once, and puts
 * Home underneath it, like `app/poster/[...rest].tsx`.
 */
export function GymWebPageHandoff({ url, opener }: { url: string; opener: GymWebPageOpener }) {
  const router = useRouter();
  const { t } = useTranslation('common');
  // The browser is a native presentation above the launch update placeholder;
  // a cold-start update could otherwise reload under it (#6006).
  const launchHoldReleased = useLaunchHoldReleased();
  const openedUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!launchHoldReleased || openedUrlRef.current === url) {
      return;
    }
    openedUrlRef.current = url;
    // Browser first: Android does not reliably present it after a replace has
    // started moving the stack.
    if (opener === 'system-browser') {
      void openValidatedUrl(url, isWebPageUrl).then((opened) => {
        if (!opened) {
          void openExternalUrl(url, 'gym-link-fallback');
        }
      });
    } else {
      void openExternalUrl(url, 'gym-link-fallback');
    }
    router.replace(HOME_TAB);
  }, [launchHoldReleased, opener, router, url]);

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <ActivityIndicator size="large" accessibilityLabel={t('actions.loading')} />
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
