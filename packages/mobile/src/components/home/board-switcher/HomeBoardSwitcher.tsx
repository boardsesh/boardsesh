import { memo, useEffect } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { resetHomeBoardSwitcher, useHomeBoardSwitcherState } from './home-board-switcher-store';
import { HomeBoardSwitcherSheetView } from './HomeBoardSwitcherSheetView';
import { useHomeBoardSwitcher } from './use-home-board-switcher';

/** The sheet under Home's board pill. Nothing is mounted or asked for until the pill is tapped. */
export const HomeBoardSwitcher = memo(function HomeBoardSwitcher() {
  const { phase, anchor } = useHomeBoardSwitcherState();
  useEffect(() => resetHomeBoardSwitcher, []);
  return anchor ? <OpenSwitcher anchor={anchor} isOpen={phase === 'open'} /> : null;
});

function OpenSwitcher({ anchor, isOpen }: { anchor: UserBoard; isOpen: boolean }) {
  return <HomeBoardSwitcherSheetView visible={isOpen} {...useHomeBoardSwitcher(anchor)} />;
}
