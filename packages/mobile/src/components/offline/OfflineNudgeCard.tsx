// The one card every offline-nudge surface renders. Purely presentational: the
// host owns eligibility, persistence and analytics (see use-offline-nudge).
// The chrome is PromptCardShell, shared with the summary's Strava offer.

import { memo } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from '../Text';
import { Button } from '../Button';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { PromptCardShell } from './PromptCardShell';

export type OfflineNudgeCardProps = {
  /** Already-translated. */
  title: string;
  viewRef?: React.Ref<React.ComponentRef<typeof View>>;
  onLayout?: () => void;
  body: string;
  primaryLabel: string;
  onPrimary: () => void;
  /** Optional second offer, e.g. "keep all my boards downloaded". */
  secondaryLabel?: string;
  onSecondary?: () => void;
  /** Omit both to render an affordance with no way to hide it. */
  dismissLabel?: string;
  onDismiss?: () => void;
  neverLabel?: string;
  onNever?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

function OfflineNudgeCardComponent({
  title,
  viewRef,
  onLayout,
  body,
  primaryLabel,
  onPrimary,
  secondaryLabel,
  onSecondary,
  dismissLabel,
  onDismiss,
  neverLabel,
  onNever,
  style,
  testID,
}: OfflineNudgeCardProps) {
  const { systemColors } = useTheme();

  const hasDismissActions = Boolean((dismissLabel && onDismiss) || (neverLabel && onNever));
  return (
    <PromptCardShell
      viewRef={viewRef}
      onLayout={onLayout}
      icon="offline.download"
      title={title}
      style={style}
      testID={testID ?? 'offline-nudge-card'}
    >
      <Text variant="subheadline" color={systemColors.secondaryLabel}>
        {body}
      </Text>
      <Button title={primaryLabel} variant="filled" onPress={onPrimary} style={styles.primary} />
      {secondaryLabel && onSecondary ? (
        <Button title={secondaryLabel} variant="tonal" onPress={onSecondary} style={styles.fill} />
      ) : null}
      {hasDismissActions ? (
        <View style={styles.dismissRow}>
          {dismissLabel && onDismiss ? (
            <Button title={dismissLabel} variant="text" size="small" onPress={onDismiss} />
          ) : null}
          {neverLabel && onNever ? <Button title={neverLabel} variant="text" size="small" onPress={onNever} /> : null}
        </View>
      ) : null}
    </PromptCardShell>
  );
}

export const OfflineNudgeCard = memo(OfflineNudgeCardComponent);

const styles = StyleSheet.create({
  // The offers fill the card's width. A content-sized button hugs its label, and
  // a label carrying a board name ("Download Test User's Kilter Homewall 10×12")
  // is wider than the card, so the pill ran off its right edge.
  primary: {
    marginTop: spacing[2],
    alignSelf: 'stretch',
  },
  fill: {
    alignSelf: 'stretch',
  },
  dismissRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
});
