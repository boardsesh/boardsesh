import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { GymPickForEditor } from '@boardsesh/graphql/operations';
import { hapticLight } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import type { AppMenuAction } from '../AppMenu.types';
import { ArtRow } from '../ArtRow';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import { BoardThumbnail } from '../boards/BoardThumbnail';
import { BOARD_MENU_BUTTON_SIZE } from '../board-discovery/board-menu-metrics';
import { InsetGroupedCell } from '../gym-page/InsetGroupedCell';
import type { GroupedCellPosition } from '../gym-page/gym-page-view-model';
import { partialFit } from './gym-picks-editor-model';

/** What a row's ⋯ menu can do, in menu order. */
export type GymPickRowAction = 'moveUp' | 'moveDown' | 'remove';
const MENU_ORDER: readonly GymPickRowAction[] = ['moveUp', 'moveDown', 'remove'];

type GymPickEditorRowProps = {
  pick: GymPickForEditor;
  index: number;
  position: GroupedCellPosition;
  /** The board without the gym's name in front, as the gym page lists it. */
  boardLabel: string;
  gradeLabel: string | null;
  onAction: (index: number, action: GymPickRowAction) => void;
};

/**
 * One pick in the editor: the bare board it binds, the list's name, its grade
 * band (or "Private now" while climbers can't open it), the board, climb count
 * and angle, and a ⋯ menu to move or remove it (its own screen-reader stop:
 * the row has no tap of its own). No position number: the order on screen is the order climbers get.
 */
export const GymPickEditorRow = memo(function GymPickEditorRow({
  pick,
  index,
  position,
  boardLabel,
  gradeLabel,
  onAction,
}: GymPickEditorRowProps) {
  const { t } = useTranslation('boards');
  const { brandColors } = useTheme();
  const { board, playlist } = pick;
  const isFirst = position === 'first' || position === 'only';
  const isLast = position === 'last' || position === 'only';

  const thumbnailBoard = useMemo(
    () => ({
      uuid: board.uuid,
      boardType: board.boardType,
      layoutId: board.layoutId,
      sizeId: board.sizeId,
      setIds: board.setIds,
    }),
    [board.uuid, board.boardType, board.layoutId, board.sizeId, board.setIds],
  );
  const art = useMemo(() => <BoardThumbnail board={thumbnailBoard} size="regular" />, [thumbnailBoard]);

  const privateNow = !pick.isVisibleToClimbers;
  const status = useMemo(() => {
    if (privateNow) {
      return <StatusPill label={t('mobile.gymPicksEditor.privateNow')} tone="warning" />;
    }
    return gradeLabel ? <StatusPill label={gradeLabel} /> : undefined;
  }, [privateNow, gradeLabel, t]);

  const fit = partialFit(pick.fitCount, playlist.climbCount);
  const metaLine = [
    boardLabel,
    t('mobile.gymPicksEditor.climbCount', { count: playlist.climbCount }),
    pick.angle !== null ? t('mobile.gymPicksEditor.angle', { angle: pick.angle }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const fitLine = fit ? t('mobile.gymPicksEditor.partialFit', { fit: fit.fit, total: fit.total }) : null;
  const subtitle: ReactNode = privateNow ? (
    t('mobile.gymPicksEditor.privateLine')
  ) : (
    <View style={styles.subtitle}>
      <Text variant="subheadline" tone="secondary">
        {metaLine}
      </Text>
      {fitLine ? (
        <Text variant="footnote" color={brandColors.primary}>
          {fitLine}
        </Text>
      ) : null}
    </View>
  );

  const labels: Record<GymPickRowAction, string> = {
    moveUp: t('mobile.gymPicksEditor.moveUp'),
    moveDown: t('mobile.gymPicksEditor.moveDown'),
    remove: t('mobile.gymPicksEditor.remove'),
  };
  const menuActions: AppMenuAction[] = [
    { label: labels.moveUp, systemIcon: 'arrow.up', disabled: isFirst },
    { label: labels.moveDown, systemIcon: 'arrow.down', disabled: isLast },
    { label: labels.remove, systemIcon: 'minus.circle', destructive: true, dividerBefore: true },
  ];
  const selectMenuIndex = useCallback(
    (menuIndex: number) => {
      const action = MENU_ORDER[menuIndex];
      if (action) {
        hapticLight();
        onAction(index, action);
      }
    },
    [onAction, index],
  );

  const accessory = (
    <View style={styles.menu}>
      <AppMenu
        key={`${board.uuid}:${playlist.uuid}`}
        iconName="more"
        iconAppearance="plain"
        anchorSize={BOARD_MENU_BUTTON_SIZE}
        accessibilityLabel={t('mobile.gymPicksEditor.rowActions', { name: playlist.name })}
        actions={menuActions}
        onSelectIndex={selectMenuIndex}
      />
    </View>
  );

  return (
    <InsetGroupedCell position={position} separatorInset="regular">
      <ArtRow
        art={art}
        artSize="regular"
        title={playlist.name}
        subtitle={subtitle}
        status={status}
        accessory={accessory}
        testID={`gym-pick-row-${index}`}
      />
    </InsetGroupedCell>
  );
});

const styles = StyleSheet.create({
  subtitle: { gap: 2 },
  menu: { flexDirection: 'row', alignItems: 'center', marginEnd: -spacing[3] },
});
