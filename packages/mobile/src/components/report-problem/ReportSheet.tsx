import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { normalizeReportNote } from '@boardsesh/directory-moderation';
import { noteProblem } from '../../lib/user-reports/note-problem';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { InsetGroupedList } from '../InsetGroupedList';
import { SwitchRow } from '../SwitchRow';
import { Text } from '../Text';
import { useBlockWords } from '../user-blocks/use-block-words';
import { ReportNote } from './ReportNote';
import { ReportProblemSheet, type NestedSheet } from './ReportProblemSheet';
import type { Report, ReportState } from './use-report';

/** What the page that has the sheet hands over, from `useReport`. */
export type ReportSheetControls<Reason extends string> = {
  /** Whose video it is, or who it is about. Null when they never gave a name. */
  climberName: string | null;
  state: ReportState;
  isOffline: boolean;
  onSend: (report: Report<Reason>) => void;
  onBlockAgain: () => void;
  onClose: () => void;
  onPresented?: () => void;
  nested?: NestedSheet;
};

type ReportSheetProps<Reason extends string> = ReportSheetControls<Reason> & {
  title: string;
  subject: string | null;
  /** In the order they are shown. A reason can have its own `sent`. */
  reasons: readonly { value: Reason; label: string; sent?: string }[];
  /** No "Also block": they block the climber already, or nobody can say whose it is. */
  isBlocked?: boolean;
  /** Who gets to know what. Left out, it is that the climber doesn't. */
  whoSees?: string;
  /** What it says once it arrived, and when there was nothing left to report. */
  sent: string;
  wasGone: string;
  testID: string;
};

/** "What's wrong?" about a video, a link, a comment or a climber, with the block for that climber beside it. */
export function ReportSheet<Reason extends string>({
  title,
  subject,
  reasons,
  climberName,
  isBlocked = false,
  whoSees,
  sent,
  wasGone,
  state,
  isOffline,
  onSend,
  onBlockAgain,
  onClose,
  onPresented,
  nested,
  testID,
}: ReportSheetProps<Reason>) {
  const { t } = useTranslation('video');
  const { t: boards } = useTranslation('boards');
  const { t: common } = useTranslation('common');
  const blockWords = useBlockWords(climberName);
  const [reason, setReason] = useState<Reason | null>(null);
  const [note, setNote] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const isSending = state.kind === 'sending';

  const pickReason = useCallback((next: Reason) => setReason(next), []);
  const canSend = reason !== null && noteProblem(reason, note) === null && !isOffline;
  const send = () => {
    if (canSend) {
      onSend({ reason, note: normalizeReportNote(note), alsoBlock });
    }
  };

  const detail =
    reason === null ? null : (
      <ReportNote note={note} onChange={setNote} isNeeded={reason === 'OTHER'} isLocked={isSending} />
    );
  const footer = (
    <View style={styles.footer}>
      {isBlocked ? null : (
        <InsetGroupedList>
          <SwitchRow
            label={climberName ? t('report.alsoBlock', { name: climberName }) : t('report.alsoBlockUnknown')}
            value={alsoBlock}
            onValueChange={setAlsoBlock}
            disabled={isSending}
          />
        </InsetGroupedList>
      )}
      <Text variant="footnote" tone="secondary">
        {whoSees ?? (climberName ? t('report.whoSees', { name: climberName }) : t('report.whoSeesUnknown'))}
      </Text>
    </View>
  );

  const isBlocking = state.kind === 'blocking';
  const blockButton = (
    <>
      <Button
        title={blockWords.block}
        variant="tonal"
        disabled={isOffline}
        loading={isBlocking}
        onPress={onBlockAgain}
      />
      {isOffline && !isBlocking ? (
        <Text variant="footnote" tone="secondary">
          {common('mobile.connectivity.needsConnection')}
        </Text>
      ) : null}
    </>
  );
  const done = () => {
    if (state.kind === 'writing' || state.kind === 'sending') {
      return { message: null, action: null };
    }
    const thanks = state.wasGone ? wasGone : (reasons.find(({ value }) => value === reason)?.sent ?? sent);
    if (state.kind === 'blocking') {
      return { message: thanks, action: blockButton };
    }
    if (state.block === 'not-asked') {
      return { message: thanks, action: null };
    }
    if (state.block === 'blocked') {
      return { message: `${thanks} ${blockWords.done}`, action: null };
    }
    const canBlockAgain = state.block === 'busy' || state.block === 'failed';
    const trouble = canBlockAgain ? t('report.blockFailed') : blockWords.trouble(state.block);
    return {
      // A climber who is gone can't be blocked either, and that is the same line.
      message: trouble === thanks ? thanks : `${thanks} ${trouble}`,
      action: canBlockAgain ? blockButton : null,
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
      title={title}
      subject={subject}
      question={boards('report.question')}
      reasons={reasons.map(({ value, label }) => ({ value, label, disabled: isSending }))}
      reason={reason}
      onReasonChange={pickReason}
      detail={detail}
      footer={footer}
      sendLabel={boards('report.send')}
      canSend={canSend}
      pending={isSending || isBlocking}
      onSend={send}
      doneMessage={message}
      doneAction={action}
      offlineMessage={isOffline ? boards('report.offline') : null}
      errorMessage={problem()}
      dirty={reason !== null || alsoBlock}
      onClose={onClose}
      onPresented={onPresented}
      nested={nested}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({ footer: { gap: spacing[2] } });
