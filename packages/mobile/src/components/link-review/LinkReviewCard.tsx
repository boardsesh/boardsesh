import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import { absolutizeThumbnail } from '../../lib/beta-video-url';
import { formatRelativeTime } from '../../lib/format-relative-time';
import type { BetaLinkDecision, BetaLinkReviewItem } from '../../lib/link-reports/beta-link-report-requests';
import { linkReviewKey, siteOf } from '../../lib/link-reports/report-link';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { VideoCardCorner, VideoCardFace, type VideoCardPicture } from '../climb-videos/VideoCardFace';
import { useLinkReasonWords } from '../link-reports/use-link-reason-words';
import { ReportLines } from '../moderation/ReportLines';
import { ReviewCard, type ReviewCardChoice } from '../moderation/ReviewCard';
import type { ReviewState } from '../moderation/use-queue-decisions';
import { detectPlatform } from '../play-drawer/BetaVideoCardView';
import { Text } from '../Text';

/** Keep them stable: every card draws again when one changes. */
export type LinkReviewActions = {
  /** On Instagram or TikTok. */
  onOpen: (item: BetaLinkReviewItem) => void;
  onTakeOff: (item: BetaLinkReviewItem) => void;
  onLeaveOn: (item: BetaLinkReviewItem) => void;
};

type LinkReviewCardProps = LinkReviewActions & { item: BetaLinkReviewItem; state: ReviewState; isOffline: boolean };

/** One link that waits for an admin: what it is, where it came from, who says what about it, and what to do. */
export const LinkReviewCard = memo(function LinkReviewCard({
  item,
  state,
  isOffline,
  onOpen,
  onTakeOff,
  onLeaveOn,
}: LinkReviewCardProps) {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const { systemColors } = useTheme();
  const words = useLinkReasonWords();
  const { boardType, climbName, link, thumbnail, postedBy, addedBy, isOnClimb, reports } = item;
  const picture = useMemo<VideoCardPicture | null>(() => {
    const uri = absolutizeThumbnail(thumbnail);
    // What was reported never ends up in a session replay.
    return uri ? { pictureKey: uri, source: { uri }, recyclingKey: uri, isMasked: true } : null;
  }, [thumbnail]);
  const platform = detectPlatform(link);
  const isWorking = state === 'working';
  const isLocked = isOffline || isWorking;
  const choices = useMemo<ReviewCardChoice[]>(
    () => [
      {
        action: {
          label: t('review.links.takeOff'),
          systemIcon: 'eye.slash',
          destructive: true,
          disabled: isLocked,
        },
        run: () => onTakeOff(item),
      },
      {
        // Nothing can stay on that isn't there. Its reports can still be answered.
        action: {
          label: isOnClimb ? t('review.links.leaveOn') : t('review.close'),
          systemIcon: 'checkmark.circle',
          disabled: isLocked,
        },
        run: () => onLeaveOn(item),
      },
    ],
    [t, item, isOnClimb, isLocked, onTakeOff, onLeaveOn],
  );
  const outcomes: Record<BetaLinkDecision, string> = {
    TAKE_OFF: t('review.links.tookOff'),
    LEAVE_ON: t('review.links.leftOn'),
  };
  const whoAdded = () => {
    if (addedBy) {
      return t('review.links.addedBy', { name: addedBy.displayName?.trim() || t('compare.climber') });
    }
    return isOnClimb ? t('review.links.fromBoard') : null;
  };
  const added = whoAdded();
  const climb = climbName ?? session('mobile.queue.unknownClimb');
  const poster = postedBy ? `@${postedBy}` : null;
  const secondary = systemColors.secondaryLabel;

  return (
    <ReviewCard readAs={`${linkReviewKey(item)}:${item.upTo}`} state={state} isWorking={isWorking} choices={choices}>
      <View style={styles.top}>
        <VideoCardFace
          size="default"
          picture={picture}
          onPress={() => onOpen(item)}
          accessibilityRole="link"
          // Read out before the words beside it, so it says which card this is.
          accessibilityLabel={[climb, poster].filter(Boolean).join(', ')}
          accessibilityHint={t('review.links.open', { site: siteOf(link) })}
        >
          {platform ? <VideoCardCorner at="leading" size="default" icon={platform.icon} /> : null}
        </VideoCardFace>
        <View style={styles.about}>
          <Text variant="headline">{climb}</Text>
          <Text variant="footnote" color={secondary}>
            {formatBoardDisplayName(boardType)}
          </Text>
          {poster ? <Text variant="footnote">{poster}</Text> : null}
          {added ? <Text variant="footnote">{added}</Text> : null}
          {isOnClimb ? null : <Text variant="footnote">{t('review.links.notHere')}</Text>}
          <Text variant="footnote" color={secondary}>
            {t('review.count', { count: item.waitingReports })}
          </Text>
          <Text variant="footnote" color={secondary}>
            {t('review.since', { when: formatRelativeTime(item.waitingSince) })}
          </Text>
        </View>
      </View>
      {reports.map((report) => (
        <ReportLines
          key={report.id}
          report={report}
          reason={words.reported(report.reason)}
          outcome={report.outcome && outcomes[report.outcome]}
        />
      ))}
    </ReviewCard>
  );
});

const styles = StyleSheet.create({
  top: { flexDirection: 'row', gap: spacing[3] },
  about: { flex: 1, gap: spacing[1] },
});
