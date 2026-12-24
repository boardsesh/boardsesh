import type { ClimbActionsTarget, BoardConfig } from '../../providers/drawer-host-provider';
import type { Climb } from '@boardsesh/shared-schema';
import { getCredentialGeneration } from '../../lib/privacy/privacy-cache';
import { reportHandledError } from '../../lib/error-reporting';

type PinnedOpener = (climb: Climb, board: BoardConfig, source?: Pick<ClimbActionsTarget, 'queueItemUuid'>) => void;
export type ClimbActionPresenters = {
  tick: PinnedOpener;
  beta: PinnedOpener;
  report: PinnedOpener;
  playlist: PinnedOpener;
};
let playerPresenters: ClimbActionPresenters | null = null;

/** The modal player owns the sheets that must present above its native route. */
export function registerClimbActionPresenters(presenters: ClimbActionPresenters): () => void {
  playerPresenters = presenters;
  return () => {
    if (playerPresenters === presenters) {
      playerPresenters = null;
    }
  };
}
export function getClimbActionPresenters(): ClimbActionPresenters | null {
  return playerPresenters;
}

/** Runs `open` once the sheet the menu came from is gone, and only for the account that tapped. */
export function openAfterSourceSheet({ dismissSourceSheet }: ClimbActionsTarget, open: () => void): void {
  const credentialGeneration = getCredentialGeneration();
  const openWhenGone = async () => {
    if (dismissSourceSheet && (await dismissSourceSheet()).status === 'aborted') {
      return;
    }
    if (credentialGeneration === getCredentialGeneration()) {
      open();
    }
  };
  void openWhenGone().catch((error: unknown) =>
    reportHandledError(error, {
      tags: { source: 'climb-menu', op: 'present' },
    }),
  );
}

export function openPresentedClimbAction(
  presenters: ClimbActionPresenters,
  action: keyof ClimbActionPresenters,
  target: ClimbActionsTarget,
): void {
  openAfterSourceSheet(target, () => {
    // Dismissing the source sheet can outlive the player route itself.
    if (playerPresenters !== presenters) {
      return;
    }
    if (action === 'tick') {
      presenters.tick(target.climb, target.boardConfig, { queueItemUuid: target.queueItemUuid });
    } else {
      presenters[action](target.climb, target.boardConfig);
    }
  });
}
