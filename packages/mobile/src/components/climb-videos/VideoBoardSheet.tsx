import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { boardTypeName, videoPlace } from '../../lib/climb-videos/video-place';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { ModalSheet } from '../ModalSheet';
import { RadioGroup } from '../RadioGroup';
import type { RadioOption } from '../RadioGroup.types';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import type { PickableBoard } from './use-video-boards';

/** No board has an empty uuid. */
const NO_BOARD = '';

export type VideoBoardSheetProps = {
  /** The climb's type of board, which everybody sees. */
  boardName: string;
  /** Those the climber can pick. While the server has not answered, only what this phone knows of. */
  boards: readonly PickableBoard[];
  chosenUuid: string | null;
  /** `loading`: the server is still looking for theirs. */
  list: 'ready' | 'loading' | 'failed';
  isSaving?: boolean;
  problem?: string | null;
  visible: boolean;
  /** A tap is the answer. Whoever shows the sheet closes it. */
  onPick: (boardUuid: string | null) => void;
  onAskAgain: () => void;
  onClose: () => void;
  onFullyDismissed: () => void;
  onPresented?: () => void;
};

/** Which board a video shows, or that it shows none. */
export default function VideoBoardSheet({
  boardName,
  boards,
  chosenUuid,
  list,
  isSaving = false,
  problem = null,
  visible,
  onPick,
  onAskAgain,
  onClose,
  onFullyDismissed,
  onPresented,
}: VideoBoardSheetProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const typeName = boardTypeName(boardName, t);
  const options = useMemo(
    () => [
      ...boards.map((board): RadioOption<string> => ({
        value: board.uuid,
        label: videoPlace(board, boardName, t),
        description: board.isShown === false ? t('place.onlyType', { type: typeName }) : undefined,
        disabled: isSaving,
      })),
      {
        value: NO_BOARD,
        label: t('place.none'),
        description: t('place.onlyType', { type: typeName }),
        disabled: isSaving,
      },
    ],
    [boards, boardName, typeName, isSaving, t],
  );
  return (
    <ModalSheet
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      androidContentSized
      onDisplaced={onClose}
      onClose={onClose}
      onRequestClose={onClose}
      enablePanDownToClose={!isSaving}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
      scrollable
      header={
        <SheetTopBar title={t('place.which')} leading={{ kind: 'close', onPress: onClose, disabled: isSaving }} />
      }
    >
      <View style={styles.body}>
        <InlineSheetError message={problem} visible={visible} scope="video-board" />
        <RadioGroup
          options={options}
          value={chosenUuid ?? NO_BOARD}
          onChange={(uuid) => onPick(uuid === NO_BOARD ? null : uuid)}
        />
        {list === 'loading' || isSaving ? (
          <ActivityIndicator accessibilityLabel={isSaving ? t('place.saving') : t('place.loading')} />
        ) : null}
        {list === 'failed' ? (
          <>
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {t('place.failed')}
            </Text>
            <InsetGroupedList>
              <InsetGroupedActionRow icon="refresh" label={t('sent.tryAgain')} onPress={onAskAgain} />
            </InsetGroupedList>
          </>
        ) : null}
        {list === 'ready' ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {boards.length === 0 ? t('place.noneFit') : t('place.whatShows')}
          </Text>
        ) : null}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[4] },
});
