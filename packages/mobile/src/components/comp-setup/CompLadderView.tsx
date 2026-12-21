import { memo, useCallback, useMemo, type ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import type { LadderItem } from '../../lib/comps/comp-ladder-items';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { EmptyState } from '../EmptyState';
import { InsetGroupedCell } from '../gym-page/InsetGroupedCell';
import { StatusPill } from '../StatusPill';
import { ART_SLOTS } from '../art-slot';
import { useCompRowMenu, type CompRowMenuItem } from './CompRowMenu';
import type { CompBoard } from './use-comp-board';

/** Module-level so `ClimbListThumbnail`'s memo can bail. */
const THUMBNAIL_SIZE = ART_SLOTS.large;

export type LadderAction = 'grade' | 'mirror' | 'spare' | 'up' | 'down' | 'remove';

export type CompLadderViewProps = {
  items: readonly LadderItem[];
  /** The board the climbs render on; null draws a plain tile until it loads. */
  board: CompBoard | null;
  /** Host on a draft category: the ⋯ menus show. */
  editable: boolean;
  supportsMirroring: boolean;
  /** How many main climbs, for Move down on the last one. */
  mainCount: number;
  onAction: (item: LadderItem, action: LadderAction) => void;
  /** Above the list: the import row, errors. */
  header: ReactElement;
  /** Each climb's art painted or failed; stories wait on these. */
  onArtDisplayed?: () => void;
  onArtError?: (error: unknown) => void;
};

const keyExtractor = (item: LadderItem) => item.key;

/**
 * A category's ladder: one climb per row with its holds, in climbing order,
 * spares under the climb they stand in for. Virtualised, because a ladder can
 * run to dozens of climbs. Nothing is drawn over a climb's art.
 */
export function CompLadderView({
  items,
  board,
  editable,
  supportsMirroring,
  mainCount,
  onAction,
  header,
  onArtDisplayed,
  onArtError,
}: CompLadderViewProps) {
  const { t } = useTranslation('comps');
  const bottomChrome = useBottomChromeMetrics();
  const contentStyle = useMemo(
    () => ({ paddingTop: spacing[4], paddingBottom: bottomChrome.scrollBottomPadding + spacing[4] }),
    [bottomChrome.scrollBottomPadding],
  );
  const renderItem = useCallback(
    ({ item }: { item: LadderItem }) => (
      <InsetGroupedCell position={item.position} separatorInset="large">
        <LadderRow
          item={item}
          board={board}
          editable={editable}
          supportsMirroring={supportsMirroring}
          mainCount={mainCount}
          onAction={onAction}
          onArtDisplayed={onArtDisplayed}
          onArtError={onArtError}
        />
      </InsetGroupedCell>
    ),
    [board, editable, supportsMirroring, mainCount, onAction, onArtDisplayed, onArtError],
  );
  const empty = useMemo(
    () => (
      <View style={styles.gutter}>
        <EmptyState size="section" icon="playlist" title={t('ladder.emptyTitle')} body={t('ladder.emptyBody')} />
      </View>
    ),
    [t],
  );
  return (
    <FlashList
      data={items}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={contentStyle}
      testID="comp-ladder-list"
    />
  );
}

const LadderRow = memo(function LadderRow({
  item,
  board,
  editable,
  supportsMirroring,
  mainCount,
  onAction,
  onArtDisplayed,
  onArtError,
}: {
  item: LadderItem;
  board: CompBoard | null;
  editable: boolean;
  supportsMirroring: boolean;
  mainCount: number;
  onAction: (item: LadderItem, action: LadderAction) => void;
  onArtDisplayed?: () => void;
  onArtError?: (error: unknown) => void;
}) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const { rung, spareOf, mainIndex } = item;
  const title = rung.climbName ?? t('ladder.missingClimb');

  const art = useMemo(
    () =>
      rung.frames && board ? (
        <ClimbListThumbnail
          climbUuid={rung.climbUuid}
          frames={rung.frames}
          boardName={board.boardName}
          layoutId={board.layoutId}
          sizeId={board.sizeId}
          setIds={board.setIds}
          mirrored={rung.mirrored}
          size={THUMBNAIL_SIZE}
          onArtDisplayed={onArtDisplayed}
          onArtError={onArtError}
        />
      ) : (
        <View style={[styles.placeholder, { backgroundColor: systemColors.tertiaryFill }]} />
      ),
    [rung.frames, rung.climbUuid, rung.mirrored, board, systemColors.tertiaryFill, onArtDisplayed, onArtError],
  );
  const eyebrow = spareOf
    ? t('ladder.spareFor', { position: spareOf.position })
    : t('ladder.climbNumber', { position: rung.position });
  const subtitle = [rung.gradeLabel, rung.mirrored ? t('ladder.mirrored') : null]
    .filter((part): part is string => Boolean(part))
    .join(' · ');
  const status = useMemo(
    () => (rung.state === 'pending' ? undefined : <StatusPill label={t(`rungState.${rung.state}`)} tone="neutral" />),
    [rung.state, t],
  );

  const items = useMemo<CompRowMenuItem<LadderAction>[]>(() => {
    if (!editable) {
      return [];
    }
    const menu: CompRowMenuItem<LadderAction>[] = [{ key: 'grade', label: t('ladder.editGrade') }];
    if (supportsMirroring) {
      menu.push({ key: 'mirror', label: rung.mirrored ? t('ladder.unmirror') : t('ladder.mirror') });
    }
    if (!spareOf) {
      menu.push({ key: 'spare', label: t('ladder.addSpare') });
      if (mainIndex !== null && mainIndex > 0) {
        menu.push({ key: 'up', label: t('menu.moveUp'), dividerBefore: true });
      }
      if (mainIndex !== null && mainIndex < mainCount - 1) {
        menu.push({ key: 'down', label: t('menu.moveDown'), dividerBefore: mainIndex === 0 });
      }
    }
    menu.push({ key: 'remove', label: t('ladder.remove'), destructive: true, dividerBefore: true });
    return menu;
  }, [editable, supportsMirroring, rung.mirrored, spareOf, mainIndex, mainCount, t]);
  const select = useCallback((action: LadderAction) => onAction(item, action), [onAction, item]);
  const menu = useCompRowMenu(items, select, t('ladder.actions', { name: title }));

  return (
    <ArtRow
      art={art}
      artSize="large"
      eyebrow={eyebrow}
      title={title}
      subtitle={subtitle || undefined}
      status={status}
      accessory={menu.accessory}
      accessibilityActions={menu.accessibilityActions}
      onAccessibilityAction={menu.onAccessibilityAction}
      testID={`comp-ladder-rung-${rung.uuid}`}
    />
  );
});

const styles = StyleSheet.create({
  gutter: { paddingHorizontal: spacing[4] },
  placeholder: {
    width: ART_SLOTS.large.width,
    height: ART_SLOTS.large.height,
    borderRadius: borderRadius.sm,
  },
});
