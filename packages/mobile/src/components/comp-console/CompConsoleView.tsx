import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { CompControlMove, ConsoleCategoryRow } from '../../lib/comps/comp-console-model';
import { useTheme } from '../../providers/theme-provider';
import { ArtRow } from '../ArtRow';
import { Icon } from '../Icon';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { FormScroll } from '../forms/FormParts';
import { CompFootnote, CompGroup, CompGroupLabel } from '../comp-setup/CompFormParts';
import { CompCategoryStatusPill } from '../comp-setup/CompStatusPill';
import { CompNotices, type CompNotice } from './CompNotices';
import { climbLabel, padName } from './judge-pad-copy';

export type ConsolePendingMove = { categoryUuid: string; move: CompControlMove };

export type CompConsoleViewProps = {
  rows: ConsoleCategoryRow[];
  /** Hosts move the comp on; judges read the same screen and score on the pad. */
  isHost: boolean;
  pendingMove: ConsolePendingMove | null;
  /**
   * The one line after a move that did not go as tapped: the conflict
   * sentence, or why it failed. Same card as a refused tap on the pad; it
   * stays until Dismiss or the next move that goes through.
   */
  notice: CompNotice | null;
  onDismissNotice: () => void;
  onMove: (row: ConsoleCategoryRow, move: CompControlMove) => void;
  onOpenPad: () => void;
  /** "This phone lights the board", hosts only. */
  follower?: ReactNode;
};

type CompsT = TFunction<'comps'>;

function climbSummary(t: CompsT, row: ConsoleCategoryRow): string | null {
  if (row.status !== 'live' && row.status !== 'paused') {
    return null;
  }
  const parts: string[] = [];
  if (row.climb) {
    parts.push(climbLabel(t, row.climb));
    parts.push(t('console.counts', { climbing: row.climbing, through: row.through }));
  } else {
    parts.push(t('console.noClimb'));
  }
  if (row.upNow) {
    parts.push(t('console.upNow', { name: padName(t, row.upNow) }));
  }
  return parts.join('\n');
}

function suggestionLine(t: CompsT, row: ConsoleCategoryRow): string | undefined {
  if (row.suggested === 'advanceCompRung') {
    return t('console.suggestNext');
  }
  return row.suggested === 'endCompCategory' ? t('console.suggestEnd') : undefined;
}

/**
 * The comp console (epic #8916, slice 6): every category with where it stands,
 * and for a host the moves it offers now, the suggested one first. Judges see
 * the same screen without the moves, and reach the pad from it.
 */
export function CompConsoleView({
  rows,
  isHost,
  pendingMove,
  notice,
  onDismissNotice,
  onMove,
  onOpenPad,
  follower,
}: CompConsoleViewProps) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const notices = useMemo(() => (notice ? [notice] : []), [notice]);
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <FormScroll testID="comp-console">
        <CompNotices notices={notices} onDismiss={onDismissNotice} testID="comp-console-notice" />
        <CompGroup footnote={isHost ? undefined : t('console.judgeNote')}>
          <InsetGroupedActionRow
            label={t('console.openPad')}
            icon="edit"
            onPress={onOpenPad}
            testID="comp-console-open-pad"
          />
        </CompGroup>
        {isHost ? follower : null}
        <CompGroupLabel>{t('console.categories')}</CompGroupLabel>
        {rows.length === 0 ? <CompFootnote>{t('console.noCategories')}</CompFootnote> : null}
        {rows.map((row) => (
          <ConsoleCategory
            key={row.categoryUuid}
            row={row}
            isHost={isHost}
            pendingMove={pendingMove?.categoryUuid === row.categoryUuid ? pendingMove.move : null}
            busy={pendingMove !== null}
            onMove={onMove}
          />
        ))}
      </FormScroll>
    </View>
  );
}

const ConsoleCategory = memo(function ConsoleCategory({
  row,
  isHost,
  pendingMove,
  busy,
  onMove,
}: {
  row: ConsoleCategoryRow;
  isHost: boolean;
  pendingMove: CompControlMove | null;
  busy: boolean;
  onMove: (row: ConsoleCategoryRow, move: CompControlMove) => void;
}) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const art = useMemo(() => <Icon name="people" size={22} color={systemColors.secondaryLabel} />, [systemColors]);
  const status = useMemo(() => <CompCategoryStatusPill status={row.status} />, [row.status]);
  // The suggested move leads, so the host's next tap is the first row.
  const moves = useMemo(
    () => (row.suggested ? [row.suggested, ...row.moves.filter((move) => move !== row.suggested)] : row.moves),
    [row.moves, row.suggested],
  );
  const press = useCallback((move: CompControlMove) => onMove(row, move), [onMove, row]);
  return (
    <CompGroup footnote={isHost ? suggestionLine(t, row) : undefined}>
      <ArtRow
        art={art}
        artSize="regular"
        title={row.name}
        titleVariant="body"
        subtitle={climbSummary(t, row) ?? undefined}
        status={status}
        accessibilityLabel={isHost ? t('console.controlsFor', { name: row.name }) : undefined}
        testID={`comp-console-category-${row.categoryUuid}`}
      />
      {isHost
        ? moves.map((move) => (
            <InsetGroupedActionRow
              key={move}
              label={t(`console.move.${move}`)}
              destructive={move === 'skipCompRung'}
              onPress={() => press(move)}
              loading={pendingMove === move}
              disabled={busy && pendingMove !== move}
              testID={`comp-console-${move}-${row.categoryUuid}`}
            />
          ))
        : null}
    </CompGroup>
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
