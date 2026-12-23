import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ONBOARDING_TIP_ACCESSORY_KEY } from '@boardsesh/key-value-storage';
import { OnboardingTipBanner } from './OnboardingTipBanner';
import { hasSeenTip, markTipSeen } from '../../lib/onboarding/onboarding-storage';
import { useStickyAccessoryPresence } from '../../hooks/use-sticky-accessory-presence';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useRootOverlaysCoverPlayer } from '../../hooks/use-root-overlays-cover-player';
import { spacing } from '../../theme/tokens';
import { TabBarHideFollower } from '../navigation/TabBarHideFollower';

/**
 * One-time tip teaching what the bottom accessory bar (the MiniPlayer) holds:
 * the last climb the climber opened, a preview included, until the queue
 * moves on to another climb (owner decision A, `useBarClimb`). It fires the first
 * time the accessory bar is on screen and never again.
 *
 * On iOS 26 Liquid Glass the accessory is a UIKit-hosted native platter
 * (`NativeTabs.BottomAccessory`), which a JS tip can't attach to; everywhere else
 * it's the floating JS `PersistentQueueBar`. So this tip floats as its own
 * high-z absolute overlay just above the tab bar on BOTH variants, anchored with
 * the shared bottom-chrome geometry (`floatingControlBottom` already clears the
 * tab bar plus the active queue chrome / native accessory). No animation, so it's
 * Reduce-Motion-safe; the banner copy and close button are separate accessibility
 * elements.
 *
 * Mounted once at the app root (next to `PersistentQueueBar`) so it can watch
 * presence globally regardless of the active route.
 */
export function AccessoryOnboardingTip() {
  const { t } = useTranslation('common');
  const hasCurrentClimb = useStickyAccessoryPresence();
  const bottomChrome = useBottomChromeMetrics();
  const coversPlayer = useRootOverlaysCoverPlayer();
  const [tipVisible, setTipVisible] = useState(false);
  const dismissedRef = useRef(false);

  // Arm the tip the first time the accessory bar is on screen (a current climb
  // exists) AND it hasn't been seen. `hasSeenTip` returns true on a read error, so
  // a flaky store never nags. Re-checks whenever presence flips true so a climb
  // appearing later in the session still triggers it once.
  useEffect(() => {
    if (!hasCurrentClimb || dismissedRef.current) {
      return;
    }
    let cancelled = false;
    void hasSeenTip(ONBOARDING_TIP_ACCESSORY_KEY).then((seen) => {
      if (!cancelled && !dismissedRef.current && !seen) {
        setTipVisible(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hasCurrentClimb]);

  const dismissTip = useCallback(() => {
    dismissedRef.current = true;
    setTipVisible(false);
    // A failed write must not restore the overlay during this app launch.
    void markTipSeen(ONBOARDING_TIP_ACCESSORY_KEY).catch(() => undefined);
  }, []);

  // Tie the tip to the bar it points at: it floats only while a bar is actually on
  // screen. Which routes that covers differs by platform — the iOS 26 native platter
  // rides pushed sub-routes too (#5055), the JS toolbar hides on them — so read the
  // resolved visibility rather than the route. Where no bar is up, `barVisible` is
  // false and the tip hides; it stays armed (tipVisible) and re-shows when a bar
  // returns, until dismissed. The metrics keep counting the bar under the player, which
  // covers it, so the player is its own condition (#9009).
  const barVisible = (bottomChrome.nativeAccessoryVisible || bottomChrome.jsQueueToolbarVisible) && !coversPlayer;
  if (!tipVisible || !hasCurrentClimb || !barVisible) {
    return null;
  }

  return (
    <TabBarHideFollower zIndex={100}>
      <View
        pointerEvents="box-none"
        style={[styles.overlay, { bottom: bottomChrome.floatingControlBottom + spacing[2] }]}
      >
        <OnboardingTipBanner
          text={t('mobile.onboarding.tips.accessory')}
          dismissLabel={t('actions.close')}
          onDismiss={dismissTip}
          onPress={dismissTip}
          icon="chevron.down"
          solid
        />
      </View>
    </TabBarHideFollower>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: spacing[3],
    right: spacing[3],
    // Above the tab bar / native accessory in z-order. The root view paints this
    // sibling after the navigator, so it already stacks on top; the explicit
    // elevation/zIndex keeps it above the JS PersistentQueueBar on Android too.
    zIndex: 100,
    elevation: 100,
  },
});
