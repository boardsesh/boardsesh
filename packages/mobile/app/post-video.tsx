import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { SystemBars } from 'react-native-edge-to-edge';
import { createClimbRouteAnimation } from '../src/components/create-climb/create-climb-presentation';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { storyColors } from '../src/components/story-player/story-palette';
import { PostVideoScreen } from '../src/components/video-post/PostVideoScreen';
import { postScreenCloses, useIsSeeThrough } from '../src/lib/see-through-screen';
import { AlwaysDark } from '../src/providers/theme-provider';

/**
 * Posting a video to a climb, opened by the id of a draft in memory (`openPostVideo`, `pickVideoToPost`).
 * A full-screen cover (`fullScreenCovers`), and a card like New climb on an iPad. Dark whatever the
 * phone is set to.
 *
 * With `picks` it opens the phone's picker itself, and is see-through until that covers it.
 */
function PostVideoRoute() {
  const { id, picks } = useLocalSearchParams<{ id?: string; picks?: string }>();
  const router = useRouter();
  const navigation = useNavigation();
  const picksItself = picks !== undefined;
  const isShown = !useIsSeeThrough(id);
  useEffect(() => () => postScreenCloses(id), [id]);
  // It comes and goes without an animation for as long as there is nothing to see, and slides away after that.
  useEffect(() => {
    if (picksItself) {
      navigation.setOptions(isShown ? { animation: 'default', ...createClimbRouteAnimation() } : { animation: 'none' });
    }
  }, [navigation, picksItself, isShown]);
  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/climbs');
    }
  }, [router]);
  return (
    <View style={[styles.backing, isShown ? styles.ground : null]}>
      {isShown ? <SystemBars style="light" /> : null}
      <AlwaysDark>
        <PostVideoScreen id={typeof id === 'string' ? id : undefined} onClose={close} />
      </AlwaysDark>
    </View>
  );
}

export default holdUntilLaunchReady(PostVideoRoute);

const styles = StyleSheet.create({
  backing: { flex: 1 },
  ground: { backgroundColor: storyColors.ground },
});
