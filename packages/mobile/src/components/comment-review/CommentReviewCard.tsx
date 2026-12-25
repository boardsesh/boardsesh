import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CommentReviewItem } from '../../lib/comment-review/comment-review-requests';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Icon } from '../Icon';
import { ReportLines } from '../moderation/ReportLines';
import { postingAction, ReviewCard, type ReviewCardChoice } from '../moderation/ReviewCard';
import { ReviewedClimber } from '../moderation/ReviewedClimber';
import type { ReviewState } from '../moderation/use-queue-decisions';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { countReasons, shownWords, waitingOnCard } from './reported-words';
import { useCommentReviewWords } from './use-comment-review-words';

/** Room to tap a line of text. */
const ROW_HEIGHT = 44;
/** Enough of the comment above it to know what it answers. */
const REPLIED_TO_LINES = 3;

/** Keep them stable: every card draws again when one changes. */
export type CommentReviewActions = {
  onOpenProfile: (item: CommentReviewItem) => void;
  onOpenPlace: (item: CommentReviewItem) => void;
  onRemove: (item: CommentReviewItem) => void;
  onKeep: (item: CommentReviewItem) => void;
  onSetPosting: (item: CommentReviewItem, allowed: boolean) => void;
};

type CommentReviewCardProps = CommentReviewActions & {
  item: CommentReviewItem;
  state: ReviewState;
  isOffline: boolean;
  /** What the comment is on is being asked for. */
  isOpening: boolean;
  /** Whether its author can post is being changed. */
  isChangingPosting: boolean;
  /** It is being changed for somebody, and that goes one at a time. */
  isPostingLocked: boolean;
};

/** One comment that waits for an admin: whose it is, on what, the words, who says what about it, and what to do. */
export const CommentReviewCard = memo(function CommentReviewCard({
  item,
  state,
  isOffline,
  isOpening,
  isChangingPosting,
  isPostingLocked,
  onOpenProfile,
  onOpenPlace,
  onRemove,
  onKeep,
  onSetPosting,
}: CommentReviewCardProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const words = useCommentReviewWords();
  const { author, body, commentedAt, entityType, repliesTo, reports, waitingReports, postingStopped } = item;
  const name = author.displayName?.trim() || t('compare.climber');
  const isGone = body === null;
  const shown = shownWords(item);
  const isWorking = state === 'working' || isChangingPosting;
  const isLocked = isOffline || isWorking;
  const choices = useMemo<ReviewCardChoice[]>(
    () => [
      ...(isGone
        ? []
        : [
            {
              action: {
                label: t('review.comments.remove'),
                systemIcon: 'trash' as const,
                destructive: true,
                disabled: isLocked,
              },
              run: () => onRemove(item),
            },
          ]),
      {
        // Nothing can be kept that isn't there. Its reports can still be answered.
        action: {
          label: isGone ? t('review.close') : t('review.comments.keep'),
          systemIcon: 'checkmark.circle',
          disabled: isLocked,
        },
        run: () => onKeep(item),
      },
      {
        action: { ...postingAction(t, name, postingStopped), disabled: isLocked || isPostingLocked },
        run: () => onSetPosting(item, postingStopped),
      },
    ],
    [t, item, name, isGone, postingStopped, isLocked, isPostingLocked, onRemove, onKeep, onSetPosting],
  );
  const secondary = systemColors.secondaryLabel;
  const waitingHere = waitingOnCard(reports);

  return (
    <ReviewCard
      readAs={`${item.commentUuid}:${item.upTo}:${postingStopped}`}
      state={state}
      isWorking={isWorking}
      choices={choices}
    >
      <ReviewedClimber
        climber={author}
        waitingReports={waitingReports}
        waitingSince={item.waitingSince}
        postingStopped={postingStopped}
        onOpenProfile={() => onOpenProfile(item)}
      />
      <View>
        <PressableSurface
          onPress={() => onOpenPlace(item)}
          disabled={isOpening}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityHint={t('review.comments.opens')}
          style={styles.place}
        >
          <Text variant="subheadline">{words.place(entityType)}</Text>
          {isOpening ? (
            <ActivityIndicator />
          ) : (
            <Icon name="chevron.right" size={14} color={systemColors.tertiaryLabel} />
          )}
        </PressableSurface>
        <View style={[styles.comment, { backgroundColor: systemColors.tertiaryFill }]} accessible>
          {repliesTo ? (
            <Text variant="footnote" color={secondary} numberOfLines={REPLIED_TO_LINES}>
              {t('review.comments.repliesTo', { words: repliesTo })}
            </Text>
          ) : null}
          {shown === null ? null : <Text>{shown}</Text>}
          <Text variant="caption1" color={secondary}>
            {commentedAt === null ? t('review.comments.gone') : formatRelativeTime(commentedAt)}
          </Text>
        </View>
      </View>
      {waitingHere > 1 ? (
        <View style={styles.reasons} accessible>
          {countReasons(reports).map(({ reason, count }) => (
            <Text key={reason} variant="subheadline">
              {`${words.reported(reason)} · ${count}`}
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
          reason={words.reported(report.reason)}
          outcome={report.outcome && words.outcome(report.outcome)}
          more={
            report.bodyThen === null || report.bodyThen === shown
              ? undefined
              : [t('review.comments.saidThen', { words: report.bodyThen })]
          }
        />
      ))}
    </ReviewCard>
  );
});

const styles = StyleSheet.create({
  place: { minHeight: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  comment: { padding: spacing[3], borderRadius: borderRadius.md, borderCurve: 'continuous', gap: spacing[1] },
  reasons: { gap: spacing[1] },
});
