import { useCallback, useRef } from 'react';
import { ScrollView, StyleSheet, View, type TextInputInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ModalSheet } from '../../ModalSheet';
import { SheetTopBar } from '../../SheetTopBar';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { TickNoteField } from '../../tick/TickNoteField';
import { MEDIUM_LARGE_SNAP_POINTS } from '../../sheet-snap-points';
import { LogbookHeadline } from './LogbookHeadline';
import type { NoteStarterId } from './logbook-note';
import type { PresenterGroup } from '../../../providers/sheet-presentation-provider';
import type { AscentStatusValue } from '../../../lib/ascent-status-utils';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';

export type NoteStarter = {
  id: NoteStarterId;
  /** The words it puts in the field, trailing space included. */
  text: string;
};

export type LogbookNoteSheetViewProps = {
  visible: boolean;
  /** Both set when this is mounted inside another sheet, which stays open under it. */
  presenterGroup?: PresenterGroup;
  parentSheetId?: string;
  /** "V4+ · Guessing Games". */
  subtitle: string;
  status: AscentStatusValue;
  /** "Sent in 3". */
  result: string;
  /** "40° · Thu 29 Oct". */
  place: string;
  question: string;
  text: string;
  onChangeText: (text: string) => void;
  /** Who can read the note, or null while that is not known. */
  audience: string | null;
  starters: readonly NoteStarter[];
  onInsertStarter: (starter: string) => void;
  canSave: boolean;
  saving: boolean;
  /** The last save failed: said in the top bar, over the words still in the field. */
  error: string | null;
  onSave: () => void;
  onCancel: () => void;
  onDisplaced: () => void;
  enablePanDownToClose: boolean;
  onPresented?: () => void;
};

/** The note composer for one log. Props only; `LogbookNoteSheet` holds the draft and saves it. */
export function LogbookNoteSheetView({
  visible,
  presenterGroup,
  parentSheetId,
  subtitle,
  status,
  result,
  place,
  question,
  text,
  onChangeText,
  audience,
  starters,
  onInsertStarter,
  canSave,
  saving,
  error,
  onSave,
  onCancel,
  onDisplaced,
  enablePanDownToClose,
  onPresented,
}: LogbookNoteSheetViewProps) {
  const { t } = useTranslation('session');
  const { t: tClimbs } = useTranslation('climbs');
  const { systemColors } = useTheme();

  // The tap that opened the sheet was on something drawn as a text field, so the
  // keyboard comes up. autoFocus would fire while the sheet is still off screen.
  const inputRef = useRef<TextInputInstance | null>(null);
  const handlePresented = useCallback(() => {
    inputRef.current?.focus();
    onPresented?.();
  }, [onPresented]);

  return (
    <ModalSheet
      visible={visible}
      presenterGroup={presenterGroup}
      parentSheetId={parentSheetId}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      scrollable
      androidContentSized
      onPresented={handlePresented}
      onDisplaced={onDisplaced}
      onClose={onCancel}
      onRequestClose={onCancel}
      enablePanDownToClose={enablePanDownToClose}
      header={
        <SheetTopBar
          title={t('mobile.logbook.note.title')}
          subtitle={subtitle}
          leading={{ kind: 'cancel', onPress: onCancel, disabled: saving }}
          trailing={{
            kind: 'confirm',
            label: tClimbs('mobile.tick.save'),
            onPress: onSave,
            disabled: !canSave || saving,
            loading: saving,
            prominent: true,
          }}
          error={error}
          reserveErrorSlot
        />
      }
    >
      <View style={styles.body}>
        <View style={styles.log}>
          <LogbookHeadline status={status} text={result} />
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {place}
          </Text>
        </View>
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {question}
        </Text>
        <TickNoteField
          inputRef={inputRef}
          submitBehavior="newline"
          editable={!saving}
          value={text}
          onChangeText={onChangeText}
          placeholder=""
          accessibilityLabel={question}
        />
        {audience ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {audience}
          </Text>
        ) : null}
      </View>
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        accessibilityLabel={t('mobile.logbook.note.startersAria')}
        contentContainerStyle={styles.starters}
      >
        {starters.map((starter) => (
          <PressableSurface
            key={starter.id}
            onPress={() => onInsertStarter(starter.text)}
            disabled={saving}
            accessibilityRole="button"
            accessibilityLabel={starter.text.trim()}
            style={[styles.starter, { backgroundColor: systemColors.fill }]}
          >
            <Text variant="subheadline">{starter.text.trim()}</Text>
          </PressableSurface>
        ))}
      </ScrollView>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
    gap: spacing[2],
  },
  log: {
    gap: 2,
    paddingBottom: spacing[1],
  },
  starters: {
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    paddingBottom: spacing[4],
  },
  starter: {
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: spacing[4],
    borderRadius: borderRadius.full,
  },
});
