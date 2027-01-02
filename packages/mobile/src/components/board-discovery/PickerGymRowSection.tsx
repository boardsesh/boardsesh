import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { notePickerQuestionShown } from '../../lib/boards/picker-question';
import type { BoardPickSection, BoardPickSource } from '../../lib/boards/use-activate-board';
import { ShelfSection } from '../ShelfHeader';
import type {
  BoardCardMenuAction,
  BoardCardMenuCapabilities,
  BoardCardMenuSection,
  BoardCardMenuVia,
} from './board-card-menu';
import { pickerTopBoardsToItems } from './board-items';
import type { BoardCardMenu, DiscoveryBoardItem } from './BoardDiscoveryCardView';
import { BoardRowList } from './BoardRowList';
import { DiscoveryBoardArt } from './DiscoveryBoardArt';
import { GymBoardCovers, type GymRowBoard } from './GymBoardCovers';
import { useBoardCardMenuLabels } from './use-board-card-menu-labels';
import type { PickerGymRow } from './use-picker-gym-row';

type GymRowPick = {
  pickSource: Extract<BoardPickSource, 'gym_walls'>;
  section: Extract<BoardPickSection, 'gym_row'>;
  position: number;
};
const pickAt = (position: number): GymRowPick => ({ pickSource: 'gym_walls', section: 'gym_row', position });

/** The picker's first row: this gym's boards, side by side, or as rows with large text. */
export function PickerGymRowSection({
  row: { gymUuid, gymName, covers, isLoading, holdsHeight, isStacked, question },
  itemOptions,
  menuCapabilities,
  onPick,
  onDetails,
  onMenuAction,
  onSeeGym,
}: {
  row: PickerGymRow;
  /** How the picker's other rows read a board. Memoize it. */
  itemOptions: Parameters<typeof pickerTopBoardsToItems>[1];
  /** What the menu on the climber's own and followed boards may offer. Absent: no menus. Memoize it. */
  menuCapabilities: BoardCardMenuCapabilities | undefined;
  onPick: (board: UserBoard, pick: GymRowPick) => void;
  onDetails: (item: DiscoveryBoardItem, pick: GymRowPick) => void;
  /** Runs a menu row, as for the picker's other lists. Climb here and Details come back through the two above. */
  onMenuAction: (
    item: DiscoveryBoardItem,
    action: BoardCardMenuAction,
    via: BoardCardMenuVia,
    section: {
      section: Extract<BoardCardMenuSection, 'gym_row'>;
      select: () => void;
      openDetails: (item: DiscoveryBoardItem) => void;
    },
  ) => void;
  onSeeGym: (gymUuid: string) => void;
}) {
  const { t } = useTranslation('boards');
  useEffect(() => {
    if (question !== null) {
      notePickerQuestionShown(question);
    }
  }, [question]);
  const boards = useMemo<GymRowBoard[]>(() => {
    const coversByUuid = new Map(covers.map((cover) => [cover.board.uuid, cover]));
    return pickerTopBoardsToItems(
      covers.map(({ board, name, isCurrent }) => ({ key: board.uuid, board, title: name, selected: isCurrent })),
      itemOptions,
    ).flatMap((item) => {
      const cover = coversByUuid.get(item.key);
      return cover ? [{ cover, item }] : [];
    });
  }, [covers, itemOptions]);

  const menuLabels = useBoardCardMenuLabels();
  const runMenuAction = useCallback<BoardCardMenu['onAction']>(
    (item, action, via) => {
      const position = boards.findIndex((rowBoard) => rowBoard.item.key === item.key);
      if (position >= 0) {
        onMenuAction(item, action, via, {
          section: 'gym_row',
          select: () => onPick(boards[position].cover.board, pickAt(position)),
          openDetails: (opened) => onDetails(opened, pickAt(position)),
        });
      }
    },
    [boards, onPick, onDetails, onMenuAction],
  );
  const menu = useMemo<BoardCardMenu | undefined>(
    () => menuCapabilities && { capabilities: menuCapabilities, labels: menuLabels, onAction: runMenuAction },
    [menuCapabilities, menuLabels, runMenuAction],
  );
  const onSelect = useCallback((board: UserBoard, position: number) => onPick(board, pickAt(position)), [onPick]);
  const items = useMemo(() => boards.map(({ item }) => item), [boards]);
  const onSelectRow = useCallback(
    (_item: DiscoveryBoardItem, position: number) => onSelect(boards[position].cover.board, position),
    [boards, onSelect],
  );
  const seeGym = useMemo(
    () =>
      gymName
        ? {
            label: t('mobile.gyms.seeGym'),
            accessibilityLabel: t('mobile.gyms.seeGymAria', { gym: gymName }),
            onPress: () => onSeeGym(gymUuid),
          }
        : undefined,
    [t, gymName, gymUuid, onSeeGym],
  );
  return (
    <ShelfSection
      title={gymName ? t('mobile.inRange.atGym', { gym: gymName }) : t('mobile.addWizard.gymBoardsLoading')}
      action={seeGym}
      testID="picker-gym-row"
    >
      {isStacked ? (
        <BoardRowList
          items={items}
          onSelect={onSelectRow}
          menuCapabilities={menuCapabilities}
          onMenuAction={runMenuAction}
          menuKeys={itemOptions?.climbersBoardKeys}
          BoardArt={DiscoveryBoardArt}
        />
      ) : (
        <GymBoardCovers
          boards={boards}
          menu={menu}
          menuKeys={itemOptions?.climbersBoardKeys}
          isLoading={isLoading}
          holdsHeight={holdsHeight}
          onSelect={onSelect}
        />
      )}
    </ShelfSection>
  );
}
