import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, shadows, spacing } from '../../theme/tokens';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { Icon } from '../Icon';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

export type ActivityPillProps = {
  /** "1 video didn't post", "2 things need a look". */
  title: string;
  /** Opens the Activity sheet. */
  onPress: () => void;
  /** Hidden until the next new failure; the host owns that memory. */
  onHide: () => void;
  hideLabel: string;
};

/**
 * Floats above the MiniPlayer only when a task stopped or failed. Running work
 * never shows here: it lives in Home's "Running now" row.
 */
export const ActivityPill = memo(function ActivityPill({ title, onPress, onHide, hideLabel }: ActivityPillProps) {
  const { systemColors, brandColors } = useTheme();
  return (
    <View
      style={[
        styles.capsule,
        { backgroundColor: systemColors.tertiaryBackground, borderColor: systemColors.separator },
      ]}
    >
      <PressableSurface
        onPress={onPress}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={title}
        style={styles.body}
      >
        <LargeContentViewer title={title} onActivate={onPress}>
          <View style={styles.bodyRow}>
            <Icon name="warning" size={20} color={brandColors.error} maxFontSizeMultiplier={1} />
            <Text
              variant="subheadline"
              emphasized
              numberOfLines={2}
              maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE}
              style={styles.title}
            >
              {title}
            </Text>
          </View>
        </LargeContentViewer>
      </PressableSurface>
      <PressableSurface
        onPress={onHide}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={hideLabel}
        style={styles.hide}
      >
        <Icon name="close" size={16} color={systemColors.secondaryLabel} maxFontSizeMultiplier={1} />
      </PressableSurface>
    </View>
  );
});

const styles = StyleSheet.create({
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    maxWidth: '100%',
    minHeight: 48,
    borderRadius: borderRadius.full,
    borderWidth: StyleSheet.hairlineWidth,
    paddingStart: spacing[4],
    ...shadows.md,
  },
  body: { flexShrink: 1, justifyContent: 'center', minHeight: 44 },
  bodyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  title: { flexShrink: 1, fontVariant: ['tabular-nums'] },
  hide: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
