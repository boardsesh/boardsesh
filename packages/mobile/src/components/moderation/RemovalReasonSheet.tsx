import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ReportProblemSheet } from '../report-problem/ReportProblemSheet';
import { Text } from '../Text';

/** What a queue's page hands on to the sheet as it is. */
export type RemovalSheetControls = {
  isOffline: boolean;
  isWorking: boolean;
  hasFailed: boolean;
  onClose: () => void;
  onPresented?: () => void;
};

type RemovalReasonSheetProps<Reason extends string> = RemovalSheetControls & {
  /** What the admin is about to do. Also the spoken label of the ✓. */
  title: string;
  subject?: string | null;
  question: string;
  reasons: readonly Reason[];
  labelOf: (reason: Reason) => string;
  /** Picked already. It can be wrong about the video. */
  suggested: Reason;
  /** The line under the reasons. */
  noteFor: (reason: Reason) => string;
  onRemove: (reason: Reason) => void;
  testID: string;
};

/** Why an admin takes a video or a link off, in the words that whoever put it there gets to read. */
export function RemovalReasonSheet<Reason extends string>({
  title,
  subject,
  question,
  reasons,
  labelOf,
  suggested,
  noteFor,
  isOffline,
  isWorking,
  hasFailed,
  onRemove,
  onClose,
  onPresented,
  testID,
}: RemovalReasonSheetProps<Reason>) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const [first] = useState(suggested);
  const [reason, setReason] = useState(first);
  return (
    <ReportProblemSheet
      title={title}
      subject={subject}
      question={question}
      reasons={reasons.map((value) => ({ value, label: labelOf(value), disabled: isWorking }))}
      reason={reason}
      onReasonChange={setReason}
      footer={
        <Text variant="footnote" tone="secondary">
          {noteFor(reason)}
        </Text>
      }
      sendLabel={title}
      canSend={!isOffline}
      pending={isWorking}
      onSend={() => onRemove(reason)}
      offlineMessage={isOffline ? common('mobile.connectivity.needsConnection') : null}
      errorMessage={hasFailed ? t('review.failed') : null}
      dirty={reason !== first}
      onClose={onClose}
      onPresented={onPresented}
      testID={testID}
    />
  );
}
