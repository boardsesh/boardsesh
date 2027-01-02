import type { SessionFeedParticipant } from '@boardsesh/shared-schema';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { Icon } from '../../Icon';
import { PressableAvatar } from '../../PressableAvatar';
import { SHELF_SECTION_GAP } from '../../ShelfHeader';
import { Text } from '../../Text';

type SessionNoteProps = {
  notes: string | null;
  goal: string | null;
  /** Who wrote it. Null when they logged nothing here, or are left unnamed. */
  author: SessionFeedParticipant | null;
};

/** What the session was for, and how it went in the words of whoever ran it. Nothing without either. */
export const SessionNote = memo(function SessionNote({ notes, goal, author }: SessionNoteProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  if (!notes && !goal) {
    return null;
  }
  return (
    <View style={styles.section}>
      {goal ? (
        <View style={styles.goal}>
          <Icon name="flag" size={14} color={systemColors.secondaryLabel} />
          <Text variant="subheadline" tone="secondary" style={styles.words}>
            {goal}
          </Text>
        </View>
      ) : null}
      {notes ? (
        <View style={styles.note}>
          {author ? (
            <PressableAvatar userId={author.userId} uri={author.avatarUrl} name={author.displayName} size={32} />
          ) : null}
          <Text
            variant="body"
            accessibilityLabel={`${t('summary.recapTitle')}: ${notes}`}
            style={[styles.words, author && styles.besideFace]}
          >
            {notes}
          </Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  section: { gap: spacing[3], paddingHorizontal: spacing[4], marginBottom: SHELF_SECTION_GAP },
  goal: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  note: { flexDirection: 'row', gap: spacing[3] },
  words: { flex: 1 },
  besideFace: { marginTop: spacing[1] },
});
