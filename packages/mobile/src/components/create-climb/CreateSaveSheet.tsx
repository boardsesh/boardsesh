import { memo, useCallback, useRef } from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { SaveSheetModel, SaveSheetRow } from '@boardsesh/create-climb-react';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { InsetGroupedList } from '../InsetGroupedList';
import { ListRow } from '../ListRow';
import { Icon } from '../Icon';
import { StatusPill } from '../StatusPill';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { usePartnerAppsEnabled } from '../../lib/graphql/hooks/use-connected-apps';
import { saveSheetRowCopy, type SaveSheetCopyContext } from './save-sheet-copy';
import type { SaveTarget } from './use-create-climb-screen';

export type CreateSaveSheetViewProps = {
  model: SaveSheetModel;
  context: SaveSheetCopyContext;
  onPick: (target: SaveTarget) => void;
};

/**
 * The Save sheet's rows: Public, Ask for feedback (not offered yet, so shown
 * with a "Soon" pill) and Draft. A row tap is the choice, so it saves at once.
 * No confirm button below them.
 */
export const CreateSaveSheetView = memo(function CreateSaveSheetView({
  model,
  context,
  onPick,
}: CreateSaveSheetViewProps) {
  const { t } = useTranslation('climbs');
  const { systemColors } = useTheme();
  const lastIndex = model.rows.length - 1;
  return (
    <View style={styles.body}>
      <InsetGroupedList separatorInset="gutter" testID="create-save-sheet-rows">
        {model.rows.map((row, index) => (
          <SaveSheetRowView
            key={row.id}
            row={row}
            context={context}
            onPick={onPick}
            last={index === lastIndex}
            soonLabel={t('mobile.create.wizard.saveSheet.soon')}
            checkColor={systemColors.accent}
          />
        ))}
      </InsetGroupedList>
    </View>
  );
});

const SaveSheetRowView = memo(function SaveSheetRowView({
  row,
  context,
  onPick,
  last,
  soonLabel,
  checkColor,
}: {
  row: SaveSheetRow;
  context: SaveSheetCopyContext;
  onPick: (target: SaveTarget) => void;
  last: boolean;
  soonLabel: string;
  checkColor: ColorValue;
}) {
  const { t } = useTranslation('climbs');
  const copy = saveSheetRowCopy(row, context, t);
  const handlePress = useCallback(() => {
    if (row.id === 'feedback') {
      return;
    }
    onPick(row.id);
  }, [onPick, row.id]);
  const renderTrailing = () => {
    if (row.soon) {
      return <StatusPill label={soonLabel} />;
    }
    return row.checked ? <Icon name="confirm" size={18} color={checkColor} /> : undefined;
  };
  const trailing = renderTrailing();
  return (
    <ListRow
      testID={`create-save-sheet-${row.id}`}
      title={copy.title}
      subtitle={copy.description}
      wrapSubtitle
      trailing={trailing}
      onPress={row.disabled ? undefined : handlePress}
      disabled={row.disabled}
      showSeparator={!last}
      accessibilityState={{ selected: row.checked, disabled: row.disabled }}
    />
  );
});

type CreateSaveSheetProps = {
  visible: boolean;
  model: SaveSheetModel;
  sprayWall: boolean;
  sprayWallPublic: boolean;
  onClose: () => void;
  /**
   * The picked visibility, delivered once the sheet has fully gone: the save
   * may close the editor, and a route pop under a sheet still on screen is
   * the overlap the sheet coordinator exists to prevent.
   */
  onPick: (target: SaveTarget) => void;
};

/** "Save climb": content-sized, three rows, a row tap saves. */
export function CreateSaveSheet({ visible, model, sprayWall, sprayWallPublic, onClose, onPick }: CreateSaveSheetProps) {
  const { t } = useTranslation('climbs');
  const partnerAppsEnabled = usePartnerAppsEnabled();
  const pickedRef = useRef<SaveTarget | null>(null);
  const handlePick = useCallback(
    (target: SaveTarget) => {
      pickedRef.current = target;
      onClose();
    },
    [onClose],
  );
  const handleFullyDismissed = useCallback(() => {
    const picked = pickedRef.current;
    pickedRef.current = null;
    if (picked) {
      onPick(picked);
    }
  }, [onPick]);
  const subtitle =
    model.editHoursLeft !== null
      ? t('mobile.create.wizard.saveSheet.editableFor', { count: model.editHoursLeft })
      : undefined;
  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      onFullyDismissed={handleFullyDismissed}
      enableDynamicSizing
      androidContentSized
      enablePanDownToClose
      header={
        <SheetTopBar
          title={t('mobile.create.wizard.saveSheet.title')}
          subtitle={subtitle}
          leading={{ kind: 'close', onPress: onClose }}
        />
      }
    >
      <CreateSaveSheetView
        model={model}
        context={{ sprayWall, sprayWallPublic, partnerAppsEnabled }}
        onPick={handlePick}
      />
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[4],
  },
});
