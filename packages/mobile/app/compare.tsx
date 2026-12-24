import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { SystemBars } from 'react-native-edge-to-edge';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { storyColors } from '../src/components/story-player/story-palette';
import { CompareScreen } from '../src/components/video-compare/CompareScreen';
import { AlwaysDark } from '../src/providers/theme-provider';

/**
 * Two videos of one climb, opened by the id of a comparison saved on this phone.
 * `lineUp=1` starts on lining up their first move.
 * A full-screen cover (`fullScreenCovers`), dark whatever the phone is set to.
 */
function CompareRoute() {
  const { id, lineUp } = useLocalSearchParams<{ id?: string; lineUp?: string }>();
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
        <CompareScreen id={typeof id === 'string' ? id : null} startLiningUp={lineUp === '1'} onClose={close} />
      </AlwaysDark>
    </View>
  );
}

export default holdUntilLaunchReady(CompareRoute);

const styles = StyleSheet.create({
  backing: { flex: 1, backgroundColor: storyColors.ground },
});
