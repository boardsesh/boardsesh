// @vitest-environment jsdom
// The gym map's More menu toggles several board types (Codex on #8995): every
// picked type shows its check, and a tap adds or removes only the type tapped.
// A single-select menu keeps its one check.
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { FINDER_BOARD_TYPES } from '@boardsesh/gym-finder';
import type { BoardName } from '@boardsesh/shared-schema';
import type { MenuCapsule } from '../../filter-capsules/CapsuleRow.types';
import { isMenuOptionChecked } from '../../filter-capsules/CapsuleRow.logic';
import { buildGymFinderCapsules } from '../gym-finder-capsules';
import { useGymFinderFilter } from '../use-gym-finder-filter';

const PINNED: BoardName[] = ['kilter', 'tension', 'moonboard'];
const [first, second, third] = FINDER_BOARD_TYPES.filter((boardType) => !PINNED.includes(boardType));

const checkedIn = (menu: MenuCapsule) =>
  menu.options.filter((option) => isMenuOptionChecked(menu, option.value)).map((option) => option.value);

function renderMore() {
  const { result } = renderHook(() => {
    const { filter, actions } = useGymFinderFilter();
    return buildGymFinderCapsules({
      filter,
      pinned: PINNED,
      isBoardTypeVisible: () => true,
      labels: { filters: 'Filters', more: 'More', boardName: (boardType) => boardType },
      onOpenFilters: vi.fn(),
      onToggleBoardType: actions.toggleBoardType,
    }).find((capsule): capsule is MenuCapsule => capsule.key === 'more');
  });
  const menu = () => {
    if (!result.current) {
      throw new Error('expected the More menu');
    }
    return result.current;
  };
  const tap = (value: string) => act(() => menu().onSelect(value));
  tap(first);
  tap(second);
  return { checked: () => checkedIn(menu()), tap };
}

describe('the gym map More menu with several types picked', () => {
  it('checks both types picked from it', () => {
    expect(renderMore().checked()).toEqual([first, second]);
  });

  it('removes only the checked type tapped', () => {
    const more = renderMore();
    more.tap(second);
    expect(more.checked()).toEqual([first]);
  });

  it('adds an unchecked type tapped, keeping the others', () => {
    const more = renderMore();
    more.tap(third);
    expect(more.checked()).toEqual([first, second, third]);
  });
});

describe('a single-select capsule menu', () => {
  it('still checks just its one value, like the Climbs sort', () => {
    const sort: MenuCapsule = {
      kind: 'menu',
      key: 'sort',
      label: 'Sort',
      active: true,
      options: ['popular', 'quality', 'difficulty'].map((value) => ({ value, label: value })),
      selected: 'quality',
      onSelect: vi.fn(),
    };
    expect(checkedIn(sort)).toEqual(['quality']);
    expect(checkedIn({ ...sort, optionStyle: 'commands' })).toEqual(['quality']);
  });
});
