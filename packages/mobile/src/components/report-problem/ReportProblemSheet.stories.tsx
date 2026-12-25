import type { BoardReportReason } from '@boardsesh/shared-schema';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import type { RadioOption } from '../RadioGroup';
import { ReportProblemSheet } from './ReportProblemSheet';

// Report a problem on a board, before and after a reason is chosen. Nothing in it is sent.

const noop = () => {};

function ReportBoardStory({ initial, onReady }: { initial: BoardReportReason | null; onReady: () => void }) {
  const { t } = useTranslation('boards');
  const [reason, setReason] = useState(initial);
  const reasons = useMemo<RadioOption<BoardReportReason>[]>(
    () => [
      {
        value: 'wrong_setup',
        label: t('report.boardReasons.wrongSetup'),
        description: t('report.boardReasons.wrongSetupHint'),
      },
      {
        value: 'duplicate',
        label: t('report.boardReasons.duplicate'),
        description: t('report.boardReasons.duplicateHint'),
      },
      { value: 'gone', label: t('report.boardReasons.gone'), description: t('report.boardReasons.goneHint') },
      {
        value: 'wrong_place',
        label: t('report.boardReasons.wrongPlace'),
        description: t('report.boardReasons.wrongPlaceHint'),
      },
      { value: 'other', label: t('report.boardReasons.other') },
    ],
    [t],
  );
  return (
    <ReportProblemSheet
      title={t('report.title')}
      subject="Crux Kilter at Crux"
      question={t('report.question')}
      reasons={reasons}
      reason={reason}
      onReasonChange={setReason}
      sendLabel={t('report.send')}
      canSend={reason !== null}
      pending={false}
      onSend={noop}
      dirty={false}
      onClose={noop}
      onPresented={onReady}
    />
  );
}

const report = (name: string, initial: BoardReportReason | null): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: ({ onReady }) => <ReportBoardStory initial={initial} onReady={onReady} />,
});

export default {
  title: 'Boards / Report a problem',
  stories: {
    unanswered: report('Nothing chosen yet', null),
    answered: report('A reason chosen', 'gone'),
  },
} satisfies StoryModule;
