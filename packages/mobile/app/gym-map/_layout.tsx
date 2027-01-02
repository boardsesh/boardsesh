import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { GymRouteStackContext } from '../../src/components/gym-page/use-gym-route-stack';
import { holdUntilLaunchReady } from '../../src/components/launch-update/hold-until-launch-ready';
import { useStackScreenOptions } from '../../src/hooks/use-stack-screen-options';
import { useTheme } from '../../src/providers/theme-provider';

/**
 * The full-screen gym map (epic #8961): a root `transparentModal` with an
 * opaque backing and its own Stack, the Wall display recipe
 * (docs/mobile/mobile-sheets-vs-routes.md, "Full-screen tablet modes"). Not a
 * fullScreenModal, which breaks the iOS 26 tab bar. The gym page, editor,
 * insights, picks, notice and beacons are one-line re-exports here, so a push from the map
 * lands inside this stack with a back chevron (gym-page-route.ts).
 */
function GymMapLayout() {
  const stackScreenOptions = useStackScreenOptions();
  const { systemColors } = useTheme();
  // The glass stack draws transparent content over the root backstop. Under a
  // transparentModal that would show the tabs through every page pushed here,
  // so each page gets the opaque system background.
  const screenOptions = useMemo(
    () => ({ ...stackScreenOptions, contentStyle: { backgroundColor: systemColors.background } }),
    [stackScreenOptions, systemColors.background],
  );
  return (
    <GymRouteStackContext.Provider value="gym-map">
      <View style={[styles.backing, { backgroundColor: systemColors.background }]}>
        <Stack screenOptions={screenOptions}>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          {/* Each sets its own title. */}
          <Stack.Screen name="gym/[gym]" />
          <Stack.Screen name="edit" />
          <Stack.Screen name="analytics" />
          <Stack.Screen name="picks" />
          <Stack.Screen name="notice" />
          <Stack.Screen name="beacons" />
        </Stack>
      </View>
    </GymRouteStackContext.Provider>
  );
}

// A modal on the root stack: a link can open it on a cold start, so it waits
// for the launch update gate like every other root modal (#6006).
export default holdUntilLaunchReady(GymMapLayout);

const styles = StyleSheet.create({
  backing: { flex: 1 },
});
