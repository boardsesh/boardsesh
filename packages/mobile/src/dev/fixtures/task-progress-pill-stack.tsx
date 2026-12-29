import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../../components/Icon';
import { RestTimerPillView } from '../../components/queue-control/RestTimerViews';
import { Text } from '../../components/Text';
import { timerDisplay } from '../stories/RestTimerScene';
import { ActivityPill } from '../../components/task-progress/ActivityPill';

const noop = () => {};

/** Story only: everything that already floats above the tab bar, with the pill on top. */
export function GlobalPillStack({ collapsed, bottom }: { collapsed: boolean; bottom: number }) {
  const { systemColors, brandColors } = useTheme();
  const surface = { backgroundColor: systemColors.secondaryBackground, borderColor: systemColors.separator };
  return (
    <View pointerEvents="box-none" style={[styles.stack, { bottom: bottom + spacing[2] }]}>
      <ActivityPill
        title="Posting 3 videos and 2 more"
        state="running"
        progress={0.6}
        collapsed={collapsed}
        onPress={noop}
        onHide={noop}
        hideLabel="Hide activity"
      />
      <View style={[styles.card, surface]}>
        <Icon name="offline.unavailable" size={16} color={brandColors.warning} />
        <Text variant="footnote">You're offline. Sends save on this phone.</Text>
      </View>
      <View style={styles.rest}>
        <RestTimerPillView display={timerDisplay()} onPress={noop} onTogglePause={noop} onReset={noop} />
      </View>
      <View style={[styles.card, styles.player, surface]}>
        <View style={[styles.playerArt, { backgroundColor: systemColors.tertiaryFill }]} />
        <View style={styles.playerText}>
          <Text variant="subheadline" emphasized numberOfLines={1}>
            Swooped
          </Text>
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            V4 · 40°
          </Text>
        </View>
        <Icon name="lightbulb" size={22} color={systemColors.label} />
        <Icon name="queue" size={22} color={systemColors.label} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { position: 'absolute', left: spacing[3], right: spacing[3], gap: spacing[2] },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    padding: spacing[3],
    borderRadius: borderRadius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rest: { alignItems: 'center' },
  player: { minHeight: 56, borderRadius: borderRadius.xl, gap: spacing[3] },
  playerArt: { width: 32, height: 40, borderRadius: borderRadius.sm },
  playerText: { flex: 1 },
});
