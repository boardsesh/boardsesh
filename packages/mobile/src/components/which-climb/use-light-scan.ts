import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeAuthCredentialGenerationChanges } from '../../lib/auth-store';
import { sameWall } from '../../lib/boards/shared-climb';
import { subscribeToSprayWallWithdrawals } from '../../lib/spray/spray-wall-registry';
import type { LineUp } from '../../lib/which-climb/board-line-up';
import type { LitHoldTarget } from '../../lib/which-climb/lit-targets';
import type { SearchedBoard } from '../../lib/which-climb/searched-boards';
import type { VideoGridFrame } from '../../lib/which-climb/video-grid-frame';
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

type Scan = {
  source: LightSource;
  target: LitHoldTarget;
  lineUp: LineUp | null;
  atSeconds: number;
  /** Borrowed from the editor, which stays mounted underneath this scan. */
  aligned?: VideoGridFrame;
};

/** A grid this climber explicitly chose to use. Never retain a video still with the draft. */
type Accepted = Pick<Scan, 'source' | 'target'> & { lineUp: LineUp };

function sameSource(before: LightSource, current: LightSource) {
  return (
    before.key === current.key &&
    ('uri' in before
      ? 'uri' in current && before.uri === current.uri
      : 'archive' in current && before.id === current.id && before.archive === current.archive)
  );
}

/** This choice and any pending angle belong to exactly one recording, account and downloaded wall. */
export function useLightScan(
  { draft, applied, missing }: { draft?: SearchedBoard; applied?: SearchedBoard; missing: boolean },
  targets: readonly LitHoldTarget[],
  source: LightSource | undefined,
  leaveScope: () => void,
) {
  const target = draft && targets.find((candidate) => sameWall(candidate.board.config, draft.config));
  const [requested, setRequested] = useState<Scan>();
  const [accepted, setAccepted] = useState<Accepted>();
  const acceptedAt = useRef(0);
  const closeScan = useCallback(() => setRequested(undefined), []);
  const current = (previous: Scan | Accepted) =>
    !missing && source && sameSource(previous.source, source) && target && matchesDownload(previous.target, target);
  const scan = requested && current(requested) ? requested : undefined;
  const kept = accepted && current(accepted) ? accepted : undefined;
  const onAccept = useCallback(
    (lineUp: LineUp | null, atSeconds?: number) => {
      if (atSeconds !== undefined) {
        acceptedAt.current = atSeconds;
      }
      setAccepted(lineUp && source && target ? { lineUp, source, target } : undefined);
    },
    [source, target],
  );
  const lights =
    source && target
      ? {
          target,
          source,
          accepted: kept?.lineUp,
          acceptedAt: kept ? acceptedAt : undefined,
          onAccept,
          onScan: (lineUp: LineUp | null, atSeconds: number, aligned?: VideoGridFrame) =>
            setRequested({ source, target, lineUp, atSeconds, aligned }),
        }
      : undefined;

  useEffect(() => {
    if (accepted && !kept) {
      setAccepted(undefined);
    }
    if (!draft && !applied && !requested) {
      return;
    }
    const dismiss = () => {
      closeScan();
      setAccepted(undefined);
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
  }, [requested, scan, accepted, kept, closeScan, leaveScope, draft, applied, missing]);
  return { scan, lights, closeScan };
}
