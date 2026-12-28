import { useCallback, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { JudgePadModel, PadEntrant, PadTapRow } from '../../lib/comps/comp-judge-pad-model';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { BottomActionBar, type BottomAction } from '../BottomActionBar';
import { bottomActionRowHeight } from '../bottom-action-metrics';
import { groupedCellPosition, type GroupedCellPosition } from '../gym-page/gym-page-view-model';
import { InsetGroupedCell } from '../gym-page/InsetGroupedCell';
import { SHELF_HEADER_CONTENT_GAP, SHELF_SECTION_GAP, ShelfHeader } from '../ShelfHeader';
import { Text } from '../Text';
import { UndoSnackbar } from '../UndoSnackbar';
import { TapRow, UpNextList, UpNowCard, WaitingBanner } from './JudgePadParts';
import { climbLabel, padName } from './judge-pad-copy';
import { RefusalNotices } from './JudgePadRefusals';
import { CompNotices, type CompNotice } from './CompNotices';

const noop = () => {};

/** How long Undo stays up after a tap. */
export const PAD_UNDO_MS = 5_000;

export type PadUndoNotice = { tapId: string; message: string; nonce: number };

export type JudgePadViewProps = {
  model: JudgePadModel;
  waitingCount: number;
  blocked: boolean;
  signedIn: boolean;
  /** The Undo after the last tap, or null once it timed out or was used. */
  undoNotice: PadUndoNotice | null;
  /** The card after a host's Next climb didn't go through: the conflict sentence or why it failed. */
  controlNotice?: CompNotice | null;
  onDismissControlNotice?: () => void;
  onFell: () => void;
  onSent: () => void;
  onWithdraw: (entrant: PadEntrant) => void;
  /** Undo one tap from the history. */
  onUndoTap: (row: PadTapRow) => void;
  /** Undo from the snackbar after a tap. */
  onUndoNotice: () => void;
  onDismissUndo: () => void;
  /** The judge read the line saying a tap didn't count. */
  onDismissRefusal: (tapId: string) => void;
  onRetry: () => void;
  onDiscard: () => void;
};

type TapItem = { row: PadTapRow; position: GroupedCellPosition };

const keyExtractor = (item: TapItem) => item.row.id;

/** Why Fell and Sent can't be pressed, or null when they can. */
function closedLine(t: ReturnType<typeof useTranslation<'comps'>>['t'], model: JudgePadModel, signedIn: boolean) {
  if (!signedIn) {
    return t('pad.signIn');
  }
  if (model.status === 'paused') {
    return t('pad.onBreak');
  }
  if (model.status === 'finished') {
    return t('pad.over');
  }
  if (model.status !== 'live') {
    return t('pad.notLive');
  }
  return model.upNow ? null : t('pad.nobodyUp');
}

/**
 * The judge pad: who is up and their lives, the climb, the queue behind them,
 * then this phone's taps, newest first. Fell and Sent sit under the thumb; Undo
 * shows for five seconds after each tap. A judge records every go for the
 * climbers, who never touch a phone.
 */
export function JudgePadView({
  model,
  waitingCount,
  blocked,
  signedIn,
  undoNotice,
  controlNotice = null,
  onDismissControlNotice = noop,
  onFell,
  onSent,
  onWithdraw,
  onUndoTap,
  onUndoNotice,
  onDismissUndo,
  onDismissRefusal,
  onRetry,
  onDiscard,
}: JudgePadViewProps) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  // Fell and Sent.
  const barHeight = bottomActionRowHeight(fontScale, 2) + insets.bottom + spacing[4];

  const items = useMemo(
    () => model.taps.map((row, index) => ({ row, position: groupedCellPosition(index, model.taps.length) })),
    [model.taps],
  );
  const renderItem = useCallback(
    ({ item }: { item: TapItem }) => (
      <InsetGroupedCell position={item.position} separatorInset="gutter">
        <TapRow row={item.row} onUndo={onUndoTap} />
      </InsetGroupedCell>
    ),
    [onUndoTap],
  );

  const closed = closedLine(t, model, signedIn);
  const climbLine = model.climb ? climbLabel(t, model.climb) : t('console.noClimb');
  const controlNotices = useMemo(() => (controlNotice ? [controlNotice] : []), [controlNotice]);
  const header = useMemo(
    () => (
      <View>
        <View style={styles.header}>
          <RefusalNotices refusals={model.refusals} onDismiss={onDismissRefusal} />
          <WaitingBanner count={waitingCount} blocked={blocked} onRetry={onRetry} onDiscard={onDiscard} />
          <CompNotices notices={controlNotices} onDismiss={onDismissControlNotice} testID="judge-pad-control-notice" />
          <View style={styles.climbLine}>
            <Text variant="headline" numberOfLines={2} testID="judge-pad-climb">
              {climbLine}
            </Text>
            {model.climb?.gradeLabel ? (
              <Text variant="subheadline" tone="secondary">
                {model.climb.gradeLabel}
              </Text>
            ) : null}
          </View>
          <UpNowCard entrant={model.upNow} emptyLine={closed ?? t('pad.nobodyUp')} onWithdraw={onWithdraw} />
          <UpNextList entrants={model.upNext} />
        </View>
        {/* A shelf of this phone's taps: 28pt after the pad, 8pt to the list. */}
        <View style={styles.tapsHeader} testID="judge-pad-taps-header">
          <ShelfHeader title={t('pad.yourTaps')} />
        </View>
      </View>
    ),
    [
      onDismissRefusal,
      waitingCount,
      blocked,
      onRetry,
      onDiscard,
      controlNotices,
      onDismissControlNotice,
      climbLine,
      model,
      closed,
      onWithdraw,
      t,
    ],
  );
  const empty = useMemo(
    () => (
      <Text variant="footnote" tone="secondary" style={styles.empty}>
        {t('pad.noTaps')}
      </Text>
    ),
    [t],
  );
  const contentStyle = useMemo(() => ({ paddingBottom: barHeight + spacing[4] }), [barHeight]);

  const upNowName = model.upNow ? padName(t, model.upNow) : '';
  const actions = useMemo<BottomAction[]>(
    () => [
      {
        title: t('pad.fell'),
        onPress: onFell,
        disabled: closed !== null || !model.canScore,
        accessibilityLabel: model.upNow ? t('pad.fellLabel', { name: upNowName }) : undefined,
        testID: 'judge-pad-fell',
      },
      {
        title: t('pad.sent'),
        onPress: onSent,
        disabled: closed !== null || !model.canScore,
        accessibilityLabel: model.upNow ? t('pad.sentLabel', { name: upNowName }) : undefined,
        testID: 'judge-pad-sent',
      },
    ],
    [t, onFell, onSent, closed, model.canScore, model.upNow, upNowName],
  );

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]} testID="judge-pad">
      <FlashList
        data={items}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={contentStyle}
        testID="judge-pad-list"
      />
      <UndoSnackbar
        visible={undoNotice !== null}
        nonce={undoNotice?.nonce ?? 0}
        message={undoNotice?.message ?? ''}
        undoLabel={t('pad.undo')}
        undoAccessibilityLabel={undoNotice ? t('pad.undoLabel', { what: undoNotice.message }) : undefined}
        onUndo={onUndoNotice}
        onDismiss={onDismissUndo}
        duration={PAD_UNDO_MS}
        bottom={barHeight}
      />
      <BottomActionBar actions={actions} layout="row" placement="screen" testID="judge-pad-actions" />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing[4], paddingTop: spacing[4], gap: spacing[4] },
  climbLine: { gap: spacing[1] },
  tapsHeader: { paddingTop: SHELF_SECTION_GAP, paddingBottom: SHELF_HEADER_CONTENT_GAP },
  empty: { paddingHorizontal: spacing[4] },
});
