import { useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { ProfileRecapPlayer } from '../src/components/profile/recap/ProfileRecapPlayer';
import { singleParam } from '../src/components/profile/recap/recap-route-gate';
import { storyColors } from '../src/components/story-player/story-palette';
import { scopedRouter as router } from '../src/lib/routing/scoped-navigation';

/**
 * The monthly recap story (#8682), opened from "Play your December recap" on your own Profile.
 * A full-screen cover over the live tabs: `transparentModal` with the opaque backing painted here,
 * NOT `fullScreenModal`, which snapshots the iOS 26 tab bar (hard rule 2,
 * docs/mobile/mobile-sheets-vs-routes.md). Not a sheet: a story needs the whole screen, and its
 * own pull-down closes it, so the stack's swipe gesture is off (rule 3: the page takes taps and
 * a hold). It plays only your own recap: any other param is ignored, and a `userId` naming
 * someone else closes it.
 */
function ProfileRecapScreen() {
  const { userId } = useLocalSearchParams<{ userId?: string | string[] }>();
  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/profile');
    }
  }, []);
  return (
    <View style={styles.backing}>
      <ProfileRecapPlayer onClose={close} linkUserId={singleParam(userId)} />
    </View>
  );
}

export default holdUntilLaunchReady(ProfileRecapScreen);

const styles = StyleSheet.create({
  backing: { flex: 1, backgroundColor: storyColors.ground },
});
