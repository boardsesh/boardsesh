import { PressableSurface } from './PressableSurface';
import { useEffect } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { Snackbar } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Text } from './Text';
import { borderRadius, spacing, shadowColor } from '../theme/tokens';
import { useTheme } from '../providers/theme-provider';
import { createVariantComponent } from '../theme/variants';
import { useFloatingMessageBottom } from '../hooks/use-floating-message-bottom';
import type { QueueAddedSnackbarOptions } from '../providers/queue-snackbar-provider';
import { TabBarHideFollower } from './navigation/TabBarHideFollower';

const DEFAULT_DURATION = 4000;

type QueueAddedSnackbarProps = {
  visible: boolean;
  /** Changes on each show so the timer resets + the entrance replays. */
  nonce: number;
  onDismiss: () => void;
  onOpen: () => void;
  duration?: number;
  /** `kind: 'playNext'` confirms a Play next ("Playing next"). Defaults to the
   *  Play last confirmation ("Added to the end"). */
  queueAdded?: QueueAddedSnackbarOptions;
};

/** The message for this confirmation, resolved in one place so the Material and
 *  Liquid Glass implementations can't drift apart. Literal keys (never
 *  `t(variable)`) so the i18n orphan scanner can see both.
 *
 *  Both name where the climbs went, so a climber with a long queue knows whether
 *  they will reach them soon (#6772). `count` resolves the plural for a whole
 *  playlist going in (#4673). It defaults to 1, which every single-climb path
 *  relies on. */
function snackbarMessage(t: TFunction<'session'>, queueAdded: QueueAddedSnackbarOptions): string {
  const count = queueAdded.count ?? 1;
  return queueAdded.kind === 'playNext'
    ? t('mobile.queueSnackbar.playingNext', { count })
    : t('mobile.queueSnackbar.added', { count });
}

/**
 * Bottom-anchored "Playing next · Open" / "Added to the end · Open" snackbar that floats just above
 * the persistent queue bar. Rendered inside DrawerHostProvider so it can read
 * the queue state (to drop lower when the bar is hidden) and bind "Open" to the
 * host's `openQueueSheet`. Routes to a Material 3 Paper Snackbar on the Material
 * variant and to the existing Liquid-Glass pill on the Liquid Glass variant; the
 * public prop API is identical for both.
 */
export const QueueAddedSnackbar = createVariantComponent('QueueAddedSnackbar', {
  liquidGlass: QueueAddedSnackbarGlass,
  material: QueueAddedSnackbarMaterial,
});

function QueueAddedSnackbarMaterial({
  visible,
  nonce,
  onDismiss,
  onOpen,
  duration = DEFAULT_DURATION,
  queueAdded = { kind: 'added' },
}: QueueAddedSnackbarProps) {
  const { t } = useTranslation('session');
  const floatingMessageBottom = useFloatingMessageBottom();

  // Sit above the queue controls when they are showing; otherwise just above the
  // tab bar/safe area. The nonce forces a remount so the entrance + Paper's own
  // auto-dismiss timer replay on each show. Paper's wrapper is
  // pointerEvents="box-none", so taps outside the pill reach content behind it —
  // matching the glass path's absoluteFill/box-none wrapper.
  const bottom = floatingMessageBottom;
  // `bottom` already counts the safe area; Paper's own wrapper padding would add it again.
  const wrapperStyle: ViewStyle = { bottom, paddingBottom: 0 };

  return (
    <TabBarHideFollower>
      <Snackbar
        key={nonce}
        visible={visible}
        onDismiss={onDismiss}
        duration={duration}
        wrapperStyle={wrapperStyle}
        action={{
          label: t('mobile.queueSnackbar.open'),
          onPress: onOpen,
          accessibilityLabel: t('mobile.queueSnackbar.openAria'),
        }}
      >
        {snackbarMessage(t, queueAdded)}
      </Snackbar>
    </TabBarHideFollower>
  );
}

// Liquid Glass / HIG snackbar — the original implementation, unchanged.
function QueueAddedSnackbarGlass({
  visible,
  nonce,
  onDismiss,
  onOpen,
  duration = DEFAULT_DURATION,
  queueAdded = { kind: 'added' },
}: QueueAddedSnackbarProps) {
  const { systemColors } = useTheme();
  const { t } = useTranslation('session');
  const floatingMessageBottom = useFloatingMessageBottom();

  useEffect(() => {
    if (!visible) {
      return undefined;
    }
    const timer = setTimeout(onDismiss, duration);
    return () => clearTimeout(timer);
  }, [visible, nonce, duration, onDismiss]);

  // Sit above the queue controls when they are showing; otherwise just above
  // the tab bar/safe area.
  const bottom = floatingMessageBottom;

  return (
    <TabBarHideFollower>
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {visible ? (
          <Animated.View
            key={nonce}
            entering={FadeInDown.duration(220)}
            exiting={FadeOutDown.duration(180)}
            style={[styles.snackbar, { bottom, backgroundColor: systemColors.secondaryBackground }]}
            accessibilityRole="alert"
          >
            <Text variant="subheadline" color={systemColors.label} style={styles.message} numberOfLines={1}>
              {snackbarMessage(t, queueAdded)}
            </Text>
            <PressableSurface
              onPress={onOpen}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('mobile.queueSnackbar.openAria')}
            >
              <Text variant="subheadline" color={systemColors.accent} style={styles.open}>
                {t('mobile.queueSnackbar.open')}
              </Text>
            </PressableSurface>
          </Animated.View>
        ) : null}
      </View>
    </TabBarHideFollower>
  );
}

const styles = StyleSheet.create({
  snackbar: {
    position: 'absolute',
    left: spacing[2],
    right: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing[3],
    paddingVertical: spacing[3],
    paddingHorizontal: spacing[4],
    borderRadius: borderRadius.lg,
    shadowColor,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 10,
    elevation: 6,
  },
  message: {
    flexShrink: 1,
  },
  open: {
    fontWeight: '700',
  },
});
