import { useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import { nowMs } from '../../lib/clock';
import { isBeingSaved } from '../../lib/video-post/log-to-post';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { ModalSheet } from '../ModalSheet';
import { RadioGroup } from '../RadioGroup';
import type { RadioOption } from '../RadioGroup.types';
import { LARGE_SNAP_POINTS, MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import type { NestedSheet } from '../report-problem/ReportProblemSheet';
import { SectionHeader } from '../SectionHeader';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { logWords } from './log-words';
import type { ClimbLogs } from './use-climb-logs';

/** No log has an empty uuid. */
const NEW_LOG = '';
/** Nor this one. */
const NO_LOG = 'none';
/** Enough of what they wrote to know the log by. */
const NOTE_LENGTH = 80;
/** How many it shows, and how many more each time. Someone's project can have hundreds. */
const AT_ONCE = 20;

export type VideoLogSheetProps = Pick<ClimbLogs, 'list'> & {
  /** Newest first. */
  logs: readonly LogbookEntry[];
  /** Null is a new log. Undefined when it is on neither that nor one of these. */
  chosenUuid: string | null | undefined;
  /** How the climb is up for a new log. Null where there is no making one. */
  newAngle: number | null;
  /** The log that they opened the video from. It is on top, and says so. */
  cameFrom?: string | null;
  /** Lets them take it off its log. A video that others can watch always needs one. */
  noLog?: { isChosen: boolean; onPick: () => void };
  /** What to know about this list, such as why some logs aren't in it. */
  note?: string;
  /** For a sheet that asks for more than the log. */
  title?: string;
  /** What else it asks, under the logs. */
  children?: ReactNode;
  isSaving?: boolean;
  /** For one that comes up over another sheet. */
  nested?: NestedSheet;
  problem?: string | null;
  visible: boolean;
  /** A tap is the answer. Whoever shows the sheet closes it. */
  onPick: (logUuid: string | null) => void;
  onAskAgain: () => void;
  onClose: () => void;
  onFullyDismissed: () => void;
  onPresented?: () => void;
};

function detailOf(log: LogbookEntry, when: string, mirrored: string): string {
  const written = log.comment?.trim() ?? '';
  const comment = written.length > NOTE_LENGTH ? `${written.slice(0, NOTE_LENGTH).trimEnd()}…` : written;
  return [when, log.is_mirror && mirrored, comment].filter(Boolean).join(' · ');
}

/** Which of the climber's logs a video goes on. The only place that asks, for posted videos and their own. */
export default function VideoLogSheet({
  logs,
  list,
  chosenUuid,
  newAngle,
  cameFrom = null,
  noLog,
  note,
  title,
  children,
  isSaving = false,
  nested,
  problem = null,
  visible,
  onPick,
  onAskAgain,
  onClose,
  onFullyDismissed,
  onPresented,
}: VideoLogSheetProps) {
  const { t } = useTranslation('video');
  const { t: sessionT } = useTranslation('session');
  const { systemColors } = useTheme();
  const [now] = useState(nowMs);
  // Far enough down for the one it is on.
  const [room, setRoom] = useState(() => Math.max(AT_ONCE, logs.findIndex(({ uuid }) => uuid === chosenUuid) + 1));
  const options = useMemo(() => {
    const first = logs.find(({ uuid }) => uuid === cameFrom);
    const shown = logs.slice(0, room).filter((log) => log !== first);
    const own = (first ? [first, ...shown] : shown).map((log): RadioOption<string> => {
      const { title, when } = logWords(log, now, t, sessionT);
      const isWaiting = isBeingSaved(log.uuid);
      const detail = detailOf(log, when, t('attempts.mirror'));
      return {
        value: log.uuid,
        label: title,
        description: isWaiting
          ? t('log.beingSaved')
          : [log === first && t('log.from'), detail].filter(Boolean).join(' · '),
        disabled: isSaving || isWaiting,
      };
    });
    const others: RadioOption<string>[] = [];
    if (newAngle !== null) {
      others.push({ value: NEW_LOG, label: t('log.new'), description: t('log.newLine', { angle: newAngle }) });
    }
    if (noLog) {
      others.push({ value: NO_LOG, label: t('log.noLog') });
    }
    if (cameFrom !== null && !first && !isBeingSaved(cameFrom)) {
      // The list isn't here, and the video can still go on the log that they came from.
      others.push({ value: cameFrom, label: t('log.from') });
    }
    return [...others.map((option) => ({ ...option, disabled: isSaving })), ...own];
  }, [logs, room, now, newAngle, cameFrom, noLog, isSaving, t, sessionT]);
  const resolveValue = () => {
    if (chosenUuid === null) {
      return NEW_LOG;
    }
    return chosenUuid ?? (noLog?.isChosen ? NO_LOG : null);
  };
  const pick = (value: string) => {
    if (value === NO_LOG) {
      noLog?.onPick();
    } else {
      onPick(value === NEW_LOG ? null : value);
    }
  };
  return (
    <ModalSheet
      {...nested}
      visible={visible}
      // The board is under the logs, and has to be in sight for whoever came to change that.
      snapPoints={children ? LARGE_SNAP_POINTS : MEDIUM_LARGE_SNAP_POINTS}
      androidContentSized
      onDisplaced={onClose}
      onClose={onClose}
      onRequestClose={onClose}
      enablePanDownToClose={!isSaving}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
      scrollable
      header={
        <SheetTopBar
          title={title ?? t('log.which')}
          leading={{ kind: 'close', onPress: onClose, disabled: isSaving }}
        />
      }
    >
      <View style={styles.body}>
        <InlineSheetError message={problem} visible={visible} scope="video-log" />
        {title === undefined ? null : <SectionHeader title={t('log.which')} />}
        {options.length > 0 ? <RadioGroup options={options} value={resolveValue()} onChange={pick} /> : null}
        {note !== undefined ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {note}
          </Text>
        ) : null}
        {logs.length > room ? (
          <InsetGroupedList separatorInset="gutter">
            <InsetGroupedActionRow label={t('log.older')} disabled={isSaving} onPress={() => setRoom(room + AT_ONCE)} />
          </InsetGroupedList>
        ) : null}
        {list === 'loading' || isSaving ? (
          <ActivityIndicator accessibilityLabel={isSaving ? t('log.saving') : t('log.loading')} />
        ) : null}
        {list === 'failed' ? (
          <>
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {t('log.failed')}
            </Text>
            <InsetGroupedList>
              <InsetGroupedActionRow icon="refresh" label={t('sent.tryAgain')} onPress={onAskAgain} />
            </InsetGroupedList>
          </>
        ) : null}
        {list === 'ready' && options.length === 0 ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {t('log.none')}
          </Text>
        ) : null}
        {children}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[4] },
});
