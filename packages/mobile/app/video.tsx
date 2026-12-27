import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { SystemBars } from 'react-native-edge-to-edge';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { storyColors } from '../src/components/story-player/story-palette';
import { VideoScreen } from '../src/components/video-player/VideoScreen';
import { WholeScreenContext } from '../src/components/video-post/use-page-top';
import { AlwaysDark } from '../src/providers/theme-provider';

/**
 * One video posted here, opened from its card (`openVideo`), which leaves it in memory under its id.
 * A full-screen cover (`fullScreenCovers`), dark whatever the phone is set to.
 */
function VideoRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/climbs');
    }
  }, [router]);
  return (
    <View style={styles.backing}>
      <SystemBars style="light" />
      <AlwaysDark>
        <WholeScreenContext value>
          <VideoScreen id={typeof id === 'string' ? id : undefined} onClose={close} />
        </WholeScreenContext>
      </AlwaysDark>
    </View>
  );
}

export default holdUntilLaunchReady(VideoRoute);

const styles = StyleSheet.create({
  backing: { flex: 1, backgroundColor: storyColors.ground },
});
