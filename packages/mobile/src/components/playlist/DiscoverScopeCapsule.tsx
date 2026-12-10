import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CapsuleRow } from '../filter-capsules/CapsuleRow';
import type { Capsule } from '../filter-capsules/CapsuleRow.types';
import {
  discoverBrandLabel,
  discoverLayoutLabel,
  isDiscoverScopeWidth,
  type DiscoverScopeBoard,
  type DiscoverScopeWidth,
} from '../../lib/discover/discover-scope';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** What one width is called: the layout's name, "All Kilter", or "All boards". */
export function discoverScopeWidthLabel(
  width: DiscoverScopeWidth,
  board: DiscoverScopeBoard | null | undefined,
  t: Translate,
): string {
  if (!board || width === 'all') {
    return t('library.scope.allBoards');
  }
  if (width === 'brand') {
    return t('library.scope.allBrand', { brand: discoverBrandLabel(board.boardType) });
  }
  return discoverLayoutLabel(board.boardType, board.layoutId, board.name);
}

export type DiscoverScopeCapsuleInput = {
  board: DiscoverScopeBoard | null | undefined;
  width: DiscoverScopeWidth;
  widths: readonly DiscoverScopeWidth[];
  onChange: (width: DiscoverScopeWidth) => void;
};

/**
 * The one capsule. It always names the width in force and fills once widened,
 * so a climber never mistakes "All boards" for their own board.
 */
export function buildDiscoverScopeCapsules(input: DiscoverScopeCapsuleInput, t: Translate): Capsule[] {
  const { board, width, widths, onChange } = input;
  return [
    {
      key: 'discoverScope',
      kind: 'menu',
      label: discoverScopeWidthLabel(width, board, t),
      // Without a board there is nothing narrower, so "All boards" is not a choice.
      active: !!board && width !== 'layout',
      options: widths.map((option) => ({ value: option, label: discoverScopeWidthLabel(option, board, t) })),
      selected: width,
      // A control that picks what Discover shows, not a filter that is off.
      chevron: true,
      onSelect: (value) => {
        if (isDiscoverScopeWidth(value)) {
          onChange(value);
        }
      },
    },
  ];
}

/**
 * The scope capsule under the Discover title (#8387). It sets only how wide
 * Discover looks; the board pill stays the way to change board.
 */
export const DiscoverScopeCapsule = memo(function DiscoverScopeCapsule(props: DiscoverScopeCapsuleInput) {
  const { t } = useTranslation('playlists');
  const { board, width, widths, onChange } = props;
  const capsules = useMemo(
    () => buildDiscoverScopeCapsules({ board, width, widths, onChange }, t),
    [board, width, widths, onChange, t],
  );
  return <CapsuleRow capsules={capsules} />;
});
