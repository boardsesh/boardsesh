// Container for the summary row at the top of a session's card: the where,
// what and line-3 parts from the header object, gated by the View options, and
// the tap that opens session detail. The workout chip comes from the list's
// one batched headline query, passed in as a map.

import type { SessionGradeDistributionItem } from '@boardsesh/shared-schema';
import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkoutHeadlineView } from '../../session/workout/types';
import { workoutHeadlineText } from '../../session/workout/workout-summary-format';
import { SessionGradeStrip } from '../SessionGradeStrip';
import { sessionCrewLabel, sessionWhatLine, sessionWhereLine, type LogbookParent } from './logbook-session-labels';
import { LogbookSessionSummaryView } from './LogbookSessionSummaryView';
import type { LogbookSessionActions } from './use-logbook-session-actions';

export type LogbookSessionSummaryProps = {
  parent: LogbookParent;
  /** Board types of the session's loaded ticks; one means the strip formats in its scale. */
  boardTypes: ReadonlySet<string>;
  workoutHeadlines: ReadonlyMap<string, WorkoutHeadlineView>;
  /** View option: wall, board and duration. */
  showDetails: boolean;
  /** View option: workout, crew, likes and comments. */
  showSocial: boolean;
  /** Set only with the grade strip on and every row loaded. */
  gradeDistribution: SessionGradeDistributionItem[] | null;
  actions: LogbookSessionActions;
};

export const LogbookSessionSummary = memo(function LogbookSessionSummary({
  parent,
  boardTypes,
  workoutHeadlines,
  showDetails,
  showSocial,
  gradeDistribution,
  actions,
}: LogbookSessionSummaryProps) {
  const { t } = useTranslation('you');
  const { t: tSession } = useTranslation('session');
  const where = showDetails ? sessionWhereLine(parent, t) : null;
  const what = sessionWhatLine(parent, t);
  const summary = parent.summary;
  const workout = showSocial && parent.sessionId ? (workoutHeadlines.get(parent.sessionId) ?? null) : null;
  const crew = showSocial ? sessionCrewLabel(parent, t) : null;
  const upvotes = showSocial ? (summary?.upvotes ?? 0) : 0;
  const comments = showSocial ? (summary?.commentCount ?? 0) : 0;

  const accessibilityLabel = [
    where,
    what,
    workout ? workoutHeadlineText(workout, tSession).spoken : null,
    crew,
    upvotes > 0 ? t('mobile.logbook.session.a11yUpvotes', { count: upvotes }) : null,
    comments > 0 ? t('mobile.logbook.session.a11yComments', { count: comments }) : null,
  ]
    .filter((part): part is string => !!part)
    .join(', ');

  const { open } = actions;
  const handlePress = useCallback(() => open(parent, 'summary'), [open, parent]);
  const [onlyBoard] = boardTypes.size === 1 ? boardTypes : [null];

  return (
    <LogbookSessionSummaryView
      where={where}
      what={what}
      workout={workout}
      crew={crew}
      upvotes={upvotes}
      comments={comments}
      gradeStrip={
        gradeDistribution && gradeDistribution.length > 0 ? (
          <SessionGradeStrip
            distribution={gradeDistribution}
            totalSends={parent.stats?.sendCount ?? 0}
            boardName={onlyBoard}
          />
        ) : undefined
      }
      accessibilityLabel={accessibilityLabel}
      onPress={parent.openable ? handlePress : undefined}
    />
  );
});
