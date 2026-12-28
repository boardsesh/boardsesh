import { offlineBoardKey } from '@boardsesh/offline-sync';
import { useEffect, useMemo, useState } from 'react';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { useDownloadedScopeKeys } from '../../offline/use-downloaded-scope-keys';
import { subscribeAuthCredentialGenerationChanges } from '../../lib/auth-store';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import {
  getSprayWall,
  subscribeToSprayWallWithdrawals,
  subscribeToSprayWalls,
} from '../../lib/spray/spray-wall-registry';
import type { LitHoldTarget } from '../../lib/which-climb/lit-targets';
import { useSetting } from '../../settings/hooks';

const NONE: readonly LitHoldTarget[] = [];

/** Only add a scan action for catalogues currently available on this phone. */
export function useLightTargets(enabled: boolean) {
  const { data: active } = useActiveBoard();
  const isVisible = useIsBoardConfigVisible();
  const [downloads] = useSetting('syncEnabledBoards');
  const { data: downloadedScopeKeys } = useDownloadedScopeKeys();
  const [targets, setTargets] = useState(NONE);
  // An unrelated settings write can yield an equivalent array with a new identity.
  const keys = enabled ? downloads.join('|') : '';
  // A download can complete without changing the enabled-scope setting. Include
  // the derived disk state so the target list retries when that completion lands.
  const downloadedKeys = downloadedScopeKeys?.join('|') ?? '';
  const eligible = useMemo(() => {
    const scopes = new Set(keys.split('|'));
    return ({ board: { config } }: LitHoldTarget) =>
      scopes.has(offlineBoardKey({ ...config, boardType: config.boardName })) && isVisible(config);
  }, [keys, isVisible]);
  useEffect(() => {
    if (!keys) {
      setTargets(NONE);
      return;
    }
    let current = true;
    const withdrawn = new Set<number>();
    let clearWalls = false;
    const keep = (target: LitHoldTarget) => {
      const { boardName, layoutId } = target.board.config;
      if (boardName !== 'spray') {
        return true;
      }
      if (clearWalls || withdrawn.has(layoutId) || target.rows !== null || !target.wall) {
        return false;
      }
      const registered = getSprayWall(layoutId);
      return !registered || (registered.wallUuid === target.wall.uuid && registered.version <= target.wall.version);
    };
    // A new publication need not announce a withdrawal. Observe it without fetching a wall photo.
    const prune = () => setTargets((previous) => (previous.every(keep) ? previous : previous.filter(keep)));
    const stopWatching = subscribeToSprayWalls(prune);
    const forgetWall = subscribeToSprayWallWithdrawals((layoutId) => {
      if (layoutId === undefined) {
        clearWalls = true;
      } else {
        withdrawn.add(layoutId);
      }
      prune();
    });
    const forgetAccount = subscribeAuthCredentialGenerationChanges(() => {
      current = false;
      setTargets(NONE);
    });
    void import('../../lib/which-climb/lit-targets')
      .then(({ listLitHoldTargets }) => (current ? listLitHoldTargets(active, isVisible) : NONE))
      .then(
        (found) => {
          if (current) {
            setTargets(found.filter(keep));
          }
        },
        () => {
          if (current) {
            setTargets(NONE);
          }
        },
      );
    return () => {
      current = false;
      stopWatching();
      forgetWall();
      forgetAccount();
    };
  }, [keys, downloadedKeys, active, isVisible]);
  return useMemo(() => (keys ? targets.filter(eligible) : NONE), [keys, targets, eligible]);
}
