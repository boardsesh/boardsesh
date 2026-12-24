import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { normalizeReportNote, REPORT_NOTE_MAX_LENGTH } from '@boardsesh/directory-moderation';
import type { TakenDown } from '../../lib/climb-videos/shown-video';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { InlineSheetError } from '../InlineSheetError';
import { ModalSheet } from '../ModalSheet';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { TickNoteField } from '../tick';
import type { AppealTrouble } from './use-taken-down';
import { useTakenDownWords } from './use-taken-down-words';

type TakenDownSheetProps = {
  takenDown: TakenDown;
  visible: boolean;
  isOffline: boolean;
  isAsking: boolean;
  trouble: AppealTrouble | null;
  /** Null where there is nothing to save. */
  onSave: (() => void) | null;
  /** Resolves true once we were asked. */
  onAsk: (note: string | null) => Promise<boolean>;
  onDelete: () => void;
  onClose: () => void;
  onFullyDismissed: () => void;
  onPresented?: () => void;
};

/** Why a video of theirs is off the climb, and what they can do. */
export default function TakenDownSheet({
  takenDown,
  visible,
  isOffline,
  isAsking,
  trouble,
  onSave,
  onAsk,
  onDelete,
  onClose,
  onFullyDismissed,
  onPresented,
}: TakenDownSheetProps) {
  const { t } = useTranslation('video');
  const { t: boards } = useTranslation('boards');
  const { systemColors } = useTheme();
  const { title, why, next, canAsk } = useTakenDownWords(takenDown);
  const [isWriting, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const changeNote = useCallback((text: string) => setNote(text.slice(0, REPORT_NOTE_MAX_LENGTH)), []);
  // Another phone can have asked meanwhile, and then there is nothing left to write.
  const isAskStep = isWriting && canAsk;
  const send = async () => {
    if (await onAsk(normalizeReportNote(note))) {
      setWriting(false);
      setNote('');
    }
  };
  const troubles: Record<AppealTrouble, string> = {
    closed: t('takenDown.closed'),
    failed: t('takenDown.askFailed'),
  };
  const message = trouble ? troubles[trouble] : null;
  const header = isAskStep ? (
    <SheetTopBar
      title={t('takenDown.askTitle')}
      leading={{ kind: 'back', onPress: () => setWriting(false), disabled: isAsking }}
      trailing={{
        kind: 'send',
        label: boards('report.send'),
        onPress: () => void send(),
        disabled: isOffline,
        loading: isAsking,
        prominent: true,
      }}
    />
  ) : (
    <SheetTopBar title={title} leading={{ kind: 'close', onPress: onClose }} />
  );
  return (
    <ModalSheet
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      androidContentSized
      onDisplaced={onClose}
      onClose={onClose}
      onRequestClose={onClose}
      enablePanDownToClose={!isAsking && !(isAskStep && note.length > 0)}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
      scrollable
      header={header}
    >
      <View style={styles.body}>
        <InlineSheetError message={message} visible={visible} scope="taken-down" />
        {isAskStep ? (
          <>
            <TickNoteField
              submitBehavior="newline"
              value={note}
              onChangeText={changeNote}
              editable={!isAsking}
              placeholder={t('takenDown.note')}
              accessibilityLabel={t('takenDown.note')}
            />
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {isOffline ? t('takenDown.offline') : t('takenDown.askNote')}
            </Text>
          </>
        ) : (
          <>
            <View accessible style={styles.words}>
              <Text>{why}</Text>
              <Text color={systemColors.secondaryLabel}>{next}</Text>
            </View>
            <InsetGroupedList>
              {onSave ? (
                <InsetGroupedActionRow
                  icon="tray.arrow.down"
                  label={t('player.save')}
                  onPress={onSave}
                  disabled={isOffline}
                />
              ) : null}
              {canAsk ? (
                <InsetGroupedActionRow icon="refresh" label={t('takenDown.ask')} onPress={() => setWriting(true)} />
              ) : null}
              <InsetGroupedActionRow icon="delete" label={t('takenDown.deleteNow')} onPress={onDelete} destructive />
            </InsetGroupedList>
          </>
        )}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[4] },
  words: { gap: spacing[2] },
});
