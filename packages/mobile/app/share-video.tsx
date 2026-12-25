import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { SystemBars } from 'react-native-edge-to-edge';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { ShareVideoScreen } from '../src/components/share-video/ShareVideoScreen';
import { AlwaysDark } from '../src/providers/theme-provider';

/**
 * "Which climb?", opened by ShareTargetProvider for a video that another app shared with us. The route has
 * the id of the video in memory, never its file: addresses are written to logs and to analytics.
 * A full-screen cover (`fullScreenCovers`), and a card on an iPad, like the Post screen that comes after it.
 * The screen paints its own opaque backing.
 */
function ShareVideoRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/climbs');
    }
  }, [router]);
  const signIn = useCallback(() => router.replace('/auth/login'), [router]);
  return (
    <>
      <SystemBars style="light" />
      <AlwaysDark>
        <ShareVideoScreen id={typeof id === 'string' ? id : undefined} onClose={close} onSignIn={signIn} />
      </AlwaysDark>
    </>
  );
}

export default holdUntilLaunchReady(ShareVideoRoute);
