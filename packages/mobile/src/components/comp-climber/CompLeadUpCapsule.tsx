import { memo, useCallback } from 'react';
import { type AccessibilityActionEvent } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { compLeadUpDismissKey, type CompLeadUp } from '../../lib/comps/comp-lead-up';
import { useTheme } from '../../providers/theme-provider';
import {
  HeaderCapsuleClimbLabel,
  HeaderStatusCapsule,
  useHeaderCapsuleCompact,
} from '../queue-control/HeaderStatusCapsule';
import { WallCapsuleSwipe } from '../queue-control/WallCapsuleSwipe';
import { useWallCapsuleDismiss } from '../queue-control/use-wall-capsule-dismiss';
import { compLeadUpLabel } from './comp-climber-text';

const DISMISS_ACTION = 'dismiss';

export type CompLeadUpCapsuleProps = {
  leadUp: CompLeadUp;
  /** Opens the Comp screen. */
  onPress: () => void;
  /** Hides this stage of the lead-up on this phone. */
  onHide: () => void;
};

/**
 * The Climbs header's comp capsule (epic #8916, slice 7): "Comp Sat 12 Dec,
 * 6 pm" from 7 days out, "Comp today, 6 pm" on the day, "Comp on now" while it
 * runs, with the comp's name under it. It takes the slot only when the wall
 * has no climb to show. A left swipe or the screen-reader action hides it, as
 * the wall capsule's does; each stage comes back once.
 */
export const CompLeadUpCapsule = memo(function CompLeadUpCapsule({ leadUp, onPress, onHide }: CompLeadUpCapsuleProps) {
  const { t, i18n } = useTranslation('comps');
  const { brandColors } = useTheme();
  const reduceMotion = useReducedMotion();
  const compact = useHeaderCapsuleCompact();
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
  const label = compLeadUpLabel(leadUp, t, i18n.language);
  const spoken = `${label}, ${leadUp.name}`;
  return (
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
        <HeaderCapsuleClimbLabel
          avatar={null}
          name={label}
          byline={{ grade: null, detail: leadUp.name }}
          compact={compact}
          largeContentTitle={spoken}
          onActivate={handlePress}
        />
      </HeaderStatusCapsule>
    </WallCapsuleSwipe>
  );
});
