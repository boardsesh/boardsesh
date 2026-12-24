import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  OTHER_REASON_NOTE_MIN_LENGTH,
  REPORT_NOTE_MAX_LENGTH,
  normalizeReportNote,
} from '@boardsesh/directory-moderation';
import { noteProblem, REPORT_REASONS } from '../../lib/climb-videos/report-video';
import type { ClimbVideoReportReason } from '../../lib/video-post/climb-video-requests';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { InsetGroupedList } from '../InsetGroupedList';
import type { RadioOption } from '../RadioGroup';
import { ReportProblemSheet } from '../report-problem/ReportProblemSheet';
import { SwitchRow } from '../SwitchRow';
import { Text } from '../Text';
import { TickNoteField } from '../tick';
import { useBlockWords } from '../user-blocks/use-block-words';
import type { ReportState, VideoReport } from './use-report-video';

type ReportVideoSheetProps = {
  climbName: string;
  /** Null when they never gave one. */
  climberName: string | null;
  state: ReportState;
  isOffline: boolean;
  onSend: (report: VideoReport) => void;
  onBlockAgain: () => void;
  onClose: () => void;
  onPresented?: () => void;
};

/** "What's wrong?" about one video, with the block for its climber beside it. */
export default function ReportVideoSheet({
  climbName,
  climberName,
  state,
  isOffline,
  onSend,
  onBlockAgain,
  onClose,
  onPresented,
}: ReportVideoSheetProps) {
  const { t } = useTranslation('video');
  const { t: boards } = useTranslation('boards');
  const blockWords = useBlockWords(climberName);
  const [reason, setReason] = useState<ClimbVideoReportReason | null>(null);
  const [note, setNote] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const isSending = state.kind === 'sending';

  const pickReason = useCallback((next: ClimbVideoReportReason) => setReason(next), []);
  const changeNote = useCallback((next: string) => setNote(next.slice(0, REPORT_NOTE_MAX_LENGTH)), []);
  const canSend = reason !== null && noteProblem(reason, note) === null && !isOffline;
  const send = () => {
    if (canSend) {
      onSend({ reason, note: normalizeReportNote(note), alsoBlock });
    }
  };

  const labels: Record<ClimbVideoReportReason, string> = {
    DID_NOT_AGREE: t('report.reason.didNotAgree'),
    ABUSE: t('report.reason.abuse'),
    CHILD_OR_PRIVATE: t('report.reason.childOrPrivate'),
    NOT_THEIRS: t('report.reason.notTheirs'),
    NOT_THE_CLIMB: t('report.reason.notTheClimb'),
    OTHER: t('report.reason.other'),
  };
  const reasons = REPORT_REASONS.map((value): RadioOption<ClimbVideoReportReason> => ({
    value,
    label: labels[value],
    disabled: isSending,
  }));

  const isNoteNeeded = reason === 'OTHER';
  const missing = isNoteNeeded ? Math.max(0, OTHER_REASON_NOTE_MIN_LENGTH - note.trim().length) : 0;
  const detail =
    reason === null ? null : (
      <View style={styles.detail}>
        <TickNoteField
          submitBehavior="newline"
          value={note}
          onChangeText={changeNote}
          editable={!isSending}
          placeholder={isNoteNeeded ? t('report.noteNeeded') : boards('report.noteLabel')}
          accessibilityLabel={isNoteNeeded ? boards('report.noteRequiredLabel') : boards('report.noteLabel')}
        />
        {missing > 0 ? (
          <Text variant="footnote" tone="secondary">
            {boards('report.noteRemaining', { count: missing })}
          </Text>
        ) : null}
      </View>
    );
  const footer = (
    <View style={styles.detail}>
      <InsetGroupedList>
        <SwitchRow
          label={climberName ? t('report.alsoBlock', { name: climberName }) : t('report.alsoBlockUnknown')}
          value={alsoBlock}
          onValueChange={setAlsoBlock}
          disabled={isSending}
        />
      </InsetGroupedList>
      <Text variant="footnote" tone="secondary">
        {climberName ? t('report.whoSees', { name: climberName }) : t('report.whoSeesUnknown')}
      </Text>
    </View>
  );

  const done = () => {
    if (state.kind !== 'sent') {
      return { message: null, action: null };
    }
    const thanks = state.wasGone ? t('report.wasGone') : t('report.sent');
    if (state.block === 'not-asked') {
      return { message: thanks, action: null };
    }
    if (state.block === 'blocked') {
      return { message: `${thanks} ${blockWords.done}`, action: null };
    }
    const canBlockAgain = state.block === 'busy' || state.block === 'failed';
    const trouble = canBlockAgain ? t('report.blockFailed') : blockWords.trouble(state.block);
    return {
      message: `${thanks} ${trouble}`,
      action: canBlockAgain ? (
        <Button title={blockWords.block} variant="tonal" disabled={isOffline} onPress={onBlockAgain} />
      ) : null,
    };
  };
  const problem = () => {
    if (state.kind !== 'writing' || state.trouble === null) {
      return null;
    }
    return state.trouble === 'busy' ? t('report.busy') : t('report.failed');
  };
  const { message, action } = done();
  return (
    <ReportProblemSheet
      title={t('report.title')}
      subject={climberName ? t('report.subject', { name: climberName, climb: climbName }) : climbName}
      question={boards('report.question')}
      reasons={reasons}
      reason={reason}
      onReasonChange={pickReason}
      detail={detail}
      footer={footer}
      sendLabel={boards('report.send')}
      canSend={canSend}
      pending={isSending}
      onSend={send}
      doneMessage={message}
      doneAction={action}
      offlineMessage={isOffline ? boards('report.offline') : null}
      errorMessage={problem()}
      dirty={reason !== null || alsoBlock}
      onClose={onClose}
      onPresented={onPresented}
      testID="report-video"
    />
  );
}

const styles = StyleSheet.create({ detail: { gap: spacing[2] } });
