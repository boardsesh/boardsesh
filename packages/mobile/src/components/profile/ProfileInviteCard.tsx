import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, cardCorners, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

export type ProfileInviteCardProps = {
  icon: IconName;
  title: string;
  body: string;
  actionLabel: string;
  onAction: () => void;
  /** The close button's VoiceOver label. */
  dismissLabel: string;
  onDismiss: () => void;
};

const ICON_TILE = 40;
const CLOSE_DISC = 28;

/**
 * An in-flow invitation on your own Profile: an icon tile, a title and a line, one button on the
 * trailing edge, and a close in the corner. Sits in the list with the cards around it, never as a banner over them.
 */
export const ProfileInviteCard = memo(function ProfileInviteCard({
  icon,
  title,
  body,
  actionLabel,
  onAction,
  dismissLabel,
  onDismiss,
}: ProfileInviteCardProps) {
  const { surfaces, systemColors } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: surfaces.plain.card, borderColor: systemColors.separator }]}>
      <View style={[styles.iconTile, { backgroundColor: surfaces.plain.tile }]}>
        <Icon name={icon} size={20} color={systemColors.label} />
      </View>
      <View style={styles.text}>
        <Text variant="headline" style={styles.title}>
          {title}
        </Text>
        <Text variant="subheadline" tone="secondary">
          {body}
        </Text>
        <View style={styles.action}>
          <Button title={actionLabel} onPress={onAction} variant="filled" size="small" />
        </View>
      </View>
      <PressableSurface
        onPress={onDismiss}
        feedback="opacity"
        accessibilityLabel={dismissLabel}
        style={styles.closeTarget}
      >
        <View style={[styles.closeDisc, { backgroundColor: systemColors.fill }]}>
          <Icon name="close" size={12} weight="semibold" color={systemColors.secondaryLabel} />
        </View>
      </PressableSurface>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    ...cardCorners,
    borderWidth: StyleSheet.hairlineWidth,
    marginHorizontal: spacing[4],
    padding: spacing[4],
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
  },
  iconTile: {
    width: ICON_TILE,
    height: ICON_TILE,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, minWidth: 0, gap: spacing[1] },
  // Leave room for the close button, which sits in the corner.
  title: { paddingRight: spacing[4] },
  // On the trailing edge, nearest the thumb; `flex-end` follows the reading direction.
  action: { alignSelf: 'flex-end', marginTop: spacing[2] },
  closeTarget: {
    position: 'absolute',
    top: spacing[1],
    right: spacing[1],
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeDisc: {
    width: CLOSE_DISC,
    height: CLOSE_DISC,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
