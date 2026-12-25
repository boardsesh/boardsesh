import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeReportNote, REPORT_NOTE_MAX_LENGTH } from '@boardsesh/directory-moderation';
import type { ClimberReviewItem } from '../../lib/user-reports/climber-report-requests';
import { ReportProblemSheet } from '../report-problem/ReportProblemSheet';
import { Text } from '../Text';
import { TickNoteField } from '../tick';
import { useClimberReviewWords } from './use-climber-review-words';

type DealtWithSheetProps = {
  climber: ClimberReviewItem['climber'];
  /** What they wrote before, when it did not go through. */
  draft?: string;
  isOffline: boolean;
  isWorking: boolean;
  hasFailed: boolean;
  onSave: (note: string) => void;
  onClose: () => void;
  onPresented?: () => void;
};

/** What an admin did about a climber. It is the only record of that, so it can't be left out. */
export function DealtWithSheet({
  climber,
  draft = '',
  isOffline,
  isWorking,
  hasFailed,
  onSave,
  onClose,
  onPresented,
}: DealtWithSheetProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const words = useClimberReviewWords();
  const [text, setText] = useState(draft);
  const change = useCallback((next: string) => setText(next.slice(0, REPORT_NOTE_MAX_LENGTH)), []);
  const note = normalizeReportNote(text);
  const title = words.decision('DEALT_WITH');
  const question = t('review.climbers.what');
  return (
    <ReportProblemSheet
      title={title}
      subject={climber.displayName?.trim() || t('compare.climber')}
      detail={
        <TickNoteField
          submitBehavior="newline"
          value={text}
          onChangeText={change}
          editable={!isWorking}
          placeholder={question}
          accessibilityLabel={question}
        />
      }
      footer={
        <Text variant="footnote" tone="secondary">
          {t('review.climbers.whoReads')}
        </Text>
      }
      sendLabel={title}
      canSend={!isOffline && note !== null}
      pending={isWorking}
      onSend={() => {
        if (note !== null) {
          onSave(note);
        }
      }}
      offlineMessage={isOffline ? common('mobile.connectivity.needsConnection') : null}
      errorMessage={hasFailed ? t('review.failed') : null}
      dirty={note !== null}
      onClose={onClose}
      onPresented={onPresented}
      testID="dealt-with"
    />
  );
}
