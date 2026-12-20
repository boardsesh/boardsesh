import { useCallback } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { BoardLayerColorKey } from '@boardsesh/board-layers';
import type { QuantumClimbLightTargetError, QuantumLayerAction } from '../../lib/ble/quantum-climb-lights';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { InlineSheetError } from '../InlineSheetError';
import { ListRow } from '../ListRow';
import { ModalSheet } from '../ModalSheet';
import { targetErrorLabel } from './quantum-ble-control-model';

export type QuantumLayerControlRow = Readonly<{
  slot: number;
  colorKey: BoardLayerColorKey;
  colorHex: string;
  action: QuantumLayerAction;
  /** Picking this color lights a climb (`canPickQuantumLayer`); otherwise the row is not a button. */
  canPick: boolean;
}>;

export type QuantumLayerRemovalRow = Readonly<{
  controllerUserUuid: string;
  controllerRouteUuid: string;
  colorKey?: BoardLayerColorKey;
  colorHex: string;
}>;

type QuantumBleControlSheetProps = {
  visible: boolean;
  rows: readonly QuantumLayerControlRow[];
  targetError: QuantumClimbLightTargetError | null;
  removals: readonly QuantumLayerRemovalRow[];
  busyAction: string | number | null;
  /** The failed action's message (`quantumSheetErrorMessage`), shown above the colors. */
  actionError: string | null;
  onLayerPress: (row: QuantumLayerControlRow) => void;
  onRemove: (row: QuantumLayerRemovalRow) => void;
  onDisconnect: () => void;
  onClose: () => void;
  /** Passed to `ModalSheet`: fires once the sheet has opened and laid out (dev stories). */
  onPresented?: () => void;
};

/** The row whose action is in flight; `ListRow` adds `disabled` to every row while one is. */
const BUSY_STATE = { busy: true } as const;

function colorLabel(colorKey: BoardLayerColorKey, t: TFunction<'common'>): string {
  switch (colorKey) {
    case 'green':
      return t('lightControl.quantum.colors.green');
    case 'cyan':
      return t('lightControl.quantum.colors.cyan');
    case 'magenta':
      return t('lightControl.quantum.colors.magenta');
    case 'yellow':
      return t('lightControl.quantum.colors.yellow');
    default:
      return assertNever(colorKey);
  }
}

function assertNever(colorKey: never): never {
  throw new Error(`Unsupported Quantum layer color: ${String(colorKey)}`);
}

function actionLabel(
  action: QuantumLayerAction,
  targetError: QuantumClimbLightTargetError | null,
  t: TFunction<'common'>,
): string {
  switch (action.kind) {
    case 'light':
      return t('session:playView.wallControl.lightEveryClimb');
    case 'replace':
      return t('session:playView.wallControl.lightEveryClimb');
    case 'active':
      return t('lightControl.quantum.active');
    case 'unavailable':
      if (action.reason === 'color-in-use') {
        return t('lightControl.quantum.foreign');
      }
      if (action.reason === 'board-full') {
        return t('lightControl.quantum.boardFull');
      }
      return targetErrorLabel(targetError, t);
  }
}

/** The climber explicitly chooses a free color to start driving this phone's layer. */
export function QuantumBleControlSheet({
  visible,
  rows,
  targetError,
  removals,
  busyAction,
  actionError,
  onLayerPress,
  onRemove,
  onDisconnect,
  onClose,
  onPresented,
}: QuantumBleControlSheetProps) {
  const { t } = useTranslation('common');
  const { systemColors } = useTheme();
  const handleDisconnect = useCallback(() => {
    onDisconnect();
    onClose();
  }, [onClose, onDisconnect]);
  // While any action runs, rows stay the same buttons (focus stays put) but ignore presses.
  const anyBusy = busyAction !== null;

  return (
    <ModalSheet
      visible={visible}
      enableDynamicSizing
      onClose={onClose}
      onPresented={onPresented}
      enablePanDownToClose
      scrollable
    >
      <View style={styles.content}>
        {/* Above the rows: the content-sized sheet grows upward and no row moves. */}
        <View style={styles.error}>
          <InlineSheetError message={actionError} visible={visible} scope="quantum-light-control" />
        </View>

        {rows.map((row) => {
          const translatedColor = colorLabel(row.colorKey, t);
          const subtitle = actionLabel(row.action, targetError, t);
          return (
            <ListRow
              key={row.slot}
              title={t('lightControl.quantum.layerTitle', { color: translatedColor })}
              subtitle={subtitle}
              wrapSubtitle
              leading={<View style={[styles.colorDot, { backgroundColor: row.colorHex }]} />}
              trailing={busyAction === row.slot ? <ActivityIndicator size="small" /> : undefined}
              // The row in flight stays a button even if its climb goes away
              // mid-pick, so screen-reader focus holds until the outcome lands.
              onPress={row.canPick || busyAction === row.slot ? () => onLayerPress(row) : undefined}
              // The pick's outcome buzzes once (success or error); the press does not.
              haptic={false}
              disabled={anyBusy}
              accessibilityState={busyAction === row.slot ? BUSY_STATE : undefined}
              accessibilityLabel={t('lightControl.quantum.layerAction', { color: translatedColor, action: subtitle })}
              showSeparator
            />
          );
        })}

        {removals.map((row) => (
          <ListRow
            key={row.controllerUserUuid}
            title={
              row.colorKey
                ? t('lightControl.quantum.removeColor', { color: colorLabel(row.colorKey, t) })
                : t('lightControl.quantum.remove')
            }
            leading={<View style={[styles.colorDot, { backgroundColor: row.colorHex }]} />}
            trailing={busyAction === row.controllerUserUuid ? <ActivityIndicator size="small" /> : undefined}
            onPress={() => onRemove(row)}
            disabled={anyBusy}
            accessibilityState={busyAction === row.controllerUserUuid ? BUSY_STATE : undefined}
            showSeparator
          />
        ))}

        <ListRow
          title={t('lightControl.disconnect')}
          leading={<Icon name="bluetooth.off" size={22} color={systemColors.error} />}
          onPress={handleDisconnect}
          disabled={anyBusy}
          showSeparator={false}
        />
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingTop: spacing[2],
  },
  error: {
    paddingHorizontal: spacing[4],
  },
  colorDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0,0,0,0.28)',
  },
});
