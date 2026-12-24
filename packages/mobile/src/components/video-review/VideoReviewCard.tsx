import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { shownRow } from '../../lib/climb-videos/shown-video';
import { formatRelativeTime } from '../../lib/format-relative-time';
import type { ClimbVideoReport } from '../../lib/video-post/climb-video-report-requests';
import type { ReviewItem } from '../../lib/video-review/review-queue';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { AppMenu, type AppMenuAction } from '../AppMenu';
import { HostedVideoCard } from '../climb-videos/HostedVideoCard';
import { Text } from '../Text';
import { climbLine } from '../video-compare/climb-line';
import { useReviewWords } from './use-review-words';

/** `changed`: something came in while they decided, so the card has news. */
export type ReviewState = 'idle' | 'working' | 'changed' | 'failed';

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
  const isLocked = isOffline || state === 'working';
  const choices = useMemo(() => {
    const row = (action: AppMenuAction, run: () => void) => ({ action: { ...action, disabled: isLocked }, run });
    return [
      ...(takeDown
        ? [row({ label: takeDown, systemIcon: 'eye.slash', destructive: true }, () => onTakeDown(item))]
        : []),
      row({ label: leaveUp, systemIcon: 'checkmark.circle' }, () => onLeaveUp(item)),
      row(
        postingStopped
          ? {
              label: t('review.allow', { name }),
              systemIcon: 'person.crop.circle.badge.checkmark',
              dividerBefore: true,
            }
          : { label: t('review.stop', { name }), systemIcon: 'nosign', destructive: true, dividerBefore: true },
        () => onSetPosting(item, postingStopped),
      ),
    ];
  }, [t, item, name, takeDown, leaveUp, postingStopped, isLocked, onTakeDown, onLeaveUp, onSetPosting]);
  const actions = useMemo(() => choices.map(({ action }) => action), [choices]);
  const secondary = systemColors.secondaryLabel;

  return (
    <View style={[styles.card, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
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
        <View style={styles.report} accessible>
          <Text variant="subheadline">{t('review.appeal', { name })}</Text>
          {appealNote ? <Text>{appealNote}</Text> : null}
        </View>
      ) : null}
      {reports.map((report) => (
        <ReportLines key={report.id} report={report} />
      ))}
      {state === 'changed' || state === 'failed' ? (
        <Text accessibilityRole="alert" color={state === 'failed' ? systemColors.error : undefined}>
          {state === 'failed' ? t('review.failed') : t('review.changed')}
        </Text>
      ) : null}
      <View style={styles.foot}>
        {state === 'working' ? <ActivityIndicator /> : null}
        <AppMenu label={t('review.decide')} actions={actions} onSelectIndex={(index) => choices[index]?.run()} />
      </View>
    </View>
  );
});

/** Who reported is for admins only, and the climber of the video never hears it. */
function ReportLines({ report: { reason, note, reporter, createdAt, outcome } }: { report: ClimbVideoReport }) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const words = useReviewWords();
  const who = reporter ? reporter.displayName?.trim() || t('compare.climber') : t('review.deletedAccount');
  const about = [who, formatRelativeTime(createdAt), outcome && words.outcome(outcome)];
  return (
    <View style={styles.report} accessible>
      <Text variant="subheadline">{words.reported(reason)}</Text>
      {note ? <Text>{note}</Text> : null}
      <Text variant="caption1" color={systemColors.secondaryLabel}>
        {about.filter(Boolean).join(' · ')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: spacing[4],
    padding: spacing[4],
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
    gap: spacing[3],
  },
  top: { flexDirection: 'row', gap: spacing[3] },
  about: { flex: 1, gap: spacing[1] },
  report: { gap: spacing[1] },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: spacing[2] },
});
