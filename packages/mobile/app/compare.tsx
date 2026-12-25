import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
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
  // Counted, because picking the same two videos again opens the same comparison.
  const [shown, setShown] = useState({ id: typeof id === 'string' ? id : null, lineUp: lineUp === '1', visit: 0 });
  const open = useCallback(
    (next: string, liningUp: boolean) => setShown(({ visit }) => ({ id: next, lineUp: liningUp, visit: visit + 1 })),
    [],
  );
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
        <CompareScreen key={shown.visit} id={shown.id} startLiningUp={shown.lineUp} onClose={close} onPicked={open} />
      </AlwaysDark>
    </View>
  );
}

export default holdUntilLaunchReady(CompareRoute);

const styles = StyleSheet.create({
  backing: { flex: 1, backgroundColor: storyColors.ground },
});
