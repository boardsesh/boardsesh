import { boardTypeLabel } from '@boardsesh/board-constants/board-type-labels';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, cardCorners, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { useProfileFormat } from './use-profile-format';

export type ImportHintCardProps = {
  /** The climber's board brand when known ("kilter"); null for the generic wording. */
  boardType: string | null;
  onAction: () => void;
  onDismiss: () => void;
};

const ICON_TILE = 40;
const CLOSE_DISC = 28;

/**
 * The in-flow invitation to bring an existing logbook across. Names the board brand the climber
 * logs on, as a description of what they use ("Bring your Kilter logbook"), never as an
 * endorsement. Never a banner over content.
 */
export const ImportHintCard = memo(function ImportHintCard({ boardType, onAction, onDismiss }: ImportHintCardProps) {
  const { surfaces, systemColors } = useTheme();
  const { t } = useProfileFormat();
  const board = boardType ? boardTypeLabel(boardType) : null;
  return (
    <View style={[styles.card, { backgroundColor: surfaces.plain.card, borderColor: systemColors.separator }]}>
      <View style={[styles.iconTile, { backgroundColor: surfaces.plain.tile }]}>
        <Icon name="tray.arrow.down" size={20} color={systemColors.label} />
      </View>
      <View style={styles.text}>
        <Text variant="headline" style={styles.title}>
          {board ? t('mobile.profileSummary.import.title', { board }) : t('mobile.profileSummary.import.titleGeneric')}
        </Text>
        <Text variant="subheadline" tone="secondary">
          {board ? t('mobile.profileSummary.import.body', { board }) : t('mobile.profileSummary.import.bodyGeneric')}
        </Text>
        <View style={styles.action}>
          <Button title={t('mobile.profileSummary.import.action')} onPress={onAction} variant="filled" size="small" />
        </View>
      </View>
      <PressableSurface
        onPress={onDismiss}
        feedback="opacity"
        accessibilityLabel={t('mobile.profileSummary.import.dismiss')}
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
  action: { alignSelf: 'flex-start', marginTop: spacing[2] },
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
