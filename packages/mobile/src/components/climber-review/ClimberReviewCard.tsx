import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ClimberReviewItem } from '../../lib/user-reports/climber-report-requests';
import { ReportLines } from '../moderation/ReportLines';
import { postingAction, ReviewCard, type ReviewCardChoice } from '../moderation/ReviewCard';
import { ReviewedClimber } from '../moderation/ReviewedClimber';
import type { ReviewState } from '../moderation/use-queue-decisions';
import { useClimberReviewWords } from './use-climber-review-words';

/** Keep them stable: every card draws again when one changes. */
export type ClimberReviewActions = {
  onOpenProfile: (item: ClimberReviewItem) => void;
  onDealtWith: (item: ClimberReviewItem) => void;
  onNothingToDo: (item: ClimberReviewItem) => void;
  onSetPosting: (item: ClimberReviewItem, allowed: boolean) => void;
};

type ClimberReviewCardProps = ClimberReviewActions & {
  item: ClimberReviewItem;
  state: ReviewState;
  isOffline: boolean;
  /** Whether this one can post is being changed. */
  isChangingPosting: boolean;
  /** It is being changed for somebody, and that goes one at a time. */
  isPostingLocked: boolean;
};

/** One climber who waits for an admin: who they are, who says what about them, and what to do. */
export const ClimberReviewCard = memo(function ClimberReviewCard({
  item,
  state,
  isOffline,
  isChangingPosting,
  isPostingLocked,
  onOpenProfile,
  onDealtWith,
  onNothingToDo,
  onSetPosting,
}: ClimberReviewCardProps) {
  const { t } = useTranslation('video');
  const words = useClimberReviewWords();
  const { climber, reports, waitingReports, waitingSince, postingStopped } = item;
  const name = climber.displayName?.trim() || t('compare.climber');
  const isWorking = state === 'working' || isChangingPosting;
  const isLocked = isOffline || isWorking;
  const choices = useMemo<ReviewCardChoice[]>(
    () => [
      {
        action: { label: words.decision('DEALT_WITH'), systemIcon: 'checkmark.circle', disabled: isLocked },
        run: () => onDealtWith(item),
      },
      {
        action: { label: words.decision('NOTHING_TO_DO'), systemIcon: 'minus.circle', disabled: isLocked },
        run: () => onNothingToDo(item),
      },
      {
        action: { ...postingAction(t, name, postingStopped), disabled: isLocked || isPostingLocked },
        run: () => onSetPosting(item, postingStopped),
      },
    ],
    [t, words, item, name, postingStopped, isLocked, isPostingLocked, onDealtWith, onNothingToDo, onSetPosting],
  );

  return (
    <ReviewCard
      readAs={`${climber.id}:${item.upTo}:${postingStopped}`}
      state={state}
      isWorking={isWorking}
      choices={choices}
    >
      <ReviewedClimber
        climber={climber}
        waitingReports={waitingReports}
        waitingSince={waitingSince}
        postingStopped={postingStopped}
        onOpenProfile={() => onOpenProfile(item)}
      />
      {reports.map((report) => (
        <ReportLines
          key={report.id}
          report={report}
          reason={words.reported(report.reason)}
          outcome={report.outcome && words.decision(report.outcome)}
          more={words.sinceThen(report)}
          adminNote={report.adminNote}
        />
      ))}
    </ReviewCard>
  );
});
