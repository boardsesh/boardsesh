import { useCallback, useEffect, useState } from 'react';
import { subscribeAuthCredentialGenerationChanges } from '../../lib/auth-store';
import { sameWall } from '../../lib/boards/shared-climb';
import { subscribeToSprayWallWithdrawals } from '../../lib/spray/spray-wall-registry';
import type { LineUp } from '../../lib/which-climb/board-line-up';
import type { LitHoldTarget } from '../../lib/which-climb/lit-targets';
import type { SearchedBoard } from '../../lib/which-climb/searched-boards';
import type { LightSource } from './use-light-frame';

function matchesDownload(before: LitHoldTarget, current: LitHoldTarget) {
  const previous = before.rows === null ? before.wall : undefined;
  const next = current.rows === null ? current.wall : undefined;
  return (
    before.generation === current.generation &&
    sameWall(before.board.config, current.board.config) &&
    previous?.uuid === next?.uuid &&
    previous?.version === next?.version
  );
}

type Scan = { sourceKey: string; target: LitHoldTarget; lineUp: LineUp | null; atSeconds: number };

/** This choice and any pending angle belong to exactly one recording, account and downloaded wall. */
export function useLightScan(
  { draft, applied, missing }: { draft?: SearchedBoard; applied?: SearchedBoard; missing: boolean },
  targets: readonly LitHoldTarget[],
  source: LightSource | undefined,
  leaveScope: () => void,
) {
  const target = draft && targets.find((candidate) => sameWall(candidate.board.config, draft.config));
  const [requested, setRequested] = useState<Scan>();
  const closeScan = useCallback(() => setRequested(undefined), []);
  const stillCurrent =
    requested && !missing && source?.key === requested.sourceKey && target && matchesDownload(requested.target, target);
  const scan = stillCurrent ? requested : undefined;
  const lights =
    source && target
      ? {
          target,
          onScan: (lineUp: LineUp | null, atSeconds: number) =>
            setRequested({ sourceKey: source.key, target, lineUp, atSeconds }),
        }
      : undefined;

  useEffect(() => {
    if (!draft && !applied && !requested) {
      return;
    }
    const dismiss = () => {
      closeScan();
      leaveScope();
    };
    if (missing || (requested && !scan)) {
      dismiss();
      return;
    }

    const forgetAccount = subscribeAuthCredentialGenerationChanges(dismiss);
    const forgetWall = subscribeToSprayWallWithdrawals((withdrawn) => {
      const affected = [draft, applied].some(
        (board) =>
          board?.config.boardName === 'spray' && (withdrawn === undefined || board.config.layoutId === withdrawn),
      );
      if (affected) {
        dismiss();
      }
    });
    return () => {
      forgetAccount();
      forgetWall();
    };
  }, [requested, scan, closeScan, leaveScope, draft, applied, missing]);
  return { scan, lights, closeScan };
}
