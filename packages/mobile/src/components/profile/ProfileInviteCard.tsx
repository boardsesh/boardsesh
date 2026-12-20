import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, cardCorners, spacing } from '../../theme/tokens';
import { CardActionRow } from '../CardActionRow';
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
const CLOSE_TARGET = 44;
const CLOSE_DISC = 28;
const CLOSE_INSET = spacing[1];
/**
 * The title reaches at least down to the close disc's lowest point, so the row under it, where the
 * button can sit at the trailing edge, starts a text gap below the close at any text size.
 */
const TITLE_MIN_HEIGHT = CLOSE_INSET + (CLOSE_TARGET + CLOSE_DISC) / 2 - spacing[4];

/**
 * An in-flow invitation on your own Profile and on Home: an icon tile, a title and a line, one
 * button on the trailing edge, and a close in the corner. The button shares the line's row when
 * both fit, so a short line makes a two-line card; a long line or a large text size puts the
 * button under it. Sits in the list with the cards around it, never as a banner over them.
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
        <CardActionRow
          leading={
            <Text variant="subheadline" tone="secondary">
              {body}
            </Text>
          }
          leadingKey={body}
          primary={{ title: actionLabel, onPress: onAction, variant: 'filled', size: 'small' }}
        />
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
  title: { paddingRight: spacing[4], minHeight: TITLE_MIN_HEIGHT },
  closeTarget: {
    position: 'absolute',
    top: CLOSE_INSET,
    right: CLOSE_INSET,
    width: CLOSE_TARGET,
    height: CLOSE_TARGET,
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
