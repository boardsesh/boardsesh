// Home's scope menu: "My crew" (default), the home gym/board, any other owned
// boards, "Everyone", and "Find a gym near you". The active scope carries a
// checkmark and doubles as the large title. `onSelectIndex` runs the tapped
// item. With the full-screen map on (`useGymFinderV2`: the `gym-finder-v2`
// flag, iOS only for now), "Find a gym near you" leads the menu (#8961):
// the full-screen map is where a climber goes looking for a wall.

import type { UserBoard } from '@boardsesh/shared-schema';
import type { AppMenuAction } from '../AppMenu';
import type { FeedMode } from '../../lib/feed/feed-scope';

export type HomeScopeMenu = {
  title: string;
  actions: AppMenuAction[];
  onSelectIndex: (index: number) => void;
};

export type HomeScopeMenuInput = {
  /** Nothing to scope: a plain "Home" title and no menu. */
  visible: boolean;
  labels: { home: string; myCrew: string; everyone: string; findGym: string };
  mode: FeedMode;
  homeBoard: UserBoard | null;
  ownedBoards: readonly UserBoard[];
  selectedBoard: UserBoard | null;
  /** The full-screen map is on: "Find a gym near you" first instead of last. */
  findGymFirst: boolean;
  onSelectCrew: () => void;
  onSelectBoard: (board: UserBoard) => void;
  onSelectEveryone: () => void;
  onFindGym: () => void;
};

type ScopeItem = { action: AppMenuAction; run: () => void };

function boardItem(input: HomeScopeMenuInput, board: UserBoard): ScopeItem {
  return {
    action: {
      label: board.gymName ?? board.name,
      systemIcon: 'building.2.fill',
      selected: input.mode === 'gym' && input.selectedBoard?.uuid === board.uuid,
    },
    run: () => input.onSelectBoard(board),
  };
}

function scopeTitle({ mode, selectedBoard, labels }: HomeScopeMenuInput): string {
  if (mode === 'crew') {
    return labels.myCrew;
  }
  if (selectedBoard == null) {
    return labels.everyone;
  }
  return selectedBoard.gymName ?? selectedBoard.name;
}

export function buildHomeScopeMenu(input: HomeScopeMenuInput): HomeScopeMenu {
  if (!input.visible) {
    return { title: input.labels.home, actions: [], onSelectIndex: () => {} };
  }
  const { labels, mode, homeBoard, selectedBoard } = input;
  const items: ScopeItem[] = [
    {
      action: { label: labels.myCrew, systemIcon: 'person.2.fill', selected: mode === 'crew' },
      run: input.onSelectCrew,
    },
  ];
  if (homeBoard) {
    items.push(boardItem(input, homeBoard));
  }
  for (const board of input.ownedBoards) {
    if (homeBoard && board.uuid === homeBoard.uuid) {
      continue;
    }
    items.push(boardItem(input, board));
  }
  items.push({
    action: { label: labels.everyone, systemIcon: 'globe', selected: mode === 'gym' && selectedBoard == null },
    run: input.onSelectEveryone,
  });
  const findGym: ScopeItem = {
    action: { label: labels.findGym, systemIcon: 'mappin.and.ellipse' },
    run: input.onFindGym,
  };
  if (input.findGymFirst) {
    items.unshift(findGym);
  } else {
    items.push(findGym);
  }

  return {
    title: scopeTitle(input),
    actions: items.map((item) => item.action),
    onSelectIndex: (index: number) => items[index]?.run(),
  };
}
