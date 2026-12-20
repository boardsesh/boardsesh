import type { ProfileGradeRef } from '@boardsesh/profile-stats';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { SESSIONS_PREVIEW_ROWS } from '../../lib/profile-summary/previews';
import { spacing } from '../../theme/tokens';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { ShelfHeader } from '../ShelfHeader';
import { Text } from '../Text';
import { useProfileFormat } from './use-profile-format';

/** A thin projection of one session: what the preview row draws. */
export type SessionPreviewEntry = {
  key: string;
  /** Local date of the session's first tick, `YYYY-MM-DD`. */
  date: string;
  sends: number;
  hardest: ProfileGradeRef | null;
};

export type SessionsPreviewCardProps = {
  /** Newest first. The card shows the first three. */
  entries: readonly SessionPreviewEntry[];
  /** Leave out to drop See all. */
  onSeeAll?: () => void;
  onOpenSession: (key: string) => void;
};

export const SessionsPreviewCard = memo(function SessionsPreviewCard({
  entries,
  onSeeAll,
  onOpenSession,
}: SessionsPreviewCardProps) {
  const { t, count, grade, shortDate } = useProfileFormat();
  if (entries.length === 0) {
    return null;
  }
  return (
    <View>
      <ShelfHeader
        title={t('mobile.profileSummary.sessions.title')}
        action={onSeeAll ? { label: t('mobile.profileSummary.seeAll'), onPress: onSeeAll } : undefined}
      />
      <View style={styles.list}>
        <InsetGroupedList separatorInset="regular">
          {entries.slice(0, SESSIONS_PREVIEW_ROWS).map((entry) => {
            const hardest = grade(entry.hardest);
            const sends = count('sends', entry.sends);
            const meta = hardest ? t('mobile.profileSummary.sessions.metaHardest', { sends, grade: hardest }) : sends;
            return (
              <PressableSurface
                key={entry.key}
                feedback="none"
                onPress={() => onOpenSession(entry.key)}
                accessibilityLabel={`${shortDate(entry.date)}, ${meta}`}
                style={insetGroupedRowStyles.row}
              >
                <View style={insetGroupedRowStyles.text}>
                  <Text variant="body" numberOfLines={1}>
                    {shortDate(entry.date)}
                  </Text>
                  <Text variant="footnote" tone="secondary" numberOfLines={1}>
                    {meta}
                  </Text>
                </View>
              </PressableSurface>
            );
          })}
        </InsetGroupedList>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  list: { marginHorizontal: spacing[4], marginTop: spacing[2] },
});
