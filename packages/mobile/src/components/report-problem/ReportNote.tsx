import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { OTHER_REASON_NOTE_MIN_LENGTH, REPORT_NOTE_MAX_LENGTH } from '@boardsesh/directory-moderation';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { TickNoteField } from '../tick';

type ReportNoteProps = {
  note: string;
  /** Never gets more than the server takes. */
  onChange: (note: string) => void;
  /** "Something else" says nothing by itself, so it needs a few words. */
  isNeeded: boolean;
  /** The report is on its way. */
  isLocked?: boolean;
  /** In place of the usual one, which has them tell the Boardsesh team. */
  placeholder?: string;
};

/** What they add to the reason they picked, and how much is missing while it is too short. */
export function ReportNote({ note, onChange, isNeeded, isLocked = false, placeholder }: ReportNoteProps) {
  const { t } = useTranslation('boards');
  const { t: video } = useTranslation('video');
  const change = useCallback((next: string) => onChange(next.slice(0, REPORT_NOTE_MAX_LENGTH)), [onChange]);
  const missing = isNeeded ? Math.max(0, OTHER_REASON_NOTE_MIN_LENGTH - note.trim().length) : 0;
  const usual = isNeeded ? video('report.noteNeeded') : t('report.noteLabel');
  return (
    <View style={styles.note}>
      <TickNoteField
        submitBehavior="newline"
        value={note}
        onChangeText={change}
        editable={!isLocked}
        placeholder={placeholder ?? usual}
        accessibilityLabel={isNeeded ? t('report.noteRequiredLabel') : t('report.noteLabel')}
      />
      {missing > 0 ? (
        <Text variant="footnote" tone="secondary">
          {t('report.noteRemaining', { count: missing })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ note: { gap: spacing[2] } });
