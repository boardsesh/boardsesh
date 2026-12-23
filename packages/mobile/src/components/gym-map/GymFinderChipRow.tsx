import { memo, useMemo } from 'react';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import { GYM_FINDER_COPY, copy as copyRef, type GymFinderFilter } from '@boardsesh/gym-finder';
import type { BoardName } from '@boardsesh/shared-schema';
import { CapsuleRow } from '../filter-capsules/CapsuleRow';
import { useIsBoardTypeVisible } from '../../hooks/use-board-visibility';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { activeFinderFilterCount, buildGymFinderCapsules } from './gym-finder-capsules';

export type GymFinderChipRowProps = {
  filter: GymFinderFilter;
  pinned: readonly BoardName[];
  copy: GymFinderCopy;
  onOpenFilters: () => void;
  onToggleBoardType: (boardType: BoardName) => void;
};

/**
 * The gym map's chips under the search field (verdict §3), drawn by the shared
 * CapsuleRow: native glass on iOS, Compose chips on Android. Memoised: pass
 * stable handlers and it re-renders only when the filter or the pins change.
 */
export const GymFinderChipRow = memo(function GymFinderChipRow({
  filter,
  pinned,
  copy,
  onOpenFilters,
  onToggleBoardType,
}: GymFinderChipRowProps) {
  const isBoardTypeVisible = useIsBoardTypeVisible();
  const capsules = useMemo(() => {
    const count = activeFinderFilterCount(filter);
    return buildGymFinderCapsules({
      filter,
      pinned,
      isBoardTypeVisible,
      labels: {
        filters: copy.render(
          count > 0
            ? copyRef(GYM_FINDER_COPY.filters.titleWithCount, { count })
            : copyRef(GYM_FINDER_COPY.filters.title),
        ),
        more: copy.render(copyRef(GYM_FINDER_COPY.filters.more)),
        boardName: formatBoardDisplayName,
      },
      onOpenFilters,
      onToggleBoardType,
    });
  }, [filter, pinned, isBoardTypeVisible, copy, onOpenFilters, onToggleBoardType]);
  return <CapsuleRow capsules={capsules} />;
});
