import { ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { ModalSheet } from '../ModalSheet';
import { PressableSurface } from '../PressableSurface';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { EmojiButtons } from './EmojiButtons';
import type { PickedKind } from './use-editor-tools';
import { useStickerNames } from './use-sticker-names';

export type InstagramAddSheetProps = {
  visible: boolean;
  /** There is no board to draw on someone's own wall. */
  hasBoard: boolean;
  /** What the sticker says or would say, or null when nobody knows. */
  tries: number | null;
  /** What is on the video already. One of each is enough, so tapping it goes there. */
  isOn: (kind: PickedKind) => boolean;
  /** No more fit on one video. */
  isFull: boolean;
  onText: () => void;
  onPick: (kind: PickedKind) => void;
  onEmoji: (emoji: string) => void;
  onClose: () => void;
  onFullyDismissed: () => void;
  onPresented?: () => void;
};

/** Everything there is to put on the copy for Instagram. One tap puts it there and closes the sheet. */
export function InstagramAddSheet({
  visible,
  hasBoard,
  tries,
  isOn,
  isFull,
  onText,
  onPick,
  onEmoji,
  onClose,
  onFullyDismissed,
  onPresented,
}: InstagramAddSheetProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const { kinds, sentIn } = useStickerNames();
  const row = (kind: PickedKind, label: string) => {
    const isThere = isOn(kind);
    return <Row key={kind} label={label} isOn={isThere} disabled={isFull && !isThere} onPress={() => onPick(kind)} />;
  };
  return (
    <ModalSheet
      visible={visible}
      enableDynamicSizing
      onDisplaced={onClose}
      onClose={onClose}
      onRequestClose={onClose}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
      scrollable
      header={<SheetTopBar title={t('yours.add')} leading={{ kind: 'close', onPress: onClose }} />}
    >
      <View style={styles.body}>
        {isFull ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {t('editor.full')}
          </Text>
        ) : null}
        <InsetGroupedList separatorInset="gutter">
          <Row label={t('editor.text')} isOn={false} disabled={isFull} onPress={onText} />
          {hasBoard ? row('board', kinds.board) : null}
          {row('nameGrade', kinds.nameGrade)}
          {row('attempts', tries === null ? t('editor.askTries') : sentIn(tries))}
          {row('flash', kinds.flash)}
          {row('send', kinds.send)}
        </InsetGroupedList>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <EmojiButtons disabled={isFull} onPick={onEmoji} />
        </ScrollView>
      </View>
    </ModalSheet>
  );
}

type RowProps = { label: string; isOn: boolean; disabled: boolean; onPress: () => void };

function Row({ label, isOn, disabled, onPress }: RowProps) {
  const { systemColors } = useTheme();
  return (
    <PressableSurface
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: isOn, disabled }}
      style={insetGroupedRowStyles.row}
    >
      <View style={insetGroupedRowStyles.text}>
        <Text variant="body" color={disabled ? systemColors.tertiaryLabel : systemColors.label}>
          {label}
        </Text>
      </View>
      {isOn ? <Icon name="check.small" size={18} color={systemColors.secondaryLabel} /> : null}
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[3] },
});
