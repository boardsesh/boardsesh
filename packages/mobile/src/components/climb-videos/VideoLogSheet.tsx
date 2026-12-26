import { useMemo, useState } from 'react';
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
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { logWords } from './log-words';
import type { ClimbLogs } from './use-climb-logs';

/** No log has an empty uuid. */
const NEW_LOG = '';
/** How many it shows, and how many more each time. Someone's project can have hundreds. */
const AT_ONCE = 20;

export type VideoLogSheetProps = Pick<ClimbLogs, 'list'> & {
  /** Newest first. */
  logs: readonly LogbookEntry[];
  /** Null is a new log. Undefined when it is on neither that nor one of these. */
  chosenUuid: string | null | undefined;
  /** How the climb is up for a new log. Null where there is no making one. */
  newAngle: number | null;
  isSaving?: boolean;
  problem?: string | null;
  visible: boolean;
  /** A tap is the answer. Whoever shows the sheet closes it. */
  onPick: (logUuid: string | null) => void;
  onAskAgain: () => void;
  onClose: () => void;
  onFullyDismissed: () => void;
  onPresented?: () => void;
};

/** Which of the climber's logs a video goes on. */
export default function VideoLogSheet({
  logs,
  list,
  chosenUuid,
  newAngle,
  isSaving = false,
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
    const own = logs.slice(0, room).map((log): RadioOption<string> => {
      const { title, when } = logWords(log, now, t, sessionT);
      const isWaiting = isBeingSaved(log.uuid);
      return {
        value: log.uuid,
        label: title,
        description: isWaiting ? t('log.beingSaved') : when,
        disabled: isSaving || isWaiting,
      };
    });
    const fresh: RadioOption<string>[] =
      newAngle === null
        ? []
        : [
            {
              value: NEW_LOG,
              label: t('log.new'),
              description: t('log.newLine', { angle: newAngle }),
              disabled: isSaving,
            },
          ];
    return [...fresh, ...own];
  }, [logs, room, now, newAngle, isSaving, t, sessionT]);
  return (
    <ModalSheet
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      androidContentSized
      onDisplaced={onClose}
      onClose={onClose}
      onRequestClose={onClose}
      enablePanDownToClose={!isSaving}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
      scrollable
      header={<SheetTopBar title={t('log.which')} leading={{ kind: 'close', onPress: onClose, disabled: isSaving }} />}
    >
      <View style={styles.body}>
        <InlineSheetError message={problem} visible={visible} scope="video-log" />
        {options.length > 0 ? (
          <RadioGroup
            options={options}
            value={chosenUuid === null ? NEW_LOG : (chosenUuid ?? null)}
            onChange={(uuid) => onPick(uuid === NEW_LOG ? null : uuid)}
          />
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
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[4] },
});
