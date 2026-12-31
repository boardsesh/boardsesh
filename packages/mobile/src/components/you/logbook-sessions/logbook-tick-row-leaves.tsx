// The climb-row leaves for a tick inside a Logbook session card. The live
// leaves read today's community stats and the VIEWER's own grade, which is
// wrong for a historical entry: a V6 logged last year would read as today's V5,
// and someone else's logbook would show your grade. These leaves draw what the
// ascent itself carries (resolveLogbookTickGrade), handed down by the row
// through context so the components stay hoisted and keep one identity.

import { createContext, memo, useContext, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  ClimbGradeView,
  ClimbSubtitleView,
  type ClimbRowGradeLeafProps,
  type ClimbRowLeaves,
  type ClimbRowSubtitleLeafProps,
} from '../../ClimbListItemContent';
import type { LogbookTickGrade } from '../logbook-tick-grade';

export type LogbookTickRowGrade = Pick<LogbookTickGrade, 'gradeLabel' | 'gradeColor' | 'consensusGradeLabel'> & {
  /** The videos of the log, under its grade. Never over the board, which is the climb itself. */
  picture?: ReactNode;
};

const LogbookTickGradeContext = createContext<LogbookTickRowGrade | null>(null);

/** One row's grade. `value` must be memoised by the row. */
export function LogbookTickGradeProvider({ value, children }: { value: LogbookTickRowGrade; children: ReactNode }) {
  return <LogbookTickGradeContext.Provider value={value}>{children}</LogbookTickGradeContext.Provider>;
}

export function useLogbookTickGrade(): LogbookTickRowGrade {
  const grade = useContext(LogbookTickGradeContext);
  if (!grade) {
    throw new Error('Logbook tick row leaves need a LogbookTickGradeProvider');
  }
  return grade;
}

/** The grade the ascent was logged with, else the crowd's at the time it was read. Never the viewer's own. */
const LogbookTickGradeLeaf = memo(function LogbookTickGradeLeaf({
  setAtAngle,
  reserveSetAngleLine,
}: ClimbRowGradeLeafProps) {
  const { gradeLabel, gradeColor, picture } = useLogbookTickGrade();
  const grade = (
    <ClimbGradeView
      label={gradeLabel ?? ''}
      color={gradeColor}
      markedAsMine={false}
      isProject={gradeLabel === null}
      setAtAngle={setAtAngle}
      reserveSetAngleLine={reserveSetAngleLine && setAtAngle !== null}
    />
  );
  return picture ? <GradeOverPicture grade={grade} picture={picture} /> : grade;
});

/** The session cards' trailing column for a log with videos. */
export function GradeOverPicture({ grade, picture }: { grade: ReactNode; picture: ReactNode }) {
  return (
    <View style={styles.gradeOverPicture}>
      {grade}
      {picture}
    </View>
  );
}

const styles = StyleSheet.create({
  gradeOverPicture: { alignItems: 'flex-end', gap: 6 },
});

/**
 * The detail line from the row's own numbers, with the crowd's grade as the
 * token only where it disagrees with the logged one (the flat Logbook row's
 * secondary grade). No stats store, no logbook subscription.
 */
const LogbookTickSubtitleLeaf = memo(function LogbookTickSubtitleLeaf(props: ClimbRowSubtitleLeafProps) {
  const { consensusGradeLabel } = useLogbookTickGrade();
  return (
    <ClimbSubtitleView
      place={props.place}
      isDraft={props.isDraft}
      ascensionistCount={props.ascensionistCount}
      qualityAverage={props.qualityAverage}
      setterUsername={props.setterUsername}
      showSends={props.showSends}
      showRating={props.showRating}
      showSetter={props.showSetter}
      communityGrade={props.showCommunityGrade ? consensusGradeLabel : null}
      setAtAngle={props.setAtAngle}
    />
  );
});

const NoLeaf = () => null;

/**
 * The session tick row hides the ascent status, Climb later bookmark and playlist tags
 * (its leading disc already says how it went), so those leaves draw nothing.
 * The thumbnail stays the live one: it reads no stats.
 */
export const LOGBOOK_TICK_ROW_LEAVES: ClimbRowLeaves = {
  Grade: LogbookTickGradeLeaf,
  Subtitle: LogbookTickSubtitleLeaf,
  AscentStatus: NoLeaf,
  SavedForLater: NoLeaf,
  PlaylistChips: NoLeaf,
};
