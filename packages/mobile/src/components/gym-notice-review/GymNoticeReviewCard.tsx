import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { formatRelativeTime } from '../../lib/format-relative-time';
import type { GymNoticeReviewItem } from '../../lib/gym-notices/use-gym-notice-review';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { countReasons, waitingOnCard } from '../comment-review/reported-words';
import { useCommentReviewWords } from '../comment-review/use-comment-review-words';
import { ReportLines } from '../moderation/ReportLines';
import { ReviewCard, type ReviewCardChoice } from '../moderation/ReviewCard';
import type { ReviewState } from '../moderation/use-queue-decisions';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

/** Room to tap a line of text. */
const ROW_HEIGHT = 44;

/** Keep them stable: every card draws again when one changes. */
export type GymNoticeReviewActions = {
  onOpenGym: (item: GymNoticeReviewItem) => void;
  onOpenAuthor: (item: GymNoticeReviewItem) => void;
  onRemove: (item: GymNoticeReviewItem) => void;
  onKeep: (item: GymNoticeReviewItem) => void;
};

type GymNoticeReviewCardProps = GymNoticeReviewActions & {
  item: GymNoticeReviewItem;
  state: ReviewState;
  isOffline: boolean;
};

/** One gym notice that waits for an admin: whose gym, the words, who wrote them, who says what, and what to do. */
export const GymNoticeReviewCard = memo(function GymNoticeReviewCard({
  item,
  state,
  isOffline,
  onOpenGym,
  onOpenAuthor,
  onRemove,
  onKeep,
}: GymNoticeReviewCardProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  // A notice is reported for the reasons a comment is.
  const { reported } = useCommentReviewWords();
  const { noticeUuid, gymName, body, author, postedAt, isLive, reports, waitingReports, waitingSince } = item;
  const isWorking = state === 'working';
  const isLocked = isOffline || isWorking;
  const choices = useMemo<ReviewCardChoice[]>(() => {
    const keep: ReviewCardChoice = {
      action: {
        // One that isn't up can't be left up. Its reports can still be answered.
        label: isLive ? t('review.leaveUp') : t('review.close'),
        systemIcon: 'checkmark.circle',
        disabled: isLocked,
      },
      run: () => onKeep(item),
    };
    const remove: ReviewCardChoice = {
      action: {
        label: t('review.comments.remove'),
        systemIcon: 'trash',
        destructive: true,
        disabled: isLocked,
      },
      run: () => onRemove(item),
    };
    return isLive ? [remove, keep] : [keep];
  }, [t, item, isLive, isLocked, onRemove, onKeep]);
  const secondary = systemColors.secondaryLabel;
  const waitingHere = waitingOnCard(reports);

  return (
    <ReviewCard readAs={`${noticeUuid}:${isLive}`} state={state} isWorking={isWorking} choices={choices}>
      <View>
        <PressableSurface
          onPress={() => onOpenGym(item)}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityHint={t('review.notices.opensGym')}
          style={styles.row}
        >
          <Text variant="headline" style={styles.name}>
            {gymName}
          </Text>
          <NavigationChevron size={14} />
        </PressableSurface>
        <Text variant="footnote" color={secondary}>
          {[
            t('review.count', { count: waitingReports }),
            t('review.since', { when: formatRelativeTime(waitingSince) }),
          ].join(' · ')}
        </Text>
      </View>
      <View style={[styles.notice, { backgroundColor: systemColors.tertiaryFill }]} accessible>
        <Text>{body}</Text>
        <Text variant="caption1" color={secondary}>
          {[formatRelativeTime(postedAt), isLive ? t('review.notices.live') : t('review.notices.over')].join(' · ')}
        </Text>
      </View>
      {author ? (
        <PressableSurface
          onPress={() => onOpenAuthor(item)}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityHint={t('review.notices.opensProfile')}
          style={styles.row}
        >
          <Text variant="subheadline" style={styles.name}>
            {t('review.notices.postedBy', { name: author.displayName?.trim() || t('compare.climber') })}
          </Text>
          <NavigationChevron size={14} />
        </PressableSurface>
      ) : (
        <Text variant="subheadline" color={secondary}>
          {t('review.notices.postedBy', { name: t('review.deletedAccount') })}
        </Text>
      )}
      {waitingHere > 1 ? (
        <View style={styles.reasons} accessible>
          {countReasons(reports).map(({ reason, count }) => (
            <Text key={reason} variant="subheadline">
              {`${reported(reason)} · ${count}`}
            </Text>
          ))}
          {waitingReports > waitingHere ? (
            <Text variant="caption1" color={secondary}>
              {t('review.comments.counted', { count: waitingHere })}
            </Text>
          ) : null}
        </View>
      ) : null}
      {reports.map((report) => (
        <ReportLines
          key={report.id}
          report={report}
          reason={reported(report.reason)}
          outcome={report.outcome && (report.outcome === 'REMOVE' ? t('review.tookDown') : t('review.leftUp'))}
        />
      ))}
    </ReviewCard>
  );
});

const styles = StyleSheet.create({
  row: { minHeight: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  name: { flexShrink: 1 },
  notice: { padding: spacing[3], borderRadius: borderRadius.md, borderCurve: 'continuous', gap: spacing[1] },
  reasons: { gap: spacing[1] },
});
