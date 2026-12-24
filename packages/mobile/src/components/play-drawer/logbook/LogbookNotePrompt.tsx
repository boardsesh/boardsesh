import { memo, type ComponentRef, type Ref } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from '../../Text';
import { Icon } from '../../Icon';
import { PressableSurface } from '../../PressableSurface';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';

const EDIT_GLYPH_SIZE = 18;
const TARGET = 44;
const WHOLE_NOTE_REACH = 12;
/** On the card only: the composer holds all of it, and a screen reader hears all of it. */
const CARD_NOTE_LINES = 3;

type LogbookNoteGapProps = {
  /** "What made it go?", from `formatNoteQuestion`. */
  question: string;
  onPress: () => void;
  /** Measures the gap, so a caller can tell when it is really on screen. */
  viewRef?: Ref<ComponentRef<typeof View>>;
  onLayout?: () => void;
};

/**
 * A log with no note: a button drawn as an empty field, holding the question.
 * It opens the composer; nothing is typed here.
 */
export const LogbookNoteGap = memo(function LogbookNoteGap({
  question,
  onPress,
  viewRef,
  onLayout,
}: LogbookNoteGapProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  return (
    <View ref={viewRef} onLayout={onLayout} collapsable={false}>
      <PressableSurface
        testID="logbook-note-gap"
        onPress={onPress}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={question}
        accessibilityHint={t('mobile.logbook.note.addHint')}
        style={[styles.gap, { borderColor: systemColors.tertiaryLabel, backgroundColor: systemColors.fill }]}
      >
        <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.text}>
          {question}
        </Text>
        <Icon name="edit" size={EDIT_GLYPH_SIZE} color={systemColors.accent} />
      </PressableSurface>
    </View>
  );
});

type LogbookNoteProps = {
  note: string;
  /** Opens the composer on this note. Absent while the log cannot be edited yet. */
  onPress?: () => void;
  /** All of it, where the list scrolls. The card cuts it short. */
  whole?: boolean;
};

/** A log's note, where the gap was. Tapping it opens the composer on the same words. */
export const LogbookNote = memo(function LogbookNote({ note, onPress, whole = false }: LogbookNoteProps) {
  const { t } = useTranslation('session');
  const lines = whole ? undefined : CARD_NOTE_LINES;
  if (!onPress) {
    return (
      <Text variant="subheadline" numberOfLines={lines} accessibilityLabel={note}>
        {note}
      </Text>
    );
  }
  return (
    <PressableSurface
      testID="logbook-note"
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={note}
      accessibilityHint={t('mobile.logbook.note.editHint')}
      style={whole ? styles.wholeNote : styles.note}
    >
      <Text variant="subheadline" numberOfLines={lines}>
        {note}
      </Text>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  gap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: TARGET,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderWidth: 1,
    borderRadius: borderRadius.lg,
  },
  text: {
    flex: 1,
  },
  note: {
    justifyContent: 'center',
    minHeight: TARGET,
  },
  // One line of text plus this is the full target. The margin hands the room
  // back, so the words sit right under the log they belong to.
  wholeNote: {
    paddingVertical: WHOLE_NOTE_REACH,
    marginVertical: -WHOLE_NOTE_REACH,
  },
});
