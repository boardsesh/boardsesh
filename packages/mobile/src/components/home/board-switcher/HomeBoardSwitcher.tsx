import { memo, useEffect } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ArrivalAskHost } from '../../../lib/gym-arrival/arrival-actions';
import {
  getHomeBoardSwitcher,
  resetHomeBoardSwitcher,
  useHomeBoardSwitcherState,
  type HomeBoardSwitcherState,
  type SwitcherQuestion,
} from './home-board-switcher-store';
import { HomeBoardSwitcherSheetView } from './HomeBoardSwitcherSheetView';
import { useHomeBoardSwitcher } from './use-home-board-switcher';

const hostOf = ({ question }: HomeBoardSwitcherState): ArrivalAskHost => question?.host ?? 'home';

/**
 * The sheet under Home's board pill. Nothing is mounted or asked for until the pill is tapped. Climbs has one
 * too, for when the app asks which board the climber is at as they open it: a sheet belongs to its screen.
 */
export const HomeBoardSwitcher = memo(function HomeBoardSwitcher({ host = 'home' }: { host?: ArrivalAskHost }) {
  const switcher = useHomeBoardSwitcherState();
  const { phase, anchor, question } = switcher;
  useEffect(
    () => () => {
      if (hostOf(getHomeBoardSwitcher()) === host) {
        resetHomeBoardSwitcher();
      }
    },
    [host],
  );
  return anchor && hostOf(switcher) === host ? (
    <OpenSwitcher anchor={anchor} question={question} isOpen={phase === 'open'} />
  ) : null;
});

function OpenSwitcher({
  anchor,
  question,
  isOpen,
}: {
  anchor: UserBoard;
  question: SwitcherQuestion | null;
  isOpen: boolean;
}) {
  return <HomeBoardSwitcherSheetView visible={isOpen} {...useHomeBoardSwitcher(anchor, question)} />;
}
