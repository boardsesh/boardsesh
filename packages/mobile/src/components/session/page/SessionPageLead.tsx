import type { SessionDetail, SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { useBulkVoteSummaries } from '../../../lib/graphql/hooks';
import { spacing } from '../../../theme/tokens';
import { SessionVideosRow, useSessionVideos } from '../../attempts/SessionVideos';
import { SHELF_SECTION_GAP } from '../../ShelfHeader';
import type { SessionBetaItem } from '../../../lib/climb-videos/session-page-videos';
import { SessionBeta } from '../beta/SessionBeta';
import type { SessionVideoActions } from '../beta/use-session-beta';
import type { SessionHeadRoom } from '../SessionDetailView';
import type { SessionWorkoutView } from '../workout/types';
import { SessionOwnPills, SessionSocial } from './SessionActions';
import { SessionPageHeader } from './SessionPageHeader';

type SessionPageLeadProps = SessionHeadRoom & {
  session: SessionDetail;
  title: string;
  participantById: ReadonlyMap<string, SessionFeedParticipant>;
  viewerId: string | null;
  /** A day's logs without a session: nothing on the server to like, comment on or keep videos with. */
  isDaily: boolean;
  workout: SessionWorkoutView | null;
  /** From `useSessionBeta`. */
  beta: readonly SessionBetaItem[];
  videoActions: SessionVideoActions;
  onOpenClimb: (tick: SessionDetailTick) => void;
  onOpenComments: (sessionId: string) => void;
  /** Null for who can't edit it. */
  onEdit: (() => void) | null;
};

/** The page above its climbs, with what it reads from the server and the phone. */
export const SessionPageLead = memo(function SessionPageLead({
  session,
  title,
  participantById,
  viewerId,
  isDaily,
  workout,
  beta,
  videoActions,
  onOpenClimb,
  onOpenComments,
  onEdit,
  ...room
}: SessionPageLeadProps) {
  const { sessionId, participants, ticks } = session;
  const { data: voteSummaries } = useBulkVoteSummaries('session', isDaily ? [] : [sessionId], !isDaily);
  const votes = voteSummaries.at(0);
  const hasOwnLogs = viewerId !== null && ticks.some(({ userId }) => userId === viewerId);
  const ownVideos = useSessionVideos(
    { sessionId, startedAt: session.firstTickAt, endedAt: session.lastTickAt },
    hasOwnLogs && !isDaily,
  );
  return (
    <SessionPageHeader
      {...room}
      session={session}
      title={title}
      participantById={participantById}
      isOnlyMine={participants.length === 1 && participants[0].userId === viewerId}
      workout={workout}
      onOpenClimb={onOpenClimb}
      actions={
        <>
          {isDaily ? null : (
            <SessionSocial
              sessionId={sessionId}
              upvotes={votes?.upvotes ?? session.upvotes}
              userVote={votes?.userVote ?? null}
              commentCount={session.commentCount}
              onOpenComments={() => onOpenComments(sessionId)}
            />
          )}
          <SessionOwnPills onImport={ownVideos?.isFirstImport ? ownVideos.open('add') : null} onEdit={onEdit} />
        </>
      }
      beta={
        beta.length > 0 ? (
          <SessionBeta
            {...videoActions}
            items={beta}
            participantById={participantById}
            isMultiUser={participants.length > 1}
            onOpenClimb={onOpenClimb}
          />
        ) : null
      }
      waitingVideos={
        ownVideos && !ownVideos.isFirstImport ? (
          <SessionVideosRow state={ownVideos} title={title} hasLogs style={styles.videos} />
        ) : null
      }
    />
  );
});

const styles = StyleSheet.create({ videos: { marginHorizontal: spacing[4], marginBottom: SHELF_SECTION_GAP } });
