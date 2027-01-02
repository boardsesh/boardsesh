import { formatTickAbsoluteTime } from '@boardsesh/profile-stats';
import type { SessionDetail, SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { workoutHeadlineOfStages } from '@boardsesh/workout-summary';
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useBoardseshGradesActive } from '../../../hooks/use-display-grade';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { formatSessionWhen } from '../../../lib/format-session-when';
import { getSoleBoardType } from '../../../lib/grade-label';
import { spacing } from '../../../theme/tokens';
import type { ClimbArtThumbnail } from '../../ClimbArtCard';
import { ShelfHeader, SHELF_HEADER_CONTENT_GAP } from '../../ShelfHeader';
import type { SessionWorkoutView } from '../workout/types';
import { workoutHeadlineText } from '../workout/workout-summary-format';
import { sessionBoardsLabel } from './session-boards';
import { sessionDuration } from './session-duration';
import { hardestSendOf, sessionStandings } from './session-standing';
import { SessionCrewShelf } from './SessionCrewShelf';
import { SessionGradeLine } from './SessionGradeLine';
import { SessionHardestSend } from './SessionHardestSend';
import { SessionHead } from './SessionHead';
import { SessionNote } from './SessionNote';
import { SessionPeople } from './SessionPeople';

export type SessionPageHeaderProps = {
  session: SessionDetail;
  /** Its name, or its date without one. */
  title: string;
  participantById: ReadonlyMap<string, SessionFeedParticipant>;
  /** The viewer's own, with nobody else in it. */
  isOnlyMine: boolean;
  workout: SessionWorkoutView | null;
  headerHeight: number;
  onTitleEnd: (bottom: number) => void;
  onOpenClimb: (tick: SessionDetailTick) => void;
  /** What the viewer can do, beside the faces. */
  actions: ReactNode;
  /** The videos. Null without any: the hardest send leads then. */
  beta: ReactNode | null;
  /** The viewer's own videos that wait for something. */
  waitingVideos?: ReactNode;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
};

/** Everything of a session's page above its climbs, in the order that the page always has. */
export function SessionPageHeader({
  session,
  title,
  participantById,
  isOnlyMine,
  workout,
  headerHeight,
  onTitleEnd,
  onOpenClimb,
  actions,
  beta,
  waitingVideos = null,
  Thumbnail,
}: SessionPageHeaderProps) {
  const { t } = useTranslation('session');
  const { formatGrade } = useGradeFormat();
  const boardseshActive = useBoardseshGradesActive();
  const { participants, ticks, boardTypes } = session;
  const boardType = getSoleBoardType(boardTypes);
  const standings = useMemo(
    () => sessionStandings(participants, ticks, boardseshActive),
    [participants, ticks, boardseshActive],
  );
  const hardestGrade = formatGrade(session.hardestGrade, boardType);
  const hasBeta = beta !== null;
  const lead = useMemo(() => {
    const send = hasBeta ? null : hardestSendOf(ticks, boardseshActive);
    // The numbers count logs that this viewer doesn't get to see. A harder one among them leads nothing here, and
    // neither does the next best under its name.
    const isHardest =
      ticks.length === session.tickCount || (send && formatGrade(send.gradeName, boardType) === hardestGrade);
    return isHardest ? send : null;
  }, [hasBeta, ticks, session.tickCount, boardseshActive, formatGrade, boardType, hardestGrade]);
  const place = useMemo(() => {
    const board = sessionBoardsLabel(session);
    return session.gymName ? t('mobile.sessionPage.boardAtGym', { board, gym: session.gymName }) : board;
  }, [session, t]);
  // A title that is the date already is not followed by the same date.
  const when = session.sessionName
    ? formatTickAbsoluteTime(session.lastTickAt, 'MMM D, YYYY · h:mm A')
    : formatSessionWhen(session.lastTickAt, t);
  const hardest = lead ? null : hardestGrade;
  const author = session.ownerUserId ? participantById.get(session.ownerUserId) : undefined;
  return (
    <View>
      <SessionHead
        headerHeight={headerHeight}
        title={title}
        place={place}
        when={[when, sessionDuration(session.durationMinutes)].filter(Boolean).join(' · ')}
        workout={workout && workoutHeadlineText(workoutHeadlineOfStages(workout.stages), t)}
        sends={session.totalSends}
        flashes={session.totalFlashes}
        tries={session.totalAttempts}
        hardest={hardest}
        onTitleEnd={onTitleEnd}
      >
        <SessionPeople participants={participants} hasNames={!isOnlyMine} />
        {actions}
      </SessionHead>
      {beta}
      {lead ? (
        <SessionHardestSend
          send={lead}
          climberName={(participants.length > 1 && participantById.get(lead.tick.userId)?.displayName?.trim()) || null}
          onOpenClimb={onOpenClimb}
          Thumbnail={Thumbnail}
        />
      ) : null}
      {waitingVideos}
      <SessionNote
        notes={session.notes?.trim() || null}
        goal={session.goal?.trim() || null}
        author={author?.displayName ? author : null}
      />
      <SessionGradeLine grades={session.gradeDistribution} boardType={boardType} />
      <SessionCrewShelf standings={standings} onOpenClimb={onOpenClimb} Thumbnail={Thumbnail} />
      {/* The blocks of a workout head its climbs themselves. */}
      {ticks.length > 0 && !workout ? (
        <View style={styles.climbs}>
          <ShelfHeader title={t('mobile.sessionPage.climbs')} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  climbs: { paddingTop: spacing[1], paddingBottom: SHELF_HEADER_CONTENT_GAP },
});
