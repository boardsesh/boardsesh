import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { InlineSheetError } from '../InlineSheetError';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { BoardOptions, type BoardOptionsProps } from './BoardOptions';

export type VideoBoardSheetProps = BoardOptionsProps & {
  problem?: string | null;
  /** What there is to know about the board that it names now. */
  note?: string | null;
  visible: boolean;
  onClose: () => void;
  onFullyDismissed: () => void;
  onPresented?: () => void;
};

/** Which board a video shows, or that it shows none. A tap is the answer, and whoever shows the sheet closes it. */
export default function VideoBoardSheet({
  problem = null,
  note = null,
  visible,
  onClose,
  onFullyDismissed,
  onPresented,
  ...options
}: VideoBoardSheetProps) {
  const { isSaving = false } = options;
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  return (
    <ModalSheet
      visible={visible}
      // As tall as what there is to pick, so the sizes under their boards are in sight.
      enableDynamicSizing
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
        {note ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {note}
          </Text>
        ) : null}
        <BoardOptions {...options} />
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[4] },
});
