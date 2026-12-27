import { useCallback, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useProfile } from '../../lib/graphql/hooks';
import { formatSessionWhen } from '../../lib/format-session-when';
import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import { spacing } from '../../theme/tokens';
import { SessionVideos } from '../attempts/SessionVideos';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { SaveToAppleHealthButton } from '../integrations/SaveToAppleHealthButton';
import { ShareToStravaButton } from '../integrations/ShareToStravaButton';
import { PostSessionStravaPrompt } from '../integrations/PostSessionStravaPrompt';
import { PostSessionOfflineNudge } from '../offline/PostSessionOfflineNudge';
import type { PostSessionPrompt } from '../../lib/offline-nudges/use-post-session-prompt';
import { AvatarGroup } from '../you/AvatarGroup';
import { GradeTile } from './session-stat-tiles';
import { SessionRecapCard } from './SessionRecapCard';
import { SessionSummaryView } from './SessionSummaryView';

type SessionSummaryContentProps = Pick<
  ComponentProps<typeof SessionSummaryView>,
  'summary' | 'workout' | 'pendingTicks' | 'offline' | 'initiallyExpandedStageId'
> & {
  /** The screen's one prompt decision (see usePostSessionPrompt). */
  postSessionPrompt: PostSessionPrompt;
  /** The climber left for their videos, so nothing else should ask for their attention. */
  onOpenVideos?: () => void;
};

/** Production adapter for the recap's persistent and external actions. */
export function SessionSummaryContent({
  summary,
  postSessionPrompt,
  onOpenVideos,
  ...props
}: SessionSummaryContentProps) {
  const { t } = useTranslation('session');
  const { formatGrade } = useGradeFormat();
  const { data: profile } = useProfile();
  const own = summary.participants.find(({ userId }) => userId === profile?.id);
  const hasLogs = !!props.pendingTicks || (!!own && own.sends + own.attempts > 0);
  const hardest = summary.hardestClimb;
  const thumbConfig =
    hardest?.frames && hardest.boardType
      ? renderBoardToPlaylistConfig(hardest.boardType, hardest.layoutId, hardest.renderBoard)
      : null;
  const when = summary.endedAt ?? summary.startedAt ?? null;
  const sessionWhen = when ? formatSessionWhen(when, t) : '';
  const renderRecap = useCallback(
    (onEditorFocus: () => void) => (
      <SessionRecapCard sessionId={summary.sessionId} notes={summary.notes} editable onEditorFocus={onEditorFocus} />
    ),
    [summary.sessionId, summary.notes],
  );
  return (
    <SessionSummaryView
      {...props}
      summary={summary}
      formatGrade={formatGrade}
      sessionWhen={sessionWhen}
      avatars={<AvatarGroup participants={summary.participants} size={36} />}
      gradeTile={hardest ? <GradeTile grade={hardest.grade} boardName={hardest.boardType} /> : undefined}
      thumbnail={
        hardest && thumbConfig ? (
          <ClimbListThumbnail
            frames={hardest.frames ?? ''}
            boardName={thumbConfig.boardName}
            layoutId={thumbConfig.layoutId}
            sizeId={thumbConfig.sizeId}
            setIds={thumbConfig.setIds.join(',')}
            mirrored={hardest.isMirror ?? false}
            size={{ width: 64, height: 82 }}
          />
        ) : undefined
      }
      renderRecap={renderRecap}
      videos={
        <SessionVideos
          sessionId={summary.sessionId}
          title={sessionWhen}
          startedAt={summary.startedAt}
          endedAt={summary.endedAt}
          hasLogs={hasLogs}
          onOpen={onOpenVideos}
        />
      }
      offlineNudge={
        postSessionPrompt === 'strava' ? (
          <PostSessionStravaPrompt
            sessionId={summary.sessionId}
            pendingTicks={props.pendingTicks}
            offline={props.offline}
            style={styles.offlineNudge}
          />
        ) : (
          <PostSessionOfflineNudge
            storeReviewWillPrompt={postSessionPrompt !== 'offline'}
            style={styles.offlineNudge}
          />
        )
      }
      integrationActions={
        <>
          <SaveToAppleHealthButton summary={summary} />
          <ShareToStravaButton
            sessionId={summary.sessionId}
            pendingTicks={props.pendingTicks}
            offline={props.offline}
          />
        </>
      }
    />
  );
}
const styles = StyleSheet.create({
  offlineNudge: { marginBottom: spacing[4] },
});
