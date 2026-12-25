import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { SystemBars } from 'react-native-edge-to-edge';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { storyColors } from '../src/components/story-player/story-palette';
import { PostVideoScreen } from '../src/components/video-post/PostVideoScreen';
import { AlwaysDark } from '../src/providers/theme-provider';

/**
 * Posting a video to a climb, opened by the id of a draft in memory (`openPostVideo`).
 * A full-screen cover (`fullScreenCovers`), and a card like New climb on an iPad. Dark whatever the
 * phone is set to.
 */
function PostVideoRoute() {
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
        <PostVideoScreen id={typeof id === 'string' ? id : undefined} onClose={close} />
      </AlwaysDark>
    </View>
  );
}

export default holdUntilLaunchReady(PostVideoRoute);

const styles = StyleSheet.create({
  backing: { flex: 1, backgroundColor: storyColors.ground },
});
