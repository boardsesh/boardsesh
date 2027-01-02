import { useCallback, useMemo } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { DiscoveryBoardItem } from '../board-discovery/BoardDiscoveryCardView';
import { pickerTopBoardsToItems } from '../board-discovery/board-items';
import { BoardRow } from '../board-discovery/BoardRow';
import { DiscoveryBoardArt } from '../board-discovery/DiscoveryBoardArt';
import type { GymBoardCover } from '../board-discovery/gym-board-covers';
import { GymBoardCovers, type GymRowBoard } from '../board-discovery/GymBoardCovers';

/** Nobody's yet, as far as the card says: no "Following", no download state. */
const ITEM_OPTIONS = { climbersBoardKeys: new Set<string>() };

/** The boards it can be, as in the board picker: side by side, or as rows where the words need the width. */
export function ArrivalBoardChoices({
  covers,
  isStacked,
  onSelect,
}: {
  covers: readonly GymBoardCover[];
  isStacked: boolean;
  onSelect: (board: UserBoard) => void;
}) {
  const boards = useMemo<GymRowBoard[]>(() => {
    const coversByUuid = new Map(covers.map((cover) => [cover.board.uuid, cover]));
    return pickerTopBoardsToItems(
      covers.map(({ board, name }) => ({ key: board.uuid, board, title: name, selected: false })),
      ITEM_OPTIONS,
    ).flatMap((item) => {
      const cover = coversByUuid.get(item.key);
      // What the cover says under the name, so a row says the same.
      return cover
        ? [{ cover, item: { ...item, subtitle: [cover.size, cover.angle].filter(Boolean).join(' · ') } }]
        : [];
    });
  }, [covers]);
  const onSelectRow = useCallback(
    ({ key }: DiscoveryBoardItem) => {
      const picked = covers.find(({ board }) => board.uuid === key);
      if (picked) {
        onSelect(picked.board);
      }
    },
    [covers, onSelect],
  );
  return isStacked ? (
    boards.map(({ item }) => <BoardRow key={item.key} item={item} onPress={onSelectRow} BoardArt={DiscoveryBoardArt} />)
  ) : (
    <GymBoardCovers
      boards={boards}
      menu={undefined}
      menuKeys={undefined}
      isLoading={false}
      holdsHeight={false}
      onSelect={onSelect}
    />
  );
}
