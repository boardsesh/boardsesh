import type { ReactNode } from 'react';
import { BoardProvider } from '@boardsesh/board-react';
import { toBoardName } from '@boardsesh/board-config';
import { loadIntegrationSmoke } from '../dev/integration/load';
import { useActiveBoardFollowHeal } from '../lib/boards/use-active-board-follow-heal';
import { useActiveBoardSelfHeal } from '../lib/boards/use-active-board-self-heal';
import { useActiveBoard } from '../lib/graphql/use-active-board';

const IntegrationBoardSetup = loadIntegrationSmoke()?.IntegrationBoardSetup;

// Supplies the active board name to the shared BoardProvider. The API types
// `boardType` as a loose string, so it's validated to a `BoardName | null`.
// A null board keeps logbook fetches idle and makes mutations throw rather
// than send an empty `boardType`. Mounted once by the app root.
export function ActiveBoardProvider({ children }: { children: ReactNode }) {
  const { data: activeBoard } = useActiveBoard();
  // Reconcile a stored active board that a server-side merge collapsed away
  // after hydration and whenever the app returns to the foreground.
  useActiveBoardSelfHeal();
  // Follow the board the app launched on, once, if it isn't in Your boards: the
  // repair for picks made before picks followed boards (#5654).
  useActiveBoardFollowHeal();
  return (
    <BoardProvider
      boardName={toBoardName(activeBoard?.boardType)}
      boardUuid={activeBoard?.uuid}
      layoutId={activeBoard?.layoutId}
    >
      {IntegrationBoardSetup ? <IntegrationBoardSetup /> : null}
      {children}
    </BoardProvider>
  );
}
