import { memo, useCallback, useContext, useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent, type LayoutChangeEvent } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { compLeadUpDismissKey, type CompLeadUp } from '../../lib/comps/comp-lead-up';
import { useCompTimeZone } from '../../lib/comps/comp-time-zone';
import { useTheme } from '../../providers/theme-provider';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { NativeHeaderActionContext } from '../chrome/native-header-action-context';
import { LargeContentViewer } from '../LargeContentViewer';
import { Text } from '../Text';
import {
  HeaderStatusCapsule,
  headerCapsuleCompact,
  useHeaderCapsuleCompact,
} from '../queue-control/HeaderStatusCapsule';
import { WallCapsuleSwipe } from '../queue-control/WallCapsuleSwipe';
import { useWallCapsuleDismiss } from '../queue-control/use-wall-capsule-dismiss';
import { compLeadUpCompactLines, compLeadUpLabel } from './comp-climber-text';

const DISMISS_ACTION = 'dismiss';
// Every locale's words fit at the default text size (docs/product/gym-comps.md,
// "The lead-up"). Larger text shrinks back toward that size instead of cutting.
const MIN_FONT_SCALE = 1 / CHROME_LABEL_MAX_FONT_SCALE;

export type CompLeadUpCapsuleProps = {
  leadUp: CompLeadUp;
  /** Opens the Comp screen. */
  onPress: () => void;
  /** Hides this stage of the lead-up on this phone. */
  onHide: () => void;
};

/**
 * The Climbs header's comp capsule (epic #8916, slice 7): "Comp Sat 6 PM" from
 * 6 days out, "Comp today 6 PM" on the day, "Comp on now" while it runs, with
 * the comp's name under it. In a narrow title slot it drops the name and
 * splits the words in two ("Comp" over "Sat 6 PM"), so the when never cuts.
 * It takes the slot only when the wall has no climb to show. A left swipe or
 * the screen-reader action hides it, as the wall capsule's does; each stage
 * comes back once.
 */
export const CompLeadUpCapsule = memo(function CompLeadUpCapsule({ leadUp, onPress, onHide }: CompLeadUpCapsuleProps) {
  const { t, i18n } = useTranslation('comps');
  const { brandColors, systemColors } = useTheme();
  const reduceMotion = useReducedMotion();
  const compact = useLeadUpCompact();
  const occurrenceKey = compLeadUpDismissKey(leadUp);
  const handleDismiss = useCallback(() => onHide(), [onHide]);
  const swipe = useWallCapsuleDismiss({ occurrenceKey, onDismiss: handleDismiss, reduceMotion });
  const { consumePanned, dismiss } = swipe;
  const handlePress = useCallback(() => {
    if (consumePanned()) {
      return;
    }
    onPress();
  }, [consumePanned, onPress]);
  const handleAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === DISMISS_ACTION) {
        dismiss();
      }
    },
    [dismiss],
  );
  const timeZone = useCompTimeZone();
  const label = compLeadUpLabel(leadUp, t, i18n.language, timeZone);
  const spoken = `${label}, ${leadUp.name}`;
  const compactLines = compact.value ? compLeadUpCompactLines(leadUp, t, i18n.language, timeZone) : null;
  const capsule = (
    <WallCapsuleSwipe swipe={swipe}>
      <HeaderStatusCapsule
        tintColor={brandColors.primary}
        entryKey={occurrenceKey}
        onPress={handlePress}
        accessibilityLabel={spoken}
        accessibilityHint={t('climber.capsule.hint')}
        accessibilityActions={[{ name: DISMISS_ACTION, label: t('climber.capsule.hide') }]}
        onAccessibilityAction={handleAccessibilityAction}
        compact
        testID="comp-lead-up-capsule"
      >
        <LargeContentViewer title={spoken} onActivate={handlePress} style={styles.lines}>
          <Text
            variant="caption1"
            color={systemColors.label}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={MIN_FONT_SCALE}
            maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE}
            style={styles.headline}
            testID="comp-lead-up-headline"
          >
            {compactLines ? compactLines.title : label}
          </Text>
          {compactLines ? (
            <Text
              variant="caption2"
              color={systemColors.secondaryLabel}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={MIN_FONT_SCALE}
              maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE}
              style={styles.byline}
              testID="comp-lead-up-when"
            >
              {compactLines.when}
            </Text>
          ) : (
            // The comp's own name may run long; it is the one line that cuts.
            <Text
              variant="caption2"
              color={systemColors.secondaryLabel}
              numberOfLines={1}
              ellipsizeMode="tail"
              maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE}
              style={styles.byline}
              testID="comp-lead-up-name"
            >
              {leadUp.name}
            </Text>
          )}
        </LargeContentViewer>
      </HeaderStatusCapsule>
    </WallCapsuleSwipe>
  );
  if (compact.onSlotLayout === null) {
    return capsule;
  }
  return (
    <View style={styles.measuredSlot} onLayout={compact.onSlotLayout}>
      {capsule}
    </View>
  );
});

/**
 * Whether the title slot is too narrow for the one-line form. UIKit hands the
 * native title its bound; the Android app bar's slot has none, so there the
 * capsule measures the slot it sits in, under the same 100-point rule.
 */
function useLeadUpCompact(): { value: boolean; onSlotLayout: ((event: LayoutChangeEvent) => void) | null } {
  const nativeHeader = useContext(NativeHeaderActionContext);
  const nativeCompact = useHeaderCapsuleCompact();
  const [slotWidth, setSlotWidth] = useState<number | undefined>(undefined);
  const onSlotLayout = useCallback((event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    setSlotWidth((previous) => (previous === width ? previous : width));
  }, []);
  if (nativeHeader) {
    return { value: nativeCompact, onSlotLayout: null };
  }
  return { value: headerCapsuleCompact(slotWidth), onSlotLayout };
}

const styles = StyleSheet.create({
  // A flex:1 label has zero intrinsic width in a UIKit navigation title view.
  lines: {
    flexShrink: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  headline: {
    flexShrink: 1,
    minWidth: 0,
    fontWeight: '600',
  },
  byline: {
    flexShrink: 1,
    minWidth: 0,
  },
  // The Android slot: full width, so its measured width is the capsule's bound.
  measuredSlot: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
