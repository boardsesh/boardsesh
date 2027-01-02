import type { SessionFeedParticipant } from '@boardsesh/shared-schema';
import { memo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import type { ClimbArtThumbnail } from '../../ClimbArtCard';
import { workoutClimbStatus } from '../workout/workout-summary-format';
import { ClimbResults, ClimbSetLine, useSpokenResults } from './ClimbResults';
import { ClimbRowDetails, useSpokenDetails } from './ClimbRowDetails';
import { ClimbRowBoard, ClimbRowBody, ClimbRowFrame } from './ClimbRowLayout';
import type { SessionClimbEntry } from './session-climb-entries';
import type { ClimbSet } from './session-climb-rows';

/** All that a screen reader says of a row, as one sentence. */
function useSpokenRow(): (
  entry: SessionClimbEntry,
  set: ClimbSet | null,
  isVariant: boolean,
  participantById: ReadonlyMap<string, SessionFeedParticipant> | null,
) => string {
  const { t } = useTranslation('session');
  const { formatGrade } = useGradeFormat();
  const resultsOf = useSpokenResults();
  const detailsOf = useSpokenDetails();
  return ({ lead: { tick, gradeName }, results }, set, isVariant, participantById) =>
    [
      tick.climbName ?? t('detail.unknownClimb'),
      formatGrade(gradeName, tick.boardType),
      ...detailsOf(tick, isVariant),
      ...(set
        ? [
            t('workout.setLabel', { number: set.number }),
            workoutClimbStatus(set.climb, set.repsPerSet, t).spoken,
            ...results.flatMap(({ notes }) => notes),
          ]
        : [resultsOf(results, participantById)]),
    ]
      .filter(Boolean)
      .join(', ');
}

export type SessionClimbRowViewProps = {
  entry: SessionClimbEntry;
  /** The climb as one set of a 4x4. */
  set: ClimbSet | null;
  /** The session has this climb at another angle too, or the other way around. */
  isVariant: boolean;
  /** Null in a session of one. */
  participantById: ReadonlyMap<string, SessionFeedParticipant> | null;
  grade: ReactNode;
  stills?: ReactNode;
  bookmark?: ReactNode;
  /** What opens the climb: all of the row but its stills and its bookmark. */
  renderPress: (accessibilityLabel: string, children: ReactNode) => ReactNode;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
};

/** A climb of the session, as plain props. */
export const SessionClimbRowView = memo(function SessionClimbRowView({
  entry,
  set,
  isVariant,
  participantById,
  grade,
  stills,
  bookmark,
  renderPress,
  Thumbnail,
}: SessionClimbRowViewProps) {
  const { t } = useTranslation('session');
  const spokenRow = useSpokenRow();
  const { tick } = entry.lead;
  return (
    <ClimbRowFrame stills={stills} bookmark={bookmark}>
      {renderPress(
        spokenRow(entry, set, isVariant, participantById),
        <ClimbRowBody
          board={<ClimbRowBoard climb={tick} Thumbnail={Thumbnail} />}
          name={tick.climbName ?? t('detail.unknownClimb')}
          grade={grade}
        >
          <ClimbRowDetails tick={tick} isVariant={isVariant} />
          {set ? (
            <ClimbSetLine set={set} notes={entry.results.flatMap(({ notes }) => notes)} />
          ) : (
            <ClimbResults results={entry.results} participantById={participantById} />
          )}
        </ClimbRowBody>,
      )}
    </ClimbRowFrame>
  );
});
