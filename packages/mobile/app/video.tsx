import { useIsFocused, useLocalSearchParams, useNavigation, useRoute, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { SystemBars } from 'react-native-edge-to-edge';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { routesFrom } from '../src/lib/climb-videos/drawer-over-video';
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
  const navigation = useNavigation();
  const { key } = useRoute();
  const isFocused = useIsFocused();
  const close = useCallback(() => {
    const stack = navigation.getState();
    // Already on its way out, as after Android's Back, while a delete that finishes then still closes it. Going back
    // now would take the page under it too.
    if (stack !== undefined && !stack.routes.some((route) => route.key === key)) {
      return;
    }
    // The climb's drawer can lie over this video. It goes with it.
    const routes = routesFrom(stack, key);
    if (routes > 1) {
      router.dismiss(routes);
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/climbs');
    }
  }, [router, navigation, key]);
  return (
    <View style={styles.backing}>
      {/* Light over the video. Not under the climb's drawer, which has the app's own. */}
      {isFocused ? <SystemBars style="light" /> : null}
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
