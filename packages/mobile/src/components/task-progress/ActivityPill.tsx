import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, shadows, spacing } from '../../theme/tokens';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { Icon } from '../Icon';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { ProgressRing } from './ProgressRing';
import type { TaskProgress, TaskState } from './types';

export type ActivityPillProps = {
  title: string;
  state: TaskState;
  progress: TaskProgress;
  /** Ring only. */
  collapsed?: boolean;
  onPress: () => void;
  onHide: () => void;
  hideLabel: string;
};

/** Global surface candidate B: a hideable capsule floating above the MiniPlayer. */
export const ActivityPill = memo(function ActivityPill({
  title,
  state,
  progress,
  collapsed = false,
  onPress,
  onHide,
  hideLabel,
}: ActivityPillProps) {
  const { systemColors } = useTheme();
  return (
    <View
      style={[
        styles.capsule,
        collapsed ? styles.collapsed : null,
        { backgroundColor: systemColors.secondaryBackground, borderColor: systemColors.separator },
      ]}
    >
      <PressableSurface
        onPress={onPress}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={title}
        style={collapsed ? styles.ringOnly : styles.body}
      >
        <LargeContentViewer title={title} onActivate={onPress}>
          <View style={styles.bodyRow}>
            <ProgressRing size={28} state={state} progress={progress} accessibilityLabel={title} />
            {collapsed ? null : (
              <Text
                variant="subheadline"
                emphasized
                numberOfLines={2}
                maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE}
                style={styles.title}
              >
                {title}
              </Text>
            )}
          </View>
        </LargeContentViewer>
      </PressableSurface>
      {collapsed ? null : (
        <PressableSurface
          onPress={onHide}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={hideLabel}
          style={styles.hide}
        >
          <Icon name="close" size={16} color={systemColors.secondaryLabel} maxFontSizeMultiplier={1} />
        </PressableSurface>
      )}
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
    paddingStart: spacing[3],
    ...shadows.md,
  },
  collapsed: { alignSelf: 'flex-end', width: 48, justifyContent: 'center', paddingStart: 0 },
  body: { flexShrink: 1, justifyContent: 'center', minHeight: 44 },
  ringOnly: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  bodyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  title: { flexShrink: 1, fontVariant: ['tabular-nums'] },
  hide: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
