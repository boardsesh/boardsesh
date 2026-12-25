import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { toBoardName } from '@boardsesh/board-config';
import type { Climb } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { ModalSheet } from '../ModalSheet';
import { MEDIUM_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';

const PICTURE = { width: 96, height: 120 };

/** Climb later, as the sheet shows it. */
export type ClimbSheetLater = {
  isSaved: boolean;
  /** Why the last tap did not work. It has one line of the bar, so no more than fits on a small phone. */
  problem: string | null;
  onPress: () => void;
};

type ClimbSheetProps = {
  climb: Climb;
  board: BoardConfig;
  name: string;
  line: string | null;
  place: string | null;
  visible: boolean;
  isAdded: boolean;
  /** Null when this climb can't be saved. */
  later: ClimbSheetLater | null;
  /** Null when their board can't show this climb. */
  onPutOnBoard: (() => void) | null;
  onAddToQueue: () => void;
  onOpenClimb: () => void;
  onClose: () => void;
  onFullyDismissed: () => void;
  onPresented?: () => void;
  onArtDisplayed?: () => void;
};

/** The climb of a video, and what can be done with it. */
export default function ClimbSheet({
  climb,
  board,
  name,
  line,
  place,
  visible,
  isAdded,
  later,
  onPutOnBoard,
  onAddToQueue,
  onOpenClimb,
  onClose,
  onFullyDismissed,
  onPresented,
  onArtDisplayed,
}: ClimbSheetProps) {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const { t: common } = useTranslation('common');
  const { systemColors } = useTheme();
  const boardName = toBoardName(board.boardName);
  return (
    <ModalSheet
      visible={visible}
      snapPoints={MEDIUM_SNAP_POINTS}
      androidContentSized
      onDisplaced={onClose}
      onClose={onClose}
      onRequestClose={onClose}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
      scrollable
      header={
        <SheetTopBar
          title={name}
          leading={{ kind: 'close', onPress: onClose }}
          trailing={
            onPutOnBoard
              ? {
                  kind: 'forward',
                  label: session('playView.wallControl.putOnBoard'),
                  onPress: onPutOnBoard,
                  prominent: true,
                }
              : undefined
          }
          // In the bar it is in view however far they scrolled, and with its room kept the rows stay where they are.
          error={later?.problem}
          reserveErrorSlot={later !== null}
        />
      }
    >
      <View style={styles.body}>
        <View style={styles.climb}>
          {boardName ? (
            <ClimbListThumbnail
              climbUuid={climb.uuid}
              frames={climb.frames}
              boardName={boardName}
              layoutId={board.layoutId}
              sizeId={board.sizeId}
              setIds={board.setIds}
              mirrored={climb.mirrored === true}
              size={PICTURE}
              onArtDisplayed={onArtDisplayed}
            />
          ) : null}
          <View style={styles.words} accessible>
            {line ? <Text variant="headline">{line}</Text> : null}
            {place ? (
              <Text variant="subheadline" color={systemColors.secondaryLabel}>
                {place}
              </Text>
            ) : null}
          </View>
        </View>
        <InsetGroupedList>
          {later ? (
            <InsetGroupedActionRow
              icon={later.isSaved ? 'saved.fill' : 'save'}
              label={later.isSaved ? common('climbLater.remove') : common('climbLater.save')}
              accessibilityHint={later.isSaved ? undefined : common('climbLater.hint')}
              onPress={later.onPress}
            />
          ) : null}
          <InsetGroupedActionRow
            icon={isAdded ? 'confirm' : 'queue.last'}
            label={isAdded ? t('player.inQueue') : t('player.addToQueue')}
            onPress={onAddToQueue}
            disabled={isAdded}
          />
          <InsetGroupedActionRow icon="chevron.right" label={t('player.openClimb')} onPress={onOpenClimb} />
        </InsetGroupedList>
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[5] },
  climb: { flexDirection: 'row', alignItems: 'center', gap: spacing[4] },
  words: { flex: 1, gap: spacing[1] },
});
