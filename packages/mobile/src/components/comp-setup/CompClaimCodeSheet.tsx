import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import QRCode from 'react-native-qrcode-svg';
import type { CompClaimCodeState } from '../../lib/comps/comp-claim-code';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Icon } from '../Icon';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar, type SheetTopBarTrailing } from '../SheetTopBar';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { Text } from '../Text';

const QR_SIZE = 220;
// QR codes need a light background to scan reliably, even in dark mode: the
// scannable surface, not themeable chrome (as in ShareAppSheet and InviteSheet).
const QR_TILE_BACKGROUND = '#FFFFFF';
const PLACEHOLDER_ICON_SIZE = 44;

export type CompClaimCodeSheetViewProps = {
  visible: boolean;
  /** The entrant's screen name, as the roster shows it. */
  name: string;
  state: CompClaimCodeState;
  /** Makes a fresh code: offered in the top bar once the code ran out or failed. */
  onRenew: () => void;
  onDismiss: () => void;
  onPresented?: () => void;
};

/**
 * The claim code staff show a walk-in a host typed in (epic #8916): the QR of
 * the claim link, whose name it is, what scanning it does, and how long it
 * still works. Close leads the top bar; once the code runs out (or could not be
 * made) the trailing action makes a new one. Nothing else in the sheet is a
 * button.
 */
export function CompClaimCodeSheetView({
  visible,
  name,
  state,
  onRenew,
  onDismiss,
  onPresented,
}: CompClaimCodeSheetViewProps) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();

  let trailing: SheetTopBarTrailing | undefined;
  if (state.kind === 'expired' || state.kind === 'failed') {
    trailing = {
      label: state.kind === 'expired' ? t('claimCode.newCode') : t('claimCode.retry'),
      kind: 'forward',
      onPress: onRenew,
      testID: 'comp-claim-code-renew',
    };
  }

  let status: string;
  switch (state.kind) {
    case 'ready':
      status = t('claimCode.minutesLeft', { count: state.minutesLeft });
      break;
    case 'expired':
      status = t('claimCode.expired');
      break;
    case 'failed':
      status = t('claimCode.failed');
      break;
    case 'linked':
      status = t('claimCode.linked', { name });
      break;
    default:
      status = t('claimCode.making');
  }

  return (
    <ModalSheet
      visible={visible}
      onClose={onDismiss}
      onPresented={onPresented}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      scrollable
      contentContainerStyle={styles.content}
      header={
        <SheetTopBar title={t('claimCode.title')} leading={{ kind: 'close', onPress: onDismiss }} trailing={trailing} />
      }
    >
      <Text variant="title3" color={systemColors.label} style={styles.centred} numberOfLines={1}>
        {name}
      </Text>
      {state.kind === 'ready' ? (
        <View
          style={[styles.tile, styles.qrTile]}
          accessible
          accessibilityRole="image"
          accessibilityLabel={t('claimCode.qrLabel', { name })}
          testID="comp-claim-code-qr"
        >
          <QRCode value={state.link} size={QR_SIZE} backgroundColor={QR_TILE_BACKGROUND} />
        </View>
      ) : (
        <View style={[styles.tile, styles.placeholder, { backgroundColor: systemColors.tertiaryFill }]}>
          <Placeholder state={state} />
        </View>
      )}
      {state.kind === 'linked' ? null : (
        <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.centred}>
          {t('claimCode.body')}
        </Text>
      )}
      <Text
        variant="footnote"
        color={state.kind === 'expired' || state.kind === 'failed' ? systemColors.label : systemColors.secondaryLabel}
        style={styles.centred}
        accessibilityLiveRegion="polite"
        testID="comp-claim-code-status"
      >
        {status}
      </Text>
    </ModalSheet>
  );
}

/** Stands in for the QR at the QR's size, so the sheet doesn't jump when a code arrives. */
function Placeholder({ state }: { state: Exclude<CompClaimCodeState, { kind: 'ready' }> }) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  switch (state.kind) {
    case 'making':
      return <ActivityIndicator accessibilityLabel={t('claimCode.making')} />;
    case 'expired':
      return <Icon name="clock" size={PLACEHOLDER_ICON_SIZE} color={systemColors.secondaryLabel} />;
    case 'linked':
      return <Icon name="tick.outline" size={PLACEHOLDER_ICON_SIZE} color={systemColors.secondaryLabel} />;
    default:
      return <Icon name="error" size={PLACEHOLDER_ICON_SIZE} color={systemColors.secondaryLabel} />;
  }
}

const styles = StyleSheet.create({
  content: {
    alignItems: 'center',
    paddingHorizontal: spacing[6],
    paddingTop: spacing[4],
    paddingBottom: spacing[6],
    gap: spacing[3],
  },
  centred: { textAlign: 'center' },
  tile: {
    padding: spacing[4],
    borderRadius: borderRadius.lg,
    marginVertical: spacing[1],
  },
  qrTile: { backgroundColor: QR_TILE_BACKGROUND },
  placeholder: {
    width: QR_SIZE + spacing[4] * 2,
    height: QR_SIZE + spacing[4] * 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
