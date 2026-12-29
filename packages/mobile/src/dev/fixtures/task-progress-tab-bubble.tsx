import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { router, useNavigation, type Href } from 'expo-router';
import { Icon } from '../../components/Icon';
import { MaterialDesignIcon } from '../../components/MaterialDesignIcon';
import { TAB_BADGE_FAILED, TAB_BADGE_POSTING } from '../../components/navigation/tab-badge';
import { ProgressRing } from '../../components/task-progress/ProgressRing';
import { useTheme } from '../../providers/theme-provider';
import { ATTENTION_IMAGES, RING_IMAGES, RING_STEPS, type RingStep } from './task-progress-tab-images';

/** What the Home tab says in one story. */
export type HomeTabMock = {
  /** `' '` is a dot, `'2'` a count, `'!'` needs a look. */
  badge?: string;
  /** A ring round the house, in quarter steps. */
  ring?: RingStep | 'cycle';
  attention?: boolean;
};

const CYCLE_MS = 1000;

/**
 * Story only. Sets the real Home tab item from inside the Home tab, through the
 * navigator options that `NativeTabs` (and the Material bar) read. Every key is
 * written each time, so one story never leaves its badge on the next.
 */
export function useHomeTabMock({ badge, ring, attention = false }: HomeTabMock, ready: boolean, leave: boolean) {
  const navigation = useNavigation();
  const { brandColors } = useTheme();
  const [tick, setTick] = useState(0);
  const step = ring === 'cycle' ? RING_STEPS[tick % RING_STEPS.length] : ring;

  useEffect(() => {
    if (ring !== 'cycle' || !ready) {
      return;
    }
    const timer = setInterval(() => setTick((value) => value + 1), CYCLE_MS);
    return () => clearInterval(timer);
  }, [ring, ready]);

  const renderMaterialIcon = useCallback(
    ({ focused, color }: { focused: boolean; color: ColorValue }) => {
      const house = (size: number) => (
        <MaterialDesignIcon name={focused ? 'home' : 'home-outline'} color={color} size={size} />
      );
      if (step === undefined) {
        return house(24);
      }
      if (attention) {
        return (
          <View>
            {house(24)}
            <View style={styles.mark}>
              <Icon name="error" size={13} color={brandColors.error} maxFontSizeMultiplier={1} />
            </View>
          </View>
        );
      }
      return (
        <View style={styles.ring}>
          <ProgressRing size={28} state="running" progress={step / 100} accessibilityLabel="Posting" />
          <View style={styles.house}>{house(16)}</View>
        </View>
      );
    },
    [step, attention, brandColors.error],
  );

  useEffect(() => {
    // The tabs navigator's route for Home; this screen sits in the stack inside it.
    const homeTab = navigation.getParent();
    if (!homeTab) {
      return;
    }
    const resolveImages = () => {
      if (step === undefined) {
        return null;
      }
      return attention ? ATTENTION_IMAGES : RING_IMAGES[step];
    };
    const images = resolveImages();
    const badgeColor = attention ? brandColors.error : brandColors.primaryFill;
    const resolveMaterialBadge = () => {
      if (badge === undefined) {
        return undefined;
      }
      return attention ? TAB_BADGE_FAILED : TAB_BADGE_POSTING;
    };
    homeTab.setOptions({
      icon: images ? { src: images.outline, renderingMode: 'template' } : { sf: 'house' },
      selectedIcon: images ? { src: images.filled, renderingMode: 'template' } : { sf: 'house.fill' },
      badgeValue: badge,
      badgeBackgroundColor: badgeColor,
      selectedBadgeBackgroundColor: badgeColor,
      tabBarIcon: renderMaterialIcon,
      tabBarBadge: resolveMaterialBadge(),
    } as Parameters<typeof homeTab.setOptions>[0]);
  }, [navigation, badge, step, attention, brandColors, renderMaterialIcon]);

  // Shows the item unselected: Home stays mounted behind, so its options stay.
  useEffect(() => {
    if (!ready || !leave) {
      return;
    }
    const timer = setTimeout(() => router.navigate('/dev/story-tabs/discover' as Href), 900);
    return () => clearTimeout(timer);
  }, [ready, leave]);
}

const styles = StyleSheet.create({
  ring: { width: 28, height: 28 },
  house: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  mark: { position: 'absolute', top: -4, right: -7 },
});
