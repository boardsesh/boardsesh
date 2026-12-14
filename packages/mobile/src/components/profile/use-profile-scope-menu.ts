import { boardTypeLabel } from '@boardsesh/board-constants/board-type-labels';
import type { ProfileBoardCount } from '@boardsesh/profile-stats';
import { useCallback, useMemo } from 'react';
import type { ProfileScopeRequest } from '../../lib/profile-scope-store';
import type { AppMenuAction } from '../AppMenu.types';
import { buildProfileScopeMenu, type ProfileScopeSelection } from './profile-scope-menu';
import { useProfileFormat } from './use-profile-format';

/** What the hero's scope capsule needs. */
export type ProfileScopeMenuModel = {
  label: string;
  accessibilityLabel: string;
  actions: AppMenuAction[];
  onSelectIndex: (index: number) => void;
};

export type UseProfileScopeMenuInput = {
  selection: ProfileScopeSelection;
  requested: ProfileScopeRequest;
  availableMonths: readonly string[];
  availableYears: readonly number[];
  boards: readonly ProfileBoardCount[];
  /** The viewer's local month, `YYYY-MM`. */
  currentMonth: string;
  onSelect: (scope: ProfileScopeRequest) => void;
};

export function useProfileScopeMenu({
  selection,
  requested,
  availableMonths,
  availableYears,
  boards,
  currentMonth,
  onSelect,
}: UseProfileScopeMenuInput): ProfileScopeMenuModel {
  const { t, monthWithYear } = useProfileFormat();
  const menu = useMemo(
    () =>
      buildProfileScopeMenu({
        selection,
        requested,
        availableMonths,
        availableYears,
        boards,
        currentMonth,
        labels: {
          thisMonth: t('mobile.profileSummary.scope.thisMonth'),
          thisYear: t('mobile.profileSummary.scope.thisYear'),
          allTime: t('mobile.profileSummary.scope.allTime'),
          allBoards: t('mobile.filter.allBoards'),
          month: monthWithYear,
          board: boardTypeLabel,
          withBoard: (period, board) => t('mobile.profileSummary.scope.withBoard', { period, board }),
        },
      }),
    [selection, requested, availableMonths, availableYears, boards, currentMonth, t, monthWithYear],
  );
  const { choices } = menu;
  const onSelectIndex = useCallback(
    (index: number) => {
      const choice = choices[index];
      if (choice) {
        onSelect(choice);
      }
    },
    [choices, onSelect],
  );
  return useMemo(
    () => ({
      label: menu.label,
      accessibilityLabel: t('mobile.profileSummary.scope.a11y', { label: menu.label }),
      actions: menu.actions,
      onSelectIndex,
    }),
    [menu, onSelectIndex, t],
  );
}
