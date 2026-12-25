import { useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { LONGEST_TEXT, type TextLook } from '@boardsesh/video-edit';
import { useKeyboardHeight } from '../../hooks/use-keyboard-height';
import { spacing } from '../../theme/tokens';
import { textStyles } from '../../theme/typography';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { COMPARE_TEXT_SCALE } from '../video-compare/compare-styles';
import { usePageTop } from '../video-post/use-page-top';
import { EditorRow } from './EditorRow';
import { TEXT_LOOK } from './StickerArt';
import { LookChips } from './TextPanel';

type TextEntryProps = {
  words: { text: string; look: TextLook };
  onCancel: () => void;
  onDone: (text: string, look: TextLook) => void;
};

/** Writing the words, over the whole editor so the keyboard has room. They look the way they will on the video. */
export function TextEntry({ words, onCancel, onDone }: TextEntryProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const paddingTop = usePageTop();
  const [text, setText] = useState(words.text);
  const [look, setLook] = useState(words.look);
  const { ground, ink } = TEXT_LOOK[look];
  // On iPhone the keyboard's height has the bar at the bottom in it already.
  const paddingBottom = Platform.OS === 'ios' && keyboard > 0 ? keyboard : keyboard + insets.bottom;
  return (
    <View style={[styles.page, { paddingTop, paddingBottom }]} accessibilityViewIsModal testID="text-entry">
      <SheetTopBar
        title={t('editor.text')}
        leading={{ kind: 'cancel', onPress: onCancel }}
        trailing={{
          kind: 'confirm',
          label: common('actions.done'),
          prominent: true,
          // Nothing to add yet. Words that were there can be emptied: that takes them off.
          disabled: text.trim() === '' && words.text === '',
          onPress: () => onDone(text, look),
        }}
      />
      <ReadableColumn style={styles.column}>
        <View style={styles.room}>
          <TextInput
            value={text}
            onChangeText={setText}
            autoFocus
            multiline
            maxLength={LONGEST_TEXT}
            maxFontSizeMultiplier={COMPARE_TEXT_SCALE}
            placeholder={t('editor.placeholder')}
            placeholderTextColor={storyColors.secondaryLabel}
            selectionColor={storyColors.accent}
            accessibilityLabel={t('editor.text')}
            style={[
              styles.words,
              // An empty field is only a hint, and that has to be read as well.
              text === '' ? { color: storyColors.label } : { color: ink, backgroundColor: ground },
            ]}
          />
        </View>
        <EditorRow choiceOf={t('editor.look')}>
          <LookChips look={look} onPick={setLook} />
        </EditorRow>
      </ReadableColumn>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { ...StyleSheet.absoluteFill, backgroundColor: storyColors.ground },
  column: { flex: 1, paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
  room: { flex: 1, justifyContent: 'center' },
  words: {
    alignSelf: 'center',
    minWidth: 160,
    maxWidth: '100%',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    borderRadius: 16,
    fontSize: textStyles.title1.fontSize,
    fontWeight: textStyles.title1.fontWeight,
    textAlign: 'center',
  },
});
