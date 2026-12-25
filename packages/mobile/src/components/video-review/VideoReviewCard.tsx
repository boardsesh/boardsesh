import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { shownRow } from '../../lib/climb-videos/shown-video';
import { formatRelativeTime } from '../../lib/format-relative-time';
import type { ReviewItem } from '../../lib/video-review/review-queue';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import type { AppMenuAction } from '../AppMenu';
import { HostedVideoCard } from '../climb-videos/HostedVideoCard';
import { ReportLines } from '../moderation/ReportLines';
import { postingAction, ReviewCard, type ReviewCardChoice } from '../moderation/ReviewCard';
import type { ReviewState } from '../moderation/use-queue-decisions';
import { Text } from '../Text';
import { climbLine } from '../video-compare/climb-line';
import { useReviewWords } from './use-review-words';

export type ReviewActions = {
  onWatch: (item: ReviewItem) => void;
  onTakeDown: (item: ReviewItem) => void;
  onLeaveUp: (item: ReviewItem) => void;
  onSetPosting: (item: ReviewItem, allowed: boolean) => void;
};

type VideoReviewCardProps = ReviewActions & { item: ReviewItem; state: ReviewState; isOffline: boolean };

/** One video that waits for an admin: what it is, who says what about it, and what to do. */
export const VideoReviewCard = memo(function VideoReviewCard({
  item,
  state,
  isOffline,
  onWatch,
  onTakeDown,
  onLeaveUp,
  onSetPosting,
}: VideoReviewCardProps) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const { systemColors } = useTheme();
  const words = useReviewWords();
  const { video, reports, waitingReports, waitingSince, appealNote, postingStopped } = item;
  // Where it is stands beside the picture. On the card it would be said as if it were the admin's own.
  const shown = useMemo(
    () => shownRow({ ...video, isMine: false, removedReason: null, removedUntil: null, appeal: null }),
    [video],
  );
  const name = video.climber.displayName?.trim() || t('compare.climber');
  const { takeDown, leaveUp } = words.decisions(item);
  const isWorking = state === 'working';
  const isLocked = isOffline || isWorking;
  const choices = useMemo(() => {
    const row = (action: AppMenuAction, run: () => void): ReviewCardChoice => ({
      action: { ...action, disabled: isLocked },
      run,
    });
    return [
      ...(takeDown
        ? [row({ label: takeDown, systemIcon: 'eye.slash', destructive: true }, () => onTakeDown(item))]
        : []),
      row({ label: leaveUp, systemIcon: 'checkmark.circle' }, () => onLeaveUp(item)),
      row(postingAction(t, name, postingStopped), () => onSetPosting(item, postingStopped)),
    ];
  }, [t, item, name, takeDown, leaveUp, postingStopped, isLocked, onTakeDown, onLeaveUp, onSetPosting]);
  const secondary = systemColors.secondaryLabel;

  return (
    <ReviewCard
      readAs={`${video.id}:${item.revision}:${postingStopped}`}
      state={state}
      isWorking={isWorking}
      choices={choices}
    >
      <View style={styles.top}>
        <HostedVideoCard video={shown} on={{ page: 'climb', angle: video.angle }} onOpen={() => onWatch(item)} />
        <View style={styles.about}>
          <Text variant="headline">{video.climbName ?? t('card.climb')}</Text>
          <Text variant="footnote" color={secondary}>
            {climbLine(video, formatGrade, t)}
          </Text>
          <Text variant="footnote">{words.status(video.removedReason)}</Text>
          {waitingReports > 0 ? (
            <Text variant="footnote" color={secondary}>
              {t('review.count', { count: waitingReports })}
            </Text>
          ) : null}
          <Text variant="footnote" color={secondary}>
            {t('review.since', { when: formatRelativeTime(waitingSince) })}
          </Text>
          {postingStopped ? <Text variant="footnote">{t('review.stopped', { name })}</Text> : null}
        </View>
      </View>
      {video.appeal === 'WAITING' ? (
        <View style={styles.appeal} accessible>
          <Text variant="subheadline">{t('review.appeal', { name })}</Text>
          {appealNote ? <Text>{appealNote}</Text> : null}
        </View>
      ) : null}
      {reports.map((report) => (
        <ReportLines
          key={report.id}
          report={report}
          reason={words.reported(report.reason)}
          outcome={report.outcome && words.outcome(report.outcome)}
        />
      ))}
    </ReviewCard>
  );
});

const styles = StyleSheet.create({
  top: { flexDirection: 'row', gap: spacing[3] },
  about: { flex: 1, gap: spacing[1] },
  appeal: { gap: spacing[1] },
});
