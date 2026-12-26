import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { climbLaterStore } from '@boardsesh/climb-actions';
import type { Climb } from '@boardsesh/shared-schema';
import { useClimbLaterLoss } from '../../hooks/use-climb-later-loss';
import { resolveClimbLaterLoss, useClimbLaterLossWords } from '../../hooks/use-climb-later-loss-words';
import { announceQueued } from '../../lib/announce-queued';
import { climbLaterTargetOf } from '../../lib/climb-later/climb-later-target';
import {
  toggleClimbLater,
  type ClimbLaterFailure,
  type ClimbLaterTarget,
} from '../../lib/climb-later/climb-later-session';
import { hapticError, hapticSelection } from '../../lib/haptics';
import { createClimbLaterNews, type ClimbLaterNewsStore } from './climb-later-news';
import { useIsPlayerInSight } from './use-is-player-in-sight';

/** What a Climb later button in the player draws from. It reads for itself whether the climb is saved. */
export type PlayerClimbLater = {
  /** Null while no climb is on screen. */
  target: ClimbLaterTarget | null;
  /** The button and ⋯'s row both run this one, so both speak through the top bar. */
  toggle: () => void;
};

type PlayerClimbLaterInput = {
  climb: Pick<Climb, 'uuid' | 'name' | 'boardType' | 'mirrored'> | null | undefined;
  /** The board the climb is drawn on, at the angle on screen. */
  boardConfig: { boardName: string; angle: number };
  isMirrored: boolean;
  /** The player beside the tabs, not the page over them. */
  isPane: boolean;
};

/**
 * Climb later in the climb player (#6002). It reads nothing
 * of the list: a save changes the button and the top bar's line, and
 * the player that owns both does not render for it.
 */
export function usePlayerClimbLater({
  climb,
  boardConfig: { boardName, angle },
  isMirrored,
  isPane,
}: PlayerClimbLaterInput): {
  climbLater: PlayerClimbLater;
  /** For the top bar (`PlayerTopCaption`): the news, and the climb on screen as the news names it. */
  climbLaterLine: { climbLaterNews: ClimbLaterNewsStore; climbKey: string | null };
} {
  const { t } = useTranslation('common');
  const sayLoss = useClimbLaterLoss();
  const wordsForLoss = useClimbLaterLossWords();
  const isPlayerInSight = useIsPlayerInSight(isPane);
  const target = useMemo(
    () => (climb ? climbLaterTargetOf(climb, { boardName, angle }, isMirrored) : null),
    [climb, boardName, angle, isMirrored],
  );
  const climbName = climb?.name;
  const climbKey = target ? `${target.boardType}:${target.climbUuid}` : null;

  const [news] = useState(createClimbLaterNews);
  // The climb on screen, or null once the player has gone. The words of the last
  // climb go with it, and do not come back when the climber does.
  const shownClimb = useRef<string | null>(null);
  useLayoutEffect(() => {
    shownClimb.current = climbKey;
    return () => {
      shownClimb.current = null;
      news.clear();
    };
  }, [climbKey, news]);

  const toggle = useCallback(() => {
    if (!target || climbKey === null) {
      return;
    }
    // Read before the tap turns it around.
    const lost = climbLaterStore.getSave(target) ? 'removal' : 'save';
    const sayLost = (reason: ClimbLaterFailure) => {
      // The top bar says it while the climber can read it there: the player shows
      // this climb still, nothing lies over it, and the line has room. One place only.
      if (shownClimb.current !== climbKey || !news.hasRoom() || !isPlayerInSight()) {
        sayLoss(lost, climbName)(reason);
        return;
      }
      const loss = resolveClimbLaterLoss(lost, reason);
      news.show(climbKey, loss);
      hapticError();
      announceQueued(wordsForLoss(loss));
    };
    const tap = toggleClimbLater(target, 'player', sayLost);
    if (!tap) {
      // The button is there before the phone has read whose list it is, and that read can fail.
      sayLost('failed');
      return;
    }
    hapticSelection();
    const isAdded = tap.action === 'added';
    news.show(climbKey, isAdded ? 'saved' : 'removed');
    announceQueued(isAdded ? t('climbLater.savedTo') : t('climbLater.removedFrom'));
  }, [target, climbKey, climbName, news, sayLoss, wordsForLoss, isPlayerInSight, t]);

  const climbLater = useMemo(() => ({ target, toggle }), [target, toggle]);
  return { climbLater, climbLaterLine: { climbLaterNews: news, climbKey } };
}
